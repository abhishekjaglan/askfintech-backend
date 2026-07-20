/**
 * One-off migration: MongoDB (Users/Conversations/Messages) -> PostgreSQL
 * (users/conversations/messages tables, see backend/postgres-init/14-user-chat-schema.sql)
 *
 * Reads mongoexport JSONL files (one JSON object per line — NOT a single JSON
 * array) and loads them in FK order: users -> conversations -> messages,
 * mapping old Mongo ObjectIds to new Postgres UUIDs via the `old_mongo_id`
 * column already present on all three tables.
 *
 * Safe to re-run: every insert is an upsert keyed on `old_mongo_id`, so
 * running this script twice against the same exports will not create
 * duplicates.
 *
 * Usage: node --loader ts-node/esm src/scripts/migrateMongoToPostgres.ts
 * Env:   MONGO_EXPORT_DIR (optional) - directory containing users.json,
 *        conversations.json, messages.json. Defaults to <repo-root>/misc/data.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from '../shared/database/postgres.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface MongoDoc {
  [key: string]: any;
}

/** Extract a plain ObjectId string from a mongoexport `{ "$oid": "..." }` wrapper. */
function extractOid(value: any): string | undefined {
  if (!value) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && typeof value.$oid === 'string') return value.$oid;
  return undefined;
}

/** Extract a Date from a mongoexport `{ "$date": "..." }` wrapper. */
function extractDate(value: any): Date | undefined {
  if (!value) return undefined;
  if (typeof value === 'string') return new Date(value);
  if (typeof value === 'object' && value.$date) return new Date(value.$date);
  return undefined;
}

/** Read a mongoexport JSONL file (one JSON object per line) into an array of objects. */
function readJsonLines(filePath: string): MongoDoc[] {
  if (!fs.existsSync(filePath)) {
    logger.warn(`[migrateMongoToPostgres] File not found, skipping: ${filePath}`);
    return [];
  }
  const raw = fs.readFileSync(filePath, 'utf-8');
  return raw
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .map(line => JSON.parse(line));
}

async function loadUsers(filePath: string): Promise<Map<string, string>> {
  const idMap = new Map<string, string>();
  const docs = readJsonLines(filePath);
  let migrated = 0;
  let skipped = 0;

  for (const doc of docs) {
    const oldId = extractOid(doc._id);
    if (!oldId || !doc.username || !doc.email || !doc.password) {
      logger.warn(`[migrateMongoToPostgres] Skipping user with missing required fields: ${oldId ?? '(no _id)'}`);
      skipped++;
      continue;
    }

    const result = await PostgresWriteConnection.executeQuery<{ id: string }>(
      `INSERT INTO users (old_mongo_id, username, email, password, first_name, last_name, avatar, permissions, is_active, last_login, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (old_mongo_id) DO UPDATE SET old_mongo_id = EXCLUDED.old_mongo_id
       RETURNING id`,
      [
        oldId,
        doc.username,
        doc.email.toLowerCase(),
        doc.password,
        doc.firstName ?? null,
        doc.lastName ?? null,
        doc.avatar ?? null,
        Array.isArray(doc.permissions) ? doc.permissions : [],
        doc.isActive ?? true,
        extractDate(doc.lastLogin) ?? null,
        extractDate(doc.createdAt) ?? new Date(),
        extractDate(doc.updatedAt) ?? new Date(),
      ]
    );

    idMap.set(oldId, result.rows[0]!.id);
    migrated++;
  }

  logger.info(`[migrateMongoToPostgres] Users: migrated ${migrated}, skipped ${skipped}`);
  return idMap;
}

async function loadConversations(
  filePath: string,
  userIdMap: Map<string, string>
): Promise<Map<string, string>> {
  const idMap = new Map<string, string>();
  const docs = readJsonLines(filePath);
  let migrated = 0;
  let skipped = 0;

  for (const doc of docs) {
    const oldId = extractOid(doc._id);
    const oldUserId = extractOid(doc.userId);
    if (!oldId || !oldUserId) {
      logger.warn(`[migrateMongoToPostgres] Skipping conversation with missing _id/userId: ${oldId ?? '(no _id)'}`);
      skipped++;
      continue;
    }

    const newUserId = userIdMap.get(oldUserId);
    if (!newUserId) {
      logger.warn(`[migrateMongoToPostgres] Skipping conversation ${oldId}: user ${oldUserId} was not migrated`);
      skipped++;
      continue;
    }

    const result = await PostgresWriteConnection.executeQuery<{ id: string }>(
      `INSERT INTO conversations (old_mongo_id, user_id, title, is_active, message_count, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (old_mongo_id) DO UPDATE SET old_mongo_id = EXCLUDED.old_mongo_id
       RETURNING id`,
      [
        oldId,
        newUserId,
        doc.title ?? 'New Chat',
        doc.isActive ?? true,
        doc.messageCount ?? 0,
        extractDate(doc.createdAt) ?? new Date(),
        extractDate(doc.updatedAt) ?? new Date(),
      ]
    );

    idMap.set(oldId, result.rows[0]!.id);
    migrated++;
  }

  logger.info(`[migrateMongoToPostgres] Conversations: migrated ${migrated}, skipped ${skipped}`);
  return idMap;
}

async function loadMessages(
  filePath: string,
  userIdMap: Map<string, string>,
  conversationIdMap: Map<string, string>
): Promise<void> {
  const docs = readJsonLines(filePath);
  let migrated = 0;
  let skipped = 0;

  for (const doc of docs) {
    const oldId = extractOid(doc._id);
    const oldConversationId = extractOid(doc.conversationId);
    const oldUserId = extractOid(doc.userId);
    if (!oldId || !oldConversationId || !oldUserId) {
      logger.warn(`[migrateMongoToPostgres] Skipping message with missing _id/conversationId/userId: ${oldId ?? '(no _id)'}`);
      skipped++;
      continue;
    }

    const newConversationId = conversationIdMap.get(oldConversationId);
    const newUserId = userIdMap.get(oldUserId);
    if (!newConversationId || !newUserId) {
      logger.warn(`[migrateMongoToPostgres] Skipping message ${oldId}: conversation/user not migrated`);
      skipped++;
      continue;
    }

    const role = doc.role === 'assistant' || doc.role === 'system' ? doc.role : 'user';
    const metadata = doc.metadata ?? {};

    await PostgresWriteConnection.executeQuery(
      `INSERT INTO messages (old_mongo_id, conversation_id, user_id, role, content, sources, timestamp, processing_time_ms, tokens, temperature, max_tokens)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (old_mongo_id) DO UPDATE SET old_mongo_id = EXCLUDED.old_mongo_id`,
      [
        oldId,
        newConversationId,
        newUserId,
        role,
        doc.content ?? '',
        JSON.stringify(doc.sources ?? []),
        extractDate(doc.timestamp) ?? new Date(),
        metadata.processingTimeMs ?? null,
        metadata.tokens ?? null,
        metadata.temperature ?? null,
        metadata.maxTokens ?? null,
      ]
    );

    migrated++;
  }

  logger.info(`[migrateMongoToPostgres] Messages: migrated ${migrated}, skipped ${skipped}`);
}

async function main() {
  const dataDir = process.env.MONGO_EXPORT_DIR || path.join(__dirname, '..', '..', '..', 'misc', 'data');
  logger.info(`[migrateMongoToPostgres] Reading Mongo exports from ${dataDir}`);

  const userIdMap = await loadUsers(path.join(dataDir, 'users.json'));
  const conversationIdMap = await loadConversations(path.join(dataDir, 'conversations.json'), userIdMap);
  await loadMessages(path.join(dataDir, 'messages.json'), userIdMap, conversationIdMap);

  const [userCount, conversationCount, messageCount] = await Promise.all([
    PostgresConnection.executeQuery<{ count: number }>('SELECT COUNT(*)::int AS count FROM users'),
    PostgresConnection.executeQuery<{ count: number }>('SELECT COUNT(*)::int AS count FROM conversations'),
    PostgresConnection.executeQuery<{ count: number }>('SELECT COUNT(*)::int AS count FROM messages'),
  ]);

  logger.info(
    `[migrateMongoToPostgres] Final row counts — users: ${userCount.rows[0]!.count}, ` +
    `conversations: ${conversationCount.rows[0]!.count}, messages: ${messageCount.rows[0]!.count}`
  );

  await PostgresConnection.close();
  await PostgresWriteConnection.close();
}

main().catch((error: any) => {
  logger.error('[migrateMongoToPostgres] Migration failed:', error);
  process.exit(1);
});

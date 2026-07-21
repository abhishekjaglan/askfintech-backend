import type { IMessage, ISourceReference, IMessageMetadata } from '../../shared/models/Message.js';
import { logger } from '../../shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';

export interface CreateMessageData {
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  sources?: ISourceReference[];
  timestamp?: Date;
  metadata?: IMessageMetadata;
}

export interface MessagePaginationResult {
  messages: IMessage[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export class MessageRepository {
  private static readonly UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private static isValidUUID(id: string): boolean {
    return MessageRepository.UUID_RE.test(id);
  }

  private static mapRowToMessage(row: any): IMessage {
    const hasMetadata =
      row.processing_time_ms !== null && row.processing_time_ms !== undefined ||
      row.tokens !== null && row.tokens !== undefined ||
      row.temperature !== null && row.temperature !== undefined ||
      row.max_tokens !== null && row.max_tokens !== undefined;

    const message: IMessage = {
      _id: row.id,
      conversationId: row.conversation_id,
      userId: row.user_id,
      role: row.role,
      content: row.content,
      sources: row.sources ?? undefined,
      timestamp: row.timestamp
    };

    if (hasMetadata) {
      message.metadata = {
        processingTimeMs: row.processing_time_ms ?? undefined,
        tokens: row.tokens ?? undefined,
        temperature: row.temperature ?? undefined,
        maxTokens: row.max_tokens ?? undefined
      };
    }

    return message;
  }

  // Create single message
  async create(data: CreateMessageData): Promise<IMessage> {
    try {
      const result = await PostgresWriteConnection.executeQuery<any>(
        `INSERT INTO messages (conversation_id, user_id, role, content, sources, timestamp, processing_time_ms, tokens, temperature, max_tokens)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [
          data.conversationId,
          data.userId,
          data.role,
          data.content,
          data.sources ? JSON.stringify(data.sources) : '[]',
          data.timestamp || new Date(),
          data.metadata?.processingTimeMs ?? null,
          data.metadata?.tokens ?? null,
          data.metadata?.temperature ?? null,
          data.metadata?.maxTokens ?? null
        ]
      );
      const savedMessage = MessageRepository.mapRowToMessage(result.rows[0]);
      logger.info(`Message created with ID: ${savedMessage._id}`);
      return savedMessage;
    } catch (error: any) {
      logger.error('Error creating message:', error);
      throw new Error(`Failed to create message: ${error.message}`);
    }
  }

  // Bulk create messages (for user + assistant pair)
  async bulkCreate(messages: CreateMessageData[]): Promise<IMessage[]> {
    const client = await PostgresWriteConnection.getClient();
    try {
      await client.query('BEGIN');

      const savedMessages: IMessage[] = [];
      for (const msg of messages) {
        const result = await client.query(
          `INSERT INTO messages (conversation_id, user_id, role, content, sources, timestamp, processing_time_ms, tokens, temperature, max_tokens)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           RETURNING *`,
          [
            msg.conversationId,
            msg.userId,
            msg.role,
            msg.content,
            msg.sources ? JSON.stringify(msg.sources) : '[]',
            msg.timestamp || new Date(),
            msg.metadata?.processingTimeMs ?? null,
            msg.metadata?.tokens ?? null,
            msg.metadata?.temperature ?? null,
            msg.metadata?.maxTokens ?? null
          ]
        );
        savedMessages.push(MessageRepository.mapRowToMessage(result.rows[0]));
      }

      await client.query('COMMIT');
      logger.info(`${savedMessages.length} messages created`);
      return savedMessages;
    } catch (error: any) {
      await client.query('ROLLBACK');
      logger.error('Error bulk creating messages:', error);
      throw new Error(`Failed to bulk create messages: ${error.message}`);
    } finally {
      client.release();
    }
  }

  // Find messages by conversation ID with pagination
  async findByConversationId(
    conversationId: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<MessagePaginationResult> {
    try {
      if (!MessageRepository.isValidUUID(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      // Get total count
      const countResult = await PostgresConnection.executeQuery<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1`,
        [conversationId]
      );
      const total = countResult.rows[0]?.count ?? 0;

      // Get paginated messages
      // Sort by timestamp first, then by id to ensure correct order when timestamps are equal
      const result = await PostgresConnection.executeQuery<any>(
        `SELECT * FROM messages WHERE conversation_id = $1
         ORDER BY timestamp ASC, id ASC
         LIMIT $2 OFFSET $3`,
        [conversationId, limit, offset]
      );
      const messages = result.rows.map(MessageRepository.mapRowToMessage);

      const hasMore = offset + messages.length < total;

      return {
        messages,
        total,
        limit,
        offset,
        hasMore
      };
    } catch (error: any) {
      logger.error('Error finding messages by conversation ID:', error);
      throw new Error(`Failed to find messages: ${error.message}`);
    }
  }

  // Get recent messages for context (last N messages)
  async getRecentContext(conversationId: string, limit: number = 10): Promise<IMessage[]> {
    try {
      if (!MessageRepository.isValidUUID(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await PostgresConnection.executeQuery<any>(
        `SELECT * FROM messages WHERE conversation_id = $1
         ORDER BY timestamp DESC, id DESC
         LIMIT $2`,
        [conversationId, limit]
      );

      // Reverse to get chronological order (oldest to newest)
      return result.rows.map(MessageRepository.mapRowToMessage).reverse();
    } catch (error: any) {
      logger.error('Error getting recent context:', error);
      throw new Error(`Failed to get recent context: ${error.message}`);
    }
  }

  // Count messages in a conversation
  async countByConversation(conversationId: string): Promise<number> {
    try {
      if (!MessageRepository.isValidUUID(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await PostgresConnection.executeQuery<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM messages WHERE conversation_id = $1`,
        [conversationId]
      );
      return result.rows[0]?.count ?? 0;
    } catch (error: any) {
      logger.error('Error counting messages:', error);
      throw new Error(`Failed to count messages: ${error.message}`);
    }
  }

  // Get last message in a conversation (for preview)
  async getLastMessage(conversationId: string): Promise<IMessage | null> {
    try {
      if (!MessageRepository.isValidUUID(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await PostgresConnection.executeQuery<any>(
        `SELECT * FROM messages WHERE conversation_id = $1 ORDER BY timestamp DESC LIMIT 1`,
        [conversationId]
      );
      return result.rows[0] ? MessageRepository.mapRowToMessage(result.rows[0]) : null;
    } catch (error: any) {
      logger.error('Error getting last message:', error);
      throw new Error(`Failed to get last message: ${error.message}`);
    }
  }

  // Delete all messages in a conversation
  async deleteByConversationId(conversationId: string): Promise<number> {
    try {
      if (!MessageRepository.isValidUUID(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await PostgresWriteConnection.executeQuery<any>(
        `DELETE FROM messages WHERE conversation_id = $1 RETURNING id`,
        [conversationId]
      );
      logger.info(`${result.rowCount} messages deleted for conversation: ${conversationId}`);
      return result.rowCount || 0;
    } catch (error: any) {
      logger.error('Error deleting messages by conversation ID:', error);
      throw new Error(`Failed to delete messages: ${error.message}`);
    }
  }

  // Find messages by user ID (across all conversations)
  async findByUserId(
    userId: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<MessagePaginationResult> {
    try {
      if (!MessageRepository.isValidUUID(userId)) {
        throw new Error('Invalid user ID format');
      }

      const countResult = await PostgresConnection.executeQuery<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM messages WHERE user_id = $1`,
        [userId]
      );
      const total = countResult.rows[0]?.count ?? 0;

      const result = await PostgresConnection.executeQuery<any>(
        `SELECT * FROM messages WHERE user_id = $1
         ORDER BY timestamp DESC
         LIMIT $2 OFFSET $3`,
        [userId, limit, offset]
      );
      const messages = result.rows.map(MessageRepository.mapRowToMessage);

      const hasMore = offset + messages.length < total;

      return {
        messages,
        total,
        limit,
        offset,
        hasMore
      };
    } catch (error: any) {
      logger.error('Error finding messages by user ID:', error);
      throw new Error(`Failed to find messages: ${error.message}`);
    }
  }
}

export const messageRepository = new MessageRepository();

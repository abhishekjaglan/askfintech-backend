import mongoose from 'mongoose';
import { getPgPool } from './db.js';

export async function cleanupMongoTestData(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) return;

  const collections = await db.listCollections().toArray();
  for (const collection of collections) {
    await db.collection(collection.name).deleteMany({
      email: { $regex: /^e2e-temp-/ },
    });
  }
}

export async function cleanupPgTestData(): Promise<void> {
  const pool = getPgPool();

  await pool.query("DELETE FROM access_requests WHERE reason LIKE 'e2e-test%'");
  await pool.query("DELETE FROM user_permissions_audit WHERE changed_by LIKE 'e2e-%'");
}

export async function flushRedisTestKeys(): Promise<void> {
  const { Redis } = await import('ioredis');
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6380'),
  });
  await redis.flushall();
  await redis.quit();
}

export async function fullCleanup(): Promise<void> {
  await Promise.all([
    cleanupMongoTestData(),
    cleanupPgTestData(),
    flushRedisTestKeys(),
  ]);
}

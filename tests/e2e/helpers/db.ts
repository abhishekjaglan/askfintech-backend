import mongoose from 'mongoose';
import pg from 'pg';

const { Pool } = pg;

let mongoConnection: typeof mongoose | null = null;
let pgPool: pg.Pool | null = null;

export async function getMongoConnection(): Promise<typeof mongoose> {
  if (!mongoConnection || mongoose.connection.readyState !== 1) {
    mongoConnection = await mongoose.connect(
      process.env.COSMOS_DB_LOCAL_CONNECTION_STRING || 'mongodb://admin:testpass@localhost:27018/?authSource=admin',
      { dbName: process.env.COSMOS_DB_LOCAL_NAME || 'rag-db-test' }
    );
  }
  return mongoConnection;
}

export function getPgPool(): pg.Pool {
  if (!pgPool) {
    pgPool = new Pool({
      host: process.env.POSTGRES_HOST || 'localhost',
      port: parseInt(process.env.POSTGRES_PORT || '5433'),
      user: process.env.POSTGRES_USER || 'rag_user',
      password: process.env.POSTGRES_PASSWORD || 'rag_test_password',
      database: process.env.POSTGRES_DB || 'rag_analytics_test',
    });
  }
  return pgPool;
}

export async function queryPg(sql: string, params?: any[]): Promise<any[]> {
  const pool = getPgPool();
  const result = await pool.query(sql, params);
  return result.rows;
}

export async function closePgPool(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
}

export async function closeMongoConnection(): Promise<void> {
  if (mongoConnection) {
    await mongoose.disconnect();
    mongoConnection = null;
  }
}

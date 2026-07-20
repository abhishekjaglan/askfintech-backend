/**
 * PostgreSQL Database Connection
 * Provides read-only and read-write connection pools with safe query execution.
 * 
 * - PostgresConnection: read-only pool (config.postgres_read_user) for SELECT queries
 * - PostgresWriteConnection: read-write pool (config.postgres_write_user) for INSERT/UPDATE/DELETE
 *
 * Credentials are resolved per-environment (dev/test/prod) in shared/utils/config.ts via the
 * POSTGRES_{ENV}_HOST / POSTGRES_READ_{ENV}_USER|PASSWORD / POSTGRES_WRITE_{ENV}_USER|PASSWORD
 * naming convention.
 */

import pg from 'pg';
import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';

const { Pool, types } = pg;

// Postgres TIMESTAMP WITHOUT TIME ZONE (OID 1114) is stored as UTC in our DB.
// By default, `pg` parses it using the Node.js process timezone (e.g. IST),
// which shifts the value. Override to parse as UTC instead.
types.setTypeParser(1114, (str: string) => new Date(str + 'Z'));

export interface QueryResult<T = any> {
    rows: T[];
    rowCount: number;
    fields: Array<{ name: string; dataTypeID: number }>;
}

export interface QueryOptions {
    timeout?: number;
}

/**
 * PostgreSQL Connection Pool - Singleton Pattern
 * Uses read-only user with statement timeout for security
 */
class PostgresConnection {
    private static instance: pg.Pool | null = null;
    private static isConnected: boolean = false;

    /**
     * Get the singleton pool instance
     */
    static getInstance(): pg.Pool {
        if (!this.instance) {
            this.instance = new Pool({
                host: config.postgres_host,
                port: config.postgres_port,
                database: config.postgres_db,
                user: config.postgres_read_user,
                password: config.postgres_read_password,
                max: config.postgres_max_pool_size, // Connection pool size
                idleTimeoutMillis: 30000, // Close idle connections after 30s
                connectionTimeoutMillis: 30000, // 30s — long analytics queries hold connections; 5s was too short
                statement_timeout: config.postgres_statement_timeout, // Query timeout
                ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
            });

            // Handle pool errors
            this.instance.on('error', (err) => {
                logger.error('PostgreSQL pool error:', err);
                this.isConnected = false;
            });

            // Handle pool connection
            this.instance.on('connect', () => {
                if (!this.isConnected) {
                    logger.info('✅ PostgreSQL pool connected');
                    this.isConnected = true;
                }
            });
        }
        return this.instance;
    }

    /**
     * Test the database connection
     */
    static async testConnection(): Promise<boolean> {
        const pool = this.getInstance();
        try {
            const client = await pool.connect();
            await client.query('SELECT 1');
            client.release();
            logger.info('✅ PostgreSQL Read connection test successful');
            return true;
        } catch (error: any) {
            logger.error('❌ PostgreSQL Read connection test failed:', error.message);
            return false;
        }
    }

    /**
     * Execute a query with safety measures (row limit, timeout)
     * @param sql - The SQL query to execute (must be SELECT only - validated before this)
     * @param params - Parameterized query parameters (for future use)
     * @param options - Query options (maxRows, timeout)
     */
    static async executeQuery<T = any>(
        sql: string,
        params: any[] = [],
        options: QueryOptions = {}
    ): Promise<QueryResult<T>> {
        const pool = this.getInstance();
        const client = await pool.connect();

        const { 
            timeout = config.postgres_statement_timeout 
        } = options;

        try {
            // Set statement timeout for this session
            await client.query(`SET statement_timeout = ${timeout}`);

            logger.info(`📊 Executing SQL query (timeout: ${timeout}ms)`);
            logger.debug(`SQL: ${sql}`);

            const startTime = Date.now();
            const result = await client.query(sql, params);
            const duration = Date.now() - startTime;

            logger.info(`✅ Query executed in ${duration}ms, returned ${result.rowCount} rows`);

            return {
                rows: result.rows,
                rowCount: result.rowCount ?? 0,
                fields: result.fields.map(f => ({ 
                    name: f.name, 
                    dataTypeID: f.dataTypeID 
                }))
            };
        } catch (error: any) {
            logger.error(`❌ PostgreSQL query execution failed: ${error.message}`);
            
            // Provide specific error messages
            if (error.code === '57014') {
                throw new Error(`Query timeout: Query exceeded ${timeout}ms time limit. Try a more specific query.`);
            } else if (error.code === '42P01') {
                throw new Error(`Table not found: ${error.message}`);
            } else if (error.code === '42703') {
                throw new Error(`Column not found: ${error.message}`);
            } else if (error.code === '42601') {
                throw new Error(`SQL syntax error: ${error.message}`);
            } else {
                throw new Error(`Database query failed: ${error.message}`);
            }
        } finally {
            client.release();
        }
    }



    /**
     * Get table schema information
     */
    static async getTableSchema(tableName: string): Promise<Array<{
        column_name: string;
        data_type: string;
        is_nullable: string;
    }>> {
        const sql = `
            SELECT column_name, data_type, is_nullable
            FROM information_schema.columns
            WHERE table_name = $1
            ORDER BY ordinal_position
        `;
        
        const result = await this.executeQuery(sql, [tableName]);
        return result.rows;
    }

    /**
     * Get sample rows from a table for context
     */
    static async getSampleRows(tableName: string, limit: number = 3): Promise<any[]> {
        // Validate table name to prevent injection (alphanumeric and underscore only)
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(tableName)) {
            throw new Error('Invalid table name');
        }
        
        const sql = `SELECT * FROM ${tableName} LIMIT ${limit}`;
        const result = await this.executeQuery(sql);
        return result.rows;
    }

    /**
     * Gracefully close the connection pool
     */
    static async close(): Promise<void> {
        if (this.instance) {
            await this.instance.end();
            this.instance = null;
            this.isConnected = false;
            logger.info('PostgreSQL pool closed');
        }
    }
}

/**
 * PostgreSQL Write Connection Pool - Singleton Pattern
 * Uses config.postgres_write_user for INSERT/UPDATE/DELETE operations.
 */
class PostgresWriteConnection {
    private static instance: pg.Pool | null = null;
    private static isConnected: boolean = false;

    /**
     * Get the singleton write pool instance
     */
    static getInstance(): pg.Pool {
        if (!this.instance) {
            this.instance = new Pool({
                host: config.postgres_host,
                port: config.postgres_port,
                database: config.postgres_db,
                user: config.postgres_write_user,
                password: config.postgres_write_password,
                max: 5,
                idleTimeoutMillis: 30000,
                connectionTimeoutMillis: 10000,
                ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
            });

            this.instance.on('error', (err) => {
                logger.error('PostgreSQL write pool error:', err);
                this.isConnected = false;
            });

            this.instance.on('connect', () => {
                if (!this.isConnected) {
                    logger.info('✅ PostgreSQL write pool connected');
                    this.isConnected = true;
                }
            });
        }
        return this.instance;
    }

    static async testConnection(): Promise<boolean> {
        const pool = this.getInstance();
        try {
            const client = await pool.connect();
            await client.query('SELECT 1');
            client.release();
            logger.info('✅ PostgreSQL Write connection test successful');
            return true;
        } catch (error: any) {
            logger.error('❌ PostgreSQL Write connection test failed:', error.message);
            return false;
        }
    }

    /**
     * Execute a write query (INSERT/UPDATE/DELETE)
     */
    static async executeQuery<T = any>(
        sql: string,
        params: any[] = []
    ): Promise<QueryResult<T>> {
        const pool = this.getInstance();
        const client = await pool.connect();

        try {
            logger.debug(`📝 Executing write query`);
            const startTime = Date.now();
            const result = await client.query(sql, params);
            const duration = Date.now() - startTime;

            logger.info(`✅ Write query executed in ${duration}ms, affected ${result.rowCount} rows`);

            return {
                rows: result.rows,
                rowCount: result.rowCount ?? 0,
                fields: result.fields?.map(f => ({
                    name: f.name,
                    dataTypeID: f.dataTypeID
                })) ?? []
            };
        } catch (error: any) {
            logger.error('❌ PostgreSQL Write query failed:', error.message);
            throw new Error(`Database write failed: ${error.message}`);
        } finally {
            client.release();
        }
    }

    /**
     * Get a client for transaction-style work (BEGIN/COMMIT/ROLLBACK).
     * Caller is responsible for releasing the client.
     */
    static async getClient(): Promise<pg.PoolClient> {
        const pool = this.getInstance();
        return pool.connect();
    }

    /**
     * Gracefully close the write pool
     */
    static async close(): Promise<void> {
        if (this.instance) {
            await this.instance.end();
            this.instance = null;
            this.isConnected = false;
            logger.info('PostgreSQL write pool closed');
        }
    }
}

export { PostgresConnection, PostgresWriteConnection };

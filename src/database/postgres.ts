/**
 * PostgreSQL Database Connection
 * Provides connection pooling and safe query execution for text-to-SQL operations
 */

import pg from 'pg';
import { config } from '../utils/config.js';
import { logger } from '../utils/logger.js';

const { Pool } = pg;

export interface QueryResult<T = any> {
    rows: T[];
    rowCount: number;
    fields: Array<{ name: string; dataTypeID: number }>;
}

export interface QueryOptions {
    maxRows?: number;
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
                user: config.postgres_user,
                password: config.postgres_password,
                max: config.postgres_max_pool_size, // Connection pool size
                idleTimeoutMillis: 30000, // Close idle connections after 30s
                connectionTimeoutMillis: 5000, // Fail fast if can't connect in 5s
                statement_timeout: config.postgres_statement_timeout, // Query timeout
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
            logger.info('✅ PostgreSQL connection test successful');
            return true;
        } catch (error: any) {
            logger.error('❌ PostgreSQL connection test failed:', error.message);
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
            maxRows = config.postgres_max_rows, 
            timeout = config.postgres_statement_timeout 
        } = options;

        try {
            // Set statement timeout for this session
            await client.query(`SET statement_timeout = ${timeout}`);

            // Apply row limit if not already present in query
            const limitedSql = this.applyRowLimit(sql, maxRows);

            logger.info(`📊 Executing SQL query (limit: ${maxRows}, timeout: ${timeout}ms)`);
            logger.debug(`SQL: ${limitedSql}`);

            const startTime = Date.now();
            const result = await client.query(limitedSql, params);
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
            logger.error('❌ PostgreSQL query execution failed:', error.message);
            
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
     * Apply row limit to SQL query if not already present
     */
    private static applyRowLimit(sql: string, maxRows: number): string {
        const normalizedSql = sql.trim().toLowerCase();
        
        // Check if LIMIT is already present (simple check)
        if (/\blimit\s+\d+/i.test(sql)) {
            // Extract existing limit and ensure it doesn't exceed maxRows
            const limitMatch = sql.match(/\blimit\s+(\d+)/i);
            if (limitMatch) {
                const existingLimit = parseInt(limitMatch[1] || '0', 10);
                if (existingLimit > maxRows) {
                    // Replace with our max limit
                    return sql.replace(/\blimit\s+\d+/i, `LIMIT ${maxRows}`);
                }
            }
            return sql;
        }

        // Add LIMIT clause
        // Handle queries that end with semicolon
        const trimmedSql = sql.trim();
        if (trimmedSql.endsWith(';')) {
            return `${trimmedSql.slice(0, -1)} LIMIT ${maxRows};`;
        }
        return `${trimmedSql} LIMIT ${maxRows}`;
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

export { PostgresConnection };

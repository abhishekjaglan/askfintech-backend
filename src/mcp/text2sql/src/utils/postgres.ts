import pg from "pg";
import { config } from "./config.js";
import type { QueryResult } from "../types/types.js";

const { Pool } = pg;

let pool: pg.Pool | null = null;

function getPool(): pg.Pool {
    if (!pool) {
        const poolConfig: pg.PoolConfig = {
            host: config.postgres_host,
            port: config.postgres_port,
            database: config.postgres_db,
            user: config.postgres_user,
            max: config.postgres_max_pool,
            idleTimeoutMillis: 30000,
            connectionTimeoutMillis: 30000,
            ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
        };

        // Only set password if it's a non-empty string (SCRAM auth rejects empty/undefined)
        if (config.postgres_password && config.postgres_password.length > 0) {
            poolConfig.password = config.postgres_password;
        }

        pool = new Pool(poolConfig);

        pool.on("error", (err) => {
            console.error("[Text2SQL MCP] Pool error:", err.message);
        });
    }
    return pool;
}

export async function executeQuery(
    sql: string,
    params: any[] = [],
    timeoutMs?: number
): Promise<QueryResult> {
    const client = await getPool().connect();
    const timeout = timeoutMs || config.postgres_statement_timeout;

    try {
        // Set statement timeout for this session
        await client.query(`SET statement_timeout = ${timeout}`);
        const result = await client.query(sql, params);

        return {
            rows: result.rows,
            rowCount: result.rowCount ?? result.rows.length,
            fields: result.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
        };
    } catch (error: any) {
        // Map PostgreSQL error codes to human-readable messages
        if (error.code === "57014") {
            throw new Error(`Query timeout: exceeded ${timeout}ms. Try adding a LIMIT, narrowing date range, or simplifying the query.`);
        }
        if (error.code === "42P01") {
            throw new Error(`Table not found: ${error.message}. Use text2sql_list_tables to see available tables.`);
        }
        if (error.code === "42703") {
            throw new Error(`Column not found: ${error.message}. Use text2sql_get_schema to check column names.`);
        }
        if (error.code === "42601") {
            throw new Error(`SQL syntax error: ${error.message}. Check query syntax and try again.`);
        }
        throw error;
    } finally {
        client.release();
    }
}

export async function testConnection(): Promise<boolean> {
    try {
        const result = await executeQuery("SELECT 1 as connected");
        return result.rows.length > 0;
    } catch {
        return false;
    }
}
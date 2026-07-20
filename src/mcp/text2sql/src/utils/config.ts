import dotenv from "dotenv";
import type { Text2SqlConfig } from "../types/types.js";
dotenv.config();

const env = process.env.NODE_ENV || "development";

export const config: Text2SqlConfig = {
    postgres_host: process.env.POSTGRES_HOST || "localhost",
    postgres_port: parseInt(process.env.POSTGRES_PORT || "5432", 10),
    postgres_db: process.env.POSTGRES_DB || "rag_analytics",
    postgres_user: process.env.POSTGRES_USER || "rag_readonly",
    postgres_password: env === "development"
        ? (process.env.POSTGRES_DEV_PASSWORD || process.env.POSTGRES_PASSWORD || "")
        : (process.env.POSTGRES_PASSWORD || ""),
    postgres_statement_timeout: parseInt(process.env.POSTGRES_STATEMENT_TIMEOUT || "30000", 10),
    postgres_max_pool: parseInt(process.env.POSTGRES_MAX_POOL || "10", 10),
};

if (!config.postgres_host) {
    console.warn("[Text2SQL MCP] WARNING: POSTGRES_HOST not configured");
}

console.log(`[Text2SQL MCP] Config loaded: ${config.postgres_host}:${config.postgres_port}/${config.postgres_db}`);
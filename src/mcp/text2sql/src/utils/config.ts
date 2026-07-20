import dotenv from "dotenv";
import type { Text2SqlConfig } from "../types/types.js";
dotenv.config();

// Same naming convention as the main backend (shared/utils/config.ts): POSTGRES_{ENV}_HOST,
// POSTGRES_READ_{ENV}_USER/PASSWORD. This is a read-only MCP tool, so only the read role is used.
const env = process.env.NODE_ENV || "development";
const POSTGRES_ENV_SUFFIX = env === "production" ? "PROD" : env === "test" ? "TEST" : "DEV";

export const config: Text2SqlConfig = {
    postgres_host: process.env[`POSTGRES_${POSTGRES_ENV_SUFFIX}_HOST`] || "localhost",
    postgres_port: parseInt(process.env.POSTGRES_PORT || "5432", 10),
    postgres_db: process.env.POSTGRES_DB || "rag_analytics",
    postgres_user: process.env[`POSTGRES_READ_${POSTGRES_ENV_SUFFIX}_USER`] || "aft_readonly",
    postgres_password: process.env[`POSTGRES_READ_${POSTGRES_ENV_SUFFIX}_PASSWORD`] || "",
    postgres_ssl: process.env.POSTGRES_SSL === "true",
    postgres_statement_timeout: parseInt(process.env.POSTGRES_STATEMENT_TIMEOUT || "30000", 10),
    postgres_max_pool: parseInt(process.env.POSTGRES_MAX_POOL || "10", 10),
};

if (!config.postgres_host) {
    console.warn("[Text2SQL MCP] WARNING: POSTGRES_HOST not configured");
}

console.log(`[Text2SQL MCP] Config loaded: ${config.postgres_host}:${config.postgres_port}/${config.postgres_db}`);
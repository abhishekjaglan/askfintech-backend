import dotenv from "dotenv";
import type { MemoryConfig } from "../types/types.js";
dotenv.config();

export const config: MemoryConfig = {
    redis_host: process.env.REDIS_HOST || "localhost",
    redis_port: parseInt(process.env.REDIS_PORT || "6379", 10),
    redis_password: process.env.REDIS_PASSWORD || undefined,
    redis_enabled: process.env.REDIS_ENABLED !== "false",
    default_ttl_seconds: parseInt(process.env.MEMORY_DEFAULT_TTL || "1800", 10),
    max_ttl_seconds: parseInt(process.env.MEMORY_MAX_TTL || "7200", 10),
};

console.log(
    `[Memory MCP] Config: Redis ${config.redis_host}:${config.redis_port}, ` +
    `default TTL ${config.default_ttl_seconds}s, max TTL ${config.max_ttl_seconds}s`
);
import { Redis } from "ioredis";
import { config } from "./config.js";

let redisClient: Redis | null = null;
let isConnected = false;

// ============================================================================
// REDIS CLIENT (lazy-connect with retry)
// ============================================================================

export function getRedisClient(): Redis | null {
    if (!config.redis_enabled) return null;

    if (!redisClient) {
        redisClient = new Redis({
            host: config.redis_host,
            port: config.redis_port,
            password: config.redis_password,
            maxRetriesPerRequest: 3,
            retryStrategy(times: number) {
                if (times > 3) return null; // Give up after 3 retries
                return Math.min(times * 200, 2000); // Backoff: 200ms, 400ms, 600ms
            },
            lazyConnect: true,
        });

        redisClient.on("connect", () => {
            isConnected = true;
            console.log("[Memory MCP] Redis connected");
        });

        redisClient.on("error", (err: Error) => {
            isConnected = false;
            console.error("[Memory MCP] Redis error:", err.message);
        });

        redisClient.on("close", () => {
            isConnected = false;
        });

        // Attempt connection (non-blocking — falls back if fails)
        redisClient.connect().catch(() => {
            console.warn("[Memory MCP] Redis unavailable, using in-memory fallback");
        });
    }

    return isConnected ? redisClient : null;
}

// ============================================================================
// IN-MEMORY FALLBACK
// When Redis is unavailable, all operations use this Map-based store.
// Data lives only for the lifetime of this process.
// ============================================================================

const fallbackStore = new Map<string, { value: string; expiresAt: number }>();

function cleanExpired(): void {
    const now = Date.now();
    for (const [key, entry] of fallbackStore) {
        if (entry.expiresAt <= now) {
            fallbackStore.delete(key);
        }
    }
}

export const fallback = {
    /**
     * Get a value by key. Returns null if missing or expired.
     */
    get(key: string): string | null {
        cleanExpired();
        const entry = fallbackStore.get(key);
        if (!entry || entry.expiresAt <= Date.now()) {
            fallbackStore.delete(key);
            return null;
        }
        return entry.value;
    },

    /**
     * Set a key with TTL.
     */
    set(key: string, value: string, ttlSeconds: number): void {
        fallbackStore.set(key, {
            value,
            expiresAt: Date.now() + ttlSeconds * 1000,
        });
    },

    /**
     * Delete a key.
     */
    del(key: string): void {
        fallbackStore.delete(key);
    },

    /**
     * Find all keys matching a prefix pattern (e.g., "memory:session123:*").
     */
    keys(pattern: string): string[] {
        cleanExpired();
        const prefix = pattern.replace("*", "");
        return Array.from(fallbackStore.keys()).filter((k) => k.startsWith(prefix));
    },

    /**
     * Append to a list (simulates Redis RPUSH).
     * Stores the list as a JSON array in the Map.
     */
    rpush(key: string, value: string, ttlSeconds: number): number {
        const existing = fallbackStore.get(key);
        let list: string[];
        if (existing && existing.expiresAt > Date.now()) {
            list = JSON.parse(existing.value) as string[];
        } else {
            list = [];
        }
        list.push(value);
        fallbackStore.set(key, {
            value: JSON.stringify(list),
            expiresAt: Date.now() + ttlSeconds * 1000,
        });
        return list.length;
    },

    /**
     * Get all items in a list (simulates Redis LRANGE 0 -1).
     */
    lrange(key: string): string[] {
        const entry = fallbackStore.get(key);
        if (!entry || entry.expiresAt <= Date.now()) return [];
        return JSON.parse(entry.value) as string[];
    },

    /**
     * Get list length (simulates Redis LLEN).
     */
    llen(key: string): number {
        const entry = fallbackStore.get(key);
        if (!entry || entry.expiresAt <= Date.now()) return 0;
        return (JSON.parse(entry.value) as string[]).length;
    },

    /**
     * Get all members of a set (simulates Redis SMEMBERS).
     */
    smembers(key: string): string[] {
        const entry = fallbackStore.get(key);
        if (!entry || entry.expiresAt <= Date.now()) return [];
        return JSON.parse(entry.value) as string[];
    },

    /**
     * Add to a set (simulates Redis SADD). No duplicates.
     */
    sadd(key: string, member: string, ttlSeconds: number): void {
        const entry = fallbackStore.get(key);
        let set: string[];
        if (entry && entry.expiresAt > Date.now()) {
            set = JSON.parse(entry.value) as string[];
            if (!set.includes(member)) set.push(member);
        } else {
            set = [member];
        }
        fallbackStore.set(key, {
            value: JSON.stringify(set),
            expiresAt: Date.now() + ttlSeconds * 1000,
        });
    },
};

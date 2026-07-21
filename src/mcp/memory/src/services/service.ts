import { getRedisClient, fallback } from "../utils/redis.js";
import { config } from "../utils/config.js";
import type {
    MemoryStoreInput,
    MemoryRetrieveInput,
    MemoryAppendStepInput,
    MemoryGetAllStepsInput,
    MemoryListKeysInput,
    MemoryStoreResponse,
    MemoryRetrieveResponse,
    MemoryAppendStepResponse,
    MemoryGetAllStepsResponse,
    MemoryListKeysResponse,
    StepEntry,
} from "../types/types.js";

export class MemoryService {
    private keyPrefix = "memory";

    constructor() {
        console.log("[Memory MCP] MemoryService initialized");
    }

    // ========================================================================
    // KEY BUILDING
    // All Redis keys follow: memory:{sessionId}:{key}
    // This namespaces everything by session so different conversations
    // never collide, and we can expire an entire session at once.
    // ========================================================================

    private buildKey(sessionId: string, key: string): string {
        return `${this.keyPrefix}:${sessionId}:${key}`;
    }

    // ========================================================================
    // TTL RESOLUTION
    // Clamps the requested TTL between 60s (minimum) and max_ttl_seconds.
    // If no TTL requested, uses the default (30 min).
    // ========================================================================

    private resolveTtl(requestedTtl?: number): number {
        if (!requestedTtl) return config.default_ttl_seconds;
        return Math.min(Math.max(requestedTtl, 60), config.max_ttl_seconds);
    }

    // ========================================================================
    // SESSION TTL REFRESH
    // When any key in a session is written, refresh ALL keys in that session.
    // This prevents partial expiry (step 1 expires while step 5 is being written).
    // Uses Redis pipeline for atomicity (all EXPIRE commands sent in one roundtrip).
    // ========================================================================

    private async refreshSessionTtl(sessionId: string, ttl: number): Promise<void> {
        const redis = getRedisClient();
        const indexKey = this.buildKey(sessionId, "__index__");
        const stepsKey = this.buildKey(sessionId, "__steps__");
        const metaKey = this.buildKey(sessionId, "__meta__");

        if (redis) {
            const members = await redis.smembers(indexKey);
            const pipeline = redis.pipeline();

            // Refresh TTL on every user-stored key
            for (const member of members) {
                pipeline.expire(this.buildKey(sessionId, member), ttl);
            }

            // Refresh TTL on system keys
            pipeline.expire(indexKey, ttl);
            pipeline.expire(stepsKey, ttl);
            pipeline.expire(metaKey, ttl);

            // Update last_accessed metadata
            pipeline.hset(metaKey, "last_accessed", new Date().toISOString());

            await pipeline.exec();
        }
        // Fallback: TTLs are refreshed individually on each set/rpush call
    }

    // ========================================================================
    // STORE
    // Saves a JSON-serializable value under a descriptive key.
    // Also adds the key to the session's index (for listKeys) and refreshes TTL.
    //
    // Redis operations (pipelined for efficiency):
    //   SET memory:{session}:{key} <json> EX ttl
    //   SADD memory:{session}:__index__ key
    //   EXPIRE memory:{session}:__index__ ttl
    //   HSET memory:{session}:__meta__ last_accessed <timestamp>
    //   EXPIRE memory:{session}:__meta__ ttl
    // ========================================================================

    async store(input: MemoryStoreInput): Promise<MemoryStoreResponse> {
        const { session_id, key, value, ttl_seconds } = input;
        const ttl = this.resolveTtl(ttl_seconds);
        const redisKey = this.buildKey(session_id, key);
        const serialized = JSON.stringify(value);

        try {
            const redis = getRedisClient();

            if (redis) {
                const pipeline = redis.pipeline();
                pipeline.set(redisKey, serialized, "EX", ttl);
                pipeline.sadd(this.buildKey(session_id, "__index__"), key);
                pipeline.expire(this.buildKey(session_id, "__index__"), ttl);
                pipeline.hset(this.buildKey(session_id, "__meta__"), "last_accessed", new Date().toISOString());
                pipeline.expire(this.buildKey(session_id, "__meta__"), ttl);
                await pipeline.exec();
            } else {
                // Fallback: same operations on in-memory store
                fallback.set(redisKey, serialized, ttl);
                fallback.sadd(this.buildKey(session_id, "__index__"), key, ttl);
            }

            // Refresh TTL on all session keys
            await this.refreshSessionTtl(session_id, ttl);

            return { success: true, key, expiresInSeconds: ttl };
        } catch (error: any) {
            console.error("[Memory MCP] Store error:", error.message);
            return { success: false, key, expiresInSeconds: 0, error: error.message };
        }
    }

    // ========================================================================
    // RETRIEVE
    // Gets a previously stored value by key.
    // If key not found, returns availableKeys so the LLM can self-correct.
    //
    // Redis operation: GET memory:{session}:{key}
    // ========================================================================

    async retrieve(input: MemoryRetrieveInput): Promise<MemoryRetrieveResponse> {
        const { session_id, key } = input;
        const redisKey = this.buildKey(session_id, key);

        try {
            const redis = getRedisClient();
            let raw: string | null;

            if (redis) {
                raw = await redis.get(redisKey);
            } else {
                raw = fallback.get(redisKey);
            }

            if (raw === null) {
                // Key not found — help the LLM by listing what IS available
                const available = await this.getSessionKeys(session_id);
                return { found: false, value: null, availableKeys: available };
            }

            return { found: true, value: JSON.parse(raw) };
        } catch (error: any) {
            console.error("[Memory MCP] Retrieve error:", error.message);
            return { found: false, value: null, availableKeys: [] };
        }
    }

    // ========================================================================
    // APPEND STEP
    // Adds an entry to the session's ordered step log (Redis LIST).
    // Each step has: summary (what happened), optional data, timestamp.
    // The step log is what the LLM reviews before composing its final answer.
    //
    // Redis operation: RPUSH memory:{session}:__steps__ <json>
    // RPUSH appends to the end — preserves chronological order.
    // ========================================================================

    async appendStep(input: MemoryAppendStepInput): Promise<MemoryAppendStepResponse> {
        const { session_id, summary, data } = input;
        const ttl = config.default_ttl_seconds;
        const stepsKey = this.buildKey(session_id, "__steps__");

        try {
            const entry: StepEntry = {
                stepNumber: 0, // Placeholder — set from list length below
                summary,
                data: data ?? undefined,
                timestamp: new Date().toISOString(),
            };

            const redis = getRedisClient();
            let totalSteps: number;

            if (redis) {
                const serialized = JSON.stringify(entry);
                totalSteps = await redis.rpush(stepsKey, serialized);
                await redis.expire(stepsKey, ttl);
            } else {
                const serialized = JSON.stringify(entry);
                totalSteps = fallback.rpush(stepsKey, serialized, ttl);
            }

            // Refresh all session TTLs
            await this.refreshSessionTtl(session_id, ttl);

            return { success: true, stepNumber: totalSteps, totalSteps };
        } catch (error: any) {
            console.error("[Memory MCP] AppendStep error:", error.message);
            return { success: false, stepNumber: 0, totalSteps: 0, error: error.message };
        }
    }

    // ========================================================================
    // GET ALL STEPS
    // Retrieves the complete step log in chronological order.
    // The LLM calls this before synthesizing its final answer —
    // it reads through all steps to see what it found at each stage.
    //
    // Redis operation: LRANGE memory:{session}:__steps__ 0 -1
    // (0 -1 means "all items from start to end")
    // ========================================================================

    async getAllSteps(input: MemoryGetAllStepsInput): Promise<MemoryGetAllStepsResponse> {
        const { session_id } = input;
        const stepsKey = this.buildKey(session_id, "__steps__");

        try {
            const redis = getRedisClient();
            let rawEntries: string[];

            if (redis) {
                rawEntries = await redis.lrange(stepsKey, 0, -1);
            } else {
                rawEntries = fallback.lrange(stepsKey);
            }

            const steps: StepEntry[] = rawEntries.map((raw, index) => {
                const parsed = JSON.parse(raw) as StepEntry;
                return { ...parsed, stepNumber: index + 1 };
            });

            return { steps, totalSteps: steps.length };
        } catch (error: any) {
            console.error("[Memory MCP] GetAllSteps error:", error.message);
            return { steps: [], totalSteps: 0 };
        }
    }

    // ========================================================================
    // LIST KEYS
    // Shows all user-stored keys in the session + step count.
    // Useful when the LLM needs to check what's available.
    //
    // Redis operations:
    //   SMEMBERS memory:{session}:__index__  (all user keys)
    //   LLEN memory:{session}:__steps__      (number of steps)
    // ========================================================================

    async listKeys(input: MemoryListKeysInput): Promise<MemoryListKeysResponse> {
        const { session_id } = input;

        try {
            const keys = await this.getSessionKeys(session_id);
            const stepsKey = this.buildKey(session_id, "__steps__");

            let stepCount = 0;
            const redis = getRedisClient();
            if (redis) {
                stepCount = await redis.llen(stepsKey);
            } else {
                stepCount = fallback.llen(stepsKey);
            }

            return {
                keys,
                stepCount,
                sessionActive: keys.length > 0 || stepCount > 0,
            };
        } catch (error: any) {
            console.error("[Memory MCP] ListKeys error:", error.message);
            return { keys: [], stepCount: 0, sessionActive: false };
        }
    }

    // ========================================================================
    // HELPER: Get all user-defined keys for a session
    // ========================================================================

    private async getSessionKeys(sessionId: string): Promise<string[]> {
        const indexKey = this.buildKey(sessionId, "__index__");
        const redis = getRedisClient();

        if (redis) {
            return await redis.smembers(indexKey);
        }
        return fallback.smembers(indexKey);
    }
}
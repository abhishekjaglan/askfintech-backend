/**
 * Redis Cache Service
 * Provides a centralized caching layer for MJE analytics queries.
 * Uses ioredis for Redis connectivity with automatic reconnection.
 * 
 * Falls back to in-memory cache if Redis is unavailable.
 */

import { Redis } from 'ioredis';
import { logger } from '../utils/logger.js';
import { config } from '../utils/config.js';

// Default TTLs in seconds
export const CACHE_TTL = {
    QUERY_RESULT: 5 * 60 * 60,      // 5 hours for query results
    FILTER_OPTIONS: 5 * 60 * 60,    // 5 hours for filter dropdown values
    KPI_SUMMARY: 5 * 60 * 60,       // 5 hours for KPI summaries
};

/**
 * CacheService - OOP wrapper for Redis + memory fallback caching.
 * Singleton exported as `cacheService`.
 */
export class CacheService {
    private readonly logger = logger;
    private readonly config = config;

    private redisClient: Redis | null = null;
    private isRedisConnected = false;
    private readonly memoryCache = new Map<string, { data: string; expiresAt: number }>();
    private readonly inFlight = new Map<string, Promise<unknown>>();

    /**
     * Get or create Redis client
     */
    private getRedisClient(): Redis | null {
        if (!this.config.redis_enabled) {
            return null;
        }

        if (!this.redisClient) {
            // Local-dev DNS override: when the corporate resolver won't return the private
            // endpoint IP for redis_host, set REDIS_DNS_OVERRIDE_IP in .env to connect to it
            // directly. The real hostname is still sent as the TLS SNI/servername below, so
            // certificate validation continues to work exactly as it does via real DNS.
            this.redisClient = new Redis({
                host: this.config.redis_dns_override_ip || this.config.redis_host,
                port: this.config.redis_port,
                password: this.config.redis_password,
                tls: this.config.redis_tls ? { servername: this.config.redis_host } : undefined,
                maxRetriesPerRequest: 3,
                retryStrategy: (times: number) => {
                    if (times > 3)  {
                        this.logger.warn('[Cache] Redis retry limit reached, falling back to memory cache');
                        return null; // Stop retrying
                    }
                    return Math.min(times * 200, 2000); // Exponential backoff
                },
                lazyConnect: true,
            });

            this.redisClient.on('connect', () => {
                this.isRedisConnected = true;
                this.logger.info('✅ Redis cache connected');
            });

            this.redisClient.on('error', (err: Error) => {
                this.isRedisConnected = false;
                this.logger.warn(`[Cache] Redis error: ${err.message}`);
            });

            this.redisClient.on('close', () => {
                this.isRedisConnected = false;
                this.logger.info('[Cache] Redis connection closed');
            });

            // Attempt connection
            this.redisClient.connect().catch((err: Error) => {
                this.logger.warn(`[Cache] Redis connection failed: ${err.message}, using memory cache`);
            });
        }

        return this.redisClient;
    }

    // -------------------------------------------------------------------
    // Cache Operations
    // -------------------------------------------------------------------

    /**
     * Generate a cache key with namespace prefix
     */
    public key(namespace: string, ...parts: (string | number)[]): string {
        return `mje:${namespace}:${parts.join(':')}`;
    }

    /**
     * Get a cached value
     */
    public async get<T>(key: string): Promise<T | null> {
        try {
            const client = this.getRedisClient();
            
            if (client && this.isRedisConnected) {
                const data = await client.get(key);
                if (data) {
                    this.logger.info(`[Cache] Redis HIT: ${key}`);
                    return JSON.parse(data) as T;
                }
                this.logger.info(`[Cache] Redis MISS: ${key}`);
                return null;
            }

            // Fallback to memory cache
            const cached = this.memoryCache.get(key);
            if (cached && Date.now() < cached.expiresAt) {
                this.logger.info(`[Cache] Memory HIT: ${key}`);
                return JSON.parse(cached.data) as T;
            }
            if (cached) {
                this.memoryCache.delete(key); // Expired
            }
            this.logger.info(`[Cache] Memory MISS: ${key}`);
            return null;
        } catch (err: any) {
            this.logger.warn(`[Cache] Get error for ${key}: ${err.message}`);
            return null;
        }
    }

    /**
     * Set a cached value with TTL
     */
    public async set<T>(key: string, value: T, ttlSeconds: number = CACHE_TTL.QUERY_RESULT): Promise<void> {
        try {
            const data = JSON.stringify(value);
            const client = this.getRedisClient();

            if (client && this.isRedisConnected) {
                await client.setex(key, ttlSeconds, data);
                this.logger.info(`[Cache] Redis SET: ${key} (TTL: ${ttlSeconds}s)`);
                return;
            }

            // Fallback to memory cache
            this.memoryCache.set(key, {
                data,
                expiresAt: Date.now() + ttlSeconds * 1000,
            });
            this.logger.info(`[Cache] Memory SET: ${key} (TTL: ${ttlSeconds}s)`);
        } catch (err: any) {
            this.logger.warn(`[Cache] Set error for ${key}: ${err.message}`);
        }
    }

    /**
     * Delete a cached value
     */
    public async del(key: string): Promise<void> {
        try {
            const client = this.getRedisClient();
            
            if (client && this.isRedisConnected) {
                await client.del(key);
                this.logger.info(`[Cache] Redis DEL: ${key}`);
            }
            
            this.memoryCache.delete(key);
        } catch (err: any) {
            this.logger.warn(`[Cache] Del error for ${key}: ${err.message}`);
        }
    }

    /**
     * Clear all MJE cache entries (both Redis and memory)
     */
    public async clearAll(): Promise<void> {
        try {
            const client = this.getRedisClient();
            
            if (client && this.isRedisConnected) {
                // Delete all keys matching mje:* pattern
                const keys = await client.keys('mje:*');
                if (keys.length > 0) {
                    await client.del(...keys);
                    this.logger.info(`[Cache] Redis cleared ${keys.length} MJE cache entries`);
                }
            }
            
            // Clear memory cache
            let memCount = 0;
            for (const key of this.memoryCache.keys()) {
                if (key.startsWith('mje:')) {
                    this.memoryCache.delete(key);
                    memCount++;
                }
            }
            if (memCount > 0) {
                this.logger.info(`[Cache] Memory cleared ${memCount} MJE cache entries`);
            }
        } catch (err: any) {
            this.logger.warn(`[Cache] Clear all error: ${err.message}`);
        }
    }

    /**
     * Get cache statistics
     */
    public async stats(): Promise<{
        redisConnected: boolean;
        redisKeys: number | undefined;
        memoryKeys: number;
    }> {
        const client = this.getRedisClient();
        let redisKeys: number | undefined;

        if (client && this.isRedisConnected) {
            try {
                const keys = await client.keys('mje:*');
                redisKeys = keys.length;
            } catch {
                redisKeys = undefined;
            }
        }

        return {
            redisConnected: this.isRedisConnected,
            redisKeys,
            memoryKeys: this.memoryCache.size,
        };
    }

    /**
     * Initialize cache connection eagerly at application startup.
     * Logs connection status so it appears in the startup log alongside MongoDB/PostgreSQL.
     */
    public async init(): Promise<void> {
        if (!this.config.redis_enabled) {
            this.logger.info('[Cache] Redis disabled — using in-memory cache only');
            return;
        }
        // getRedisClient() creates the client and calls connect() inside
        this.getRedisClient();
    }

    /**
     * Close Redis connection gracefully
     */
    public async close(): Promise<void> {
        if (this.redisClient) {
            await this.redisClient.quit();
            this.redisClient = null;
            this.isRedisConnected = false;
            this.logger.info('[Cache] Redis connection closed');
        }
    }

    /**
     * Helper: Get or set cache (cache-aside pattern)
     * Fetches from cache, or executes fn and caches result if not found.
     */
    public async getOrSet<T>(
        key: string,
        fn: () => Promise<T>,
        ttlSeconds: number = CACHE_TTL.QUERY_RESULT
    ): Promise<T> {
        const cached = await this.get<T>(key);
        if (cached !== null) {
            return cached;
        }

        const inFlightExisting = this.inFlight.get(key);
        if (inFlightExisting) {
            this.logger.info(`[Cache] In-flight HIT: ${key}`);
            return inFlightExisting as Promise<T>;
        }

        const pending = (async () => {
            const result = await fn();
            await this.set(key, result, ttlSeconds);
            return result;
        })().finally(() => {
            this.inFlight.delete(key);
        });

        this.inFlight.set(key, pending as Promise<unknown>);

        return pending;
    }
}

// Singleton instance
export const cacheService = new CacheService();

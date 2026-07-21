import { PostgresConnection, type QueryResult, type QueryOptions, PostgresWriteConnection } from '../database/postgres.js';
import { cacheService, CACHE_TTL } from '../cache/cacheService.js';

/**
 * Base repository for PostgreSQL analytics queries.
 *
 * Provides cached + uncached query helpers and cache invalidation.
 * Each concrete repository supplies its own table name, cache prefix,
 * and query-timeout value.
 */
export abstract class BaseRepository {
    protected readonly cache = cacheService;

    constructor(
        protected readonly tableName: string,
        protected readonly cachePrefix: string,
        protected readonly queryTimeout: number,
    ) {}

    /**
     * Execute a cached query. Results are stored for `ttl` ms under a key
     * derived from `cachePrefix`, the SQL text, and the bound params.
     */
    protected async queryCached<T = any>(
        sql: string,
        params: any[] = [],
        ttl: number = CACHE_TTL.QUERY_RESULT,
    ): Promise<T[]> {
        const key = this.cache.key(this.cachePrefix, sql, JSON.stringify(params));
        return this.cache.getOrSet(
            key,
            async () => {
                const result = await PostgresConnection.executeQuery<T>(sql, params, {
                    timeout: this.queryTimeout,
                });
                return result.rows;
            },
            ttl,
        ) as Promise<T[]>;
    }

    /**
     * Execute a cached query returning the full QueryResult (rows + rowCount + fields).
     */
    protected async queryCachedFull<T = any>(
        sql: string,
        params: any[] = [],
        ttl: number = CACHE_TTL.QUERY_RESULT,
    ): Promise<QueryResult<T>> {
        const key = this.cache.key(this.cachePrefix, sql, JSON.stringify(params));
        return this.cache.getOrSet(
            key,
            async () => {
                return PostgresConnection.executeQuery<T>(sql, params, {
                    timeout: this.queryTimeout,
                });
            },
            ttl,
        ) as Promise<QueryResult<T>>;
    }

    /**
     * Execute a query without caching (e.g. for drilldowns or filter option lists).
     */
    protected async queryDirect<T = any>(
        sql: string,
        params: any[] = [],
    ): Promise<{ rows: T[]; rowCount: number }> {
        const result = await PostgresWriteConnection.executeQuery<T>(sql, params);
        return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
    }

    /** Invalidate all cached entries. */
    async invalidateCache(): Promise<void> {
        await this.cache.clearAll();
    }
}

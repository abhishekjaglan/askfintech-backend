import { jest } from '@jest/globals';

// Mock PostgresConnection / PostgresWriteConnection (current shared/ path)
jest.mock('../../shared/database/postgres.js', () => ({
    PostgresConnection: {
        executeQuery: jest.fn(),
    },
    PostgresWriteConnection: {
        executeQuery: jest.fn(),
        getClient: jest.fn(),
    },
}));

// Mock cacheService — pass-through so SQL actually reaches executeQuery
jest.mock('../../shared/cache/cacheService.js', () => ({
    cacheService: {
        key: jest.fn((...parts: string[]) => parts.join(':')),
        getOrSet: jest.fn(async (_key: string, factory: () => unknown) => factory()),
        clearAll: jest.fn(),
    },
    CACHE_TTL: {
        QUERY_RESULT: 300,
        FILTER_OPTIONS: 3600,
        KPI_SUMMARY: 300,
    },
}));

// Mock config
jest.mock('../../shared/utils/config.js', () => ({
    config: {
        postgres_revpro_analytics_timeout: 120000,
        postgres_statement_timeout: 60000,
    },
}));

// Mock logger
jest.mock('../../shared/utils/logger.js', () => ({
    logger: {
        info: jest.fn(),
        error: jest.fn(),
        warn: jest.fn(),
        debug: jest.fn(),
    },
}));

import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';
import { cacheService } from '../../shared/cache/cacheService.js';
import { revProAnalyticsService } from '../../modules/revpro/revProAnalyticsService.js';

const mockExecuteQuery = PostgresConnection.executeQuery as jest.MockedFunction<typeof PostgresConnection.executeQuery>;
const mockWriteExecuteQuery = PostgresWriteConnection.executeQuery as jest.MockedFunction<typeof PostgresWriteConnection.executeQuery>;
const mockClearAll = cacheService.clearAll as jest.MockedFunction<typeof cacheService.clearAll>;

beforeEach(() => {
    jest.clearAllMocks();
});

describe('RevPro Analytics Service', () => {
    it('getKPIs returns a parsed KPI summary from the aggregate query row', async () => {
        mockExecuteQuery.mockResolvedValue({
            rows: [{
                total_records: '10',
                total_amount_usd: '12345.67',
                out_of_balance_count: '2',
                out_of_balance_amount_usd: '89.10',
                distinct_statuses: '2',
                unique_regions: '3',
                unique_ledgers: '4',
            }],
            rowCount: 1,
            fields: [],
        });

        const result = await revProAnalyticsService.getKPIs({});

        expect(result.total_records).toBe(10);
        expect(result.total_amount_usd).toBeCloseTo(12345.67);
        expect(result.out_of_balance_count).toBe(2);
        expect(result.unique_regions).toBe(3);
        expect(result.unique_ledgers).toBe(4);
    });

    it('getKPIs returns zeroed summary when no rows are returned', async () => {
        mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0, fields: [] });

        const result = await revProAnalyticsService.getKPIs({});

        expect(result.total_records).toBe(0);
        expect(result.total_amount_usd).toBe(0);
    });

    it('getStatusDistribution returns status/count rows', async () => {
        mockExecuteQuery.mockResolvedValue({
            rows: [
                { status: 'NOT_IN_GL_AND_GL_INTF', count: 100 },
                { status: 'EXISTS_IN_GL', count: 5 },
            ],
            rowCount: 2,
            fields: [],
        });

        const result = await revProAnalyticsService.getStatusDistribution({ region: 'APAC' });

        expect(result).toHaveLength(2);
        expect(result[0]?.status).toBe('NOT_IN_GL_AND_GL_INTF');
    });

    it('getFilterOptions aggregates parallel DISTINCT queries', async () => {
        mockWriteExecuteQuery
            .mockResolvedValueOnce({ rows: [{ val: 'APAC' }, { val: 'NAMER' }], rowCount: 2, fields: [] })
            .mockResolvedValueOnce({ rows: [{ val: 'NOT_IN_GL_AND_GL_INTF' }], rowCount: 1, fields: [] })
            .mockResolvedValueOnce({ rows: [{ val: 'ATMUS-PL-USD' }], rowCount: 1, fields: [] })
            .mockResolvedValueOnce({ rows: [{ val: '510' }], rowCount: 1, fields: [] })
            .mockResolvedValueOnce({ rows: [{ val: 202512 }], rowCount: 1, fields: [] });

        const result = await revProAnalyticsService.getFilterOptions();

        expect(result.regions).toEqual(['APAC', 'NAMER']);
        expect(result.statuses).toEqual(['NOT_IN_GL_AND_GL_INTF']);
        expect(result.ledgers).toEqual(['ATMUS-PL-USD']);
        expect(result.periods).toEqual([202512]);
    });

    it('getDrilldownData returns rows + total from paired queries', async () => {
        mockWriteExecuteQuery
            .mockResolvedValueOnce({
                rows: [{ rc_id: 1, period_name: '12-25', status: 'NOT_IN_GL_AND_GL_INTF', region: 'NAMER' }],
                rowCount: 1,
                fields: [],
            })
            .mockResolvedValueOnce({ rows: [{ total: 1 }], rowCount: 1, fields: [] });

        const result = await revProAnalyticsService.getDrilldownData({}, 0, 100);

        expect(result.rows).toHaveLength(1);
        expect(result.total).toBe(1);
    });

    it('invalidateRevProQueryCache clears the cache', async () => {
        await revProAnalyticsService.invalidateRevProQueryCache();
        expect(mockClearAll).toHaveBeenCalledTimes(1);
    });
});

import { jest } from '@jest/globals';

// Mock PostgresConnection
jest.mock('../../database/postgres', () => ({
  PostgresConnection: {
    executeQuery: jest.fn(),
  },
}));

// Mock cacheService
jest.mock('../../services/cacheService', () => ({
  cacheGetOrSet: jest.fn(),
  cacheClearAll: jest.fn(),
  CACHE_TTL: {
    QUERY_RESULT: 300,
    FILTER_OPTIONS: 3600,
    KPI_SUMMARY: 300,
  },
}));

// Mock ioredis
jest.mock('ioredis', () => ({
  Redis: jest.fn().mockImplementation(() => ({
    keys: jest.fn().mockResolvedValue([]),
    del: jest.fn().mockResolvedValue(0),
    quit: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  })),
}));

// Mock config
jest.mock('../../utils/config', () => ({
  config: {
    redis_enabled: false,
    redis_host: 'localhost',
    redis_port: 6379,
    redis_password: undefined,
  },
}));

// Mock logger
jest.mock('../../utils/logger', () => ({
  logger: {
    info: jest.fn(),
    error: jest.fn(),
    warn: jest.fn(),
    debug: jest.fn(),
  },
}));

import { PostgresConnection } from '../../database/postgres';
import { cacheGetOrSet } from '../../services/cacheService';
import {
  getOpenQueue,
  getRejectionBreakdown,
  getATR4KPIs,
  getDrilldownATR2,
  getDrilldownATR4,
  invalidateATRQueryCache,
  getAgingByRegion,
  getAgingAmountByRegion,
} from '../../services/atrAnalyticsService';

const mockExecuteQuery = PostgresConnection.executeQuery as jest.MockedFunction<
  typeof PostgresConnection.executeQuery
>;
const mockCacheGetOrSet = cacheGetOrSet as jest.MockedFunction<typeof cacheGetOrSet>;

// Helper to make cacheGetOrSet pass through to the actual factory function
function setupCachePassthrough() {
  mockCacheGetOrSet.mockImplementation(async (_key, factory, _ttl) => {
    return factory();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

// =============================================================================
// invalidateATRQueryCache
// =============================================================================

describe('invalidateATRQueryCache', () => {
  it('completes without throwing when redis is disabled', async () => {
    await expect(invalidateATRQueryCache()).resolves.toBeUndefined();
  });
});

// =============================================================================
// getOpenQueue
// =============================================================================

describe('getOpenQueue', () => {
  it('returns open queue rows with COALESCE preparer and status_detailed', async () => {
    const mockRows = [
      { preparer: 'Alice', status_detailed: 'With Preparer', count: 5 },
      { preparer: 'Unknown', status_detailed: 'With Reviewer Level 1', count: 3 },
    ];
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: mockRows, rowCount: 2 } as any);

    const result = await getOpenQueue({}, 15);

    expect(result).toEqual(mockRows);
    expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
  });

  it('uses default limit of 15', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getOpenQueue({});

    const callArgs = mockExecuteQuery.mock.calls[0];
    const params = callArgs[1] as any[];
    // The last param should be the limit (15)
    expect(params[params.length - 1]).toBe(15);
  });

  it('uses provided custom limit', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getOpenQueue({}, 25);

    const callArgs = mockExecuteQuery.mock.calls[0];
    const params = callArgs[1] as any[];
    expect(params[params.length - 1]).toBe(25);
  });

  it('includes COALESCE in SQL for null-safe grouping', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getOpenQueue({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain("COALESCE(preparer, 'Unknown')");
    expect(sql).toContain("COALESCE(status_detailed, status, 'Unknown')");
  });

  it('applies source filter in WHERE clause', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getOpenQueue({ source: 'NCR' });

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    const params = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(sql).toContain('WHERE');
    expect(params).toContain('NCR');
  });

  it('applies period filter correctly', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getOpenQueue({ period: '202401' });

    const params = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(params).toContain(202401);
  });

  it('returns empty array when no rows found', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getOpenQueue({});

    expect(result).toEqual([]);
  });
});

// =============================================================================
// getRejectionBreakdown
// =============================================================================

describe('getRejectionBreakdown', () => {
  it('returns rejection bucket rows', async () => {
    const mockRows = [
      { bucket: 'Once', count: 10 },
      { bucket: 'Twice', count: 5 },
      { bucket: '3 Times', count: 2 },
      { bucket: '5+ Times', count: 1 },
    ];
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: mockRows, rowCount: 4 } as any);

    const result = await getRejectionBreakdown({});

    expect(result).toEqual(mockRows);
  });

  it('uses a CTE (WITH clause) for ordered results', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getRejectionBreakdown({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('WITH rejection_buckets AS');
    expect(sql).toContain('SELECT bucket, count');
    expect(sql).toContain('FROM rejection_buckets');
    expect(sql).toContain('ORDER BY');
    expect(sql).toContain("WHEN 'Once' THEN 1");
  });

  it('generates correct CASE expression for buckets', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getRejectionBreakdown({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain("WHEN rejections_count = 1 THEN 'Once'");
    expect(sql).toContain("WHEN rejections_count = 2 THEN 'Twice'");
    expect(sql).toContain("WHEN rejections_count = 3 THEN '3 Times'");
    expect(sql).toContain("WHEN rejections_count >= 5 THEN '5+ Times'");
  });

  it('filters by rejections_count > 0', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getRejectionBreakdown({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('rejections_count > 0');
  });

  it('applies source filter', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getRejectionBreakdown({ source: 'CATM' });

    const params = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(params).toContain('CATM');
  });

  it('returns empty array when no rejections found', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getRejectionBreakdown({});

    expect(result).toEqual([]);
  });
});

// =============================================================================
// getATR4KPIs
// =============================================================================

describe('getATR4KPIs', () => {
  const mockStatusRows = [
    {
      status: 'With Preparer',
      count: 10,
      net_amount: 5000.0,
      abs_amount: 5000.0,
    },
    {
      status: 'Closed',
      count: 20,
      net_amount: -3000.0,
      abs_amount: 3000.0,
    },
  ];

  const mockTotalRow = {
    total_items: 30,
    open_items: 10,
    total_amount: 8000.0,
    avg_days_open: 14.5,
  };

  it('returns ATR4 KPI summary with new fields', async () => {
    setupCachePassthrough();
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: mockStatusRows, rowCount: 2 } as any)
      .mockResolvedValueOnce({ rows: [mockTotalRow], rowCount: 1 } as any);

    const result = await getATR4KPIs({});

    expect(result.total_items).toBe(30);
    expect(result.open_items).toBe(10);
    expect(result.total_amount).toBe(8000.0);
    expect(result.avg_days_open).toBe(14.5);
  });

  it('returns items_by_status and value_by_status arrays', async () => {
    setupCachePassthrough();
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: mockStatusRows, rowCount: 2 } as any)
      .mockResolvedValueOnce({ rows: [mockTotalRow], rowCount: 1 } as any);

    const result = await getATR4KPIs({});

    expect(result.items_by_status).toHaveLength(2);
    expect(result.items_by_status[0]).toEqual({ status: 'With Preparer', count: 10 });
    expect(result.value_by_status[0]).toEqual({
      status: 'With Preparer',
      net_amount: 5000.0,
      abs_amount: 5000.0,
    });
  });

  it('handles null avg_days_open gracefully', async () => {
    setupCachePassthrough();
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: mockStatusRows, rowCount: 2 } as any)
      .mockResolvedValueOnce({
        rows: [{ ...mockTotalRow, avg_days_open: null }],
        rowCount: 1,
      } as any);

    const result = await getATR4KPIs({});

    expect(result.avg_days_open).toBeNull();
  });

  it('returns zeros when no rows found', async () => {
    setupCachePassthrough();
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getATR4KPIs({});

    expect(result.total_items).toBe(0);
    expect(result.open_items).toBe(0);
    expect(result.total_amount).toBe(0);
    expect(result.avg_days_open).toBeNull();
    expect(result.items_by_status).toEqual([]);
    expect(result.value_by_status).toEqual([]);
  });

  it('converts numeric strings to numbers', async () => {
    setupCachePassthrough();
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: mockStatusRows, rowCount: 2 } as any)
      .mockResolvedValueOnce({
        rows: [{ total_items: '30', open_items: '10', total_amount: '8000', avg_days_open: '14.5' }],
        rowCount: 1,
      } as any);

    const result = await getATR4KPIs({});

    expect(typeof result.total_items).toBe('number');
    expect(typeof result.open_items).toBe('number');
    expect(typeof result.total_amount).toBe('number');
    expect(typeof result.avg_days_open).toBe('number');
  });

  it('SQL includes open_items filter and avg_days_open', async () => {
    setupCachePassthrough();
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getATR4KPIs({});

    // Check second query (total query)
    const totalSql = mockExecuteQuery.mock.calls[1][0] as string;
    expect(totalSql).toContain('open_items');
    expect(totalSql).toContain('total_amount');
    expect(totalSql).toContain('avg_days_open');
    expect(totalSql).toContain("NOT ILIKE '%Closed%'");
  });

  it('applies filters to both status and total queries', async () => {
    setupCachePassthrough();
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getATR4KPIs({ source: 'NCR', period: '202401' });

    const statusParams = mockExecuteQuery.mock.calls[0][1] as any[];
    const totalParams = mockExecuteQuery.mock.calls[1][1] as any[];
    expect(statusParams).toContain('NCR');
    expect(statusParams).toContain(202401);
    expect(totalParams).toContain('NCR');
    expect(totalParams).toContain(202401);
  });
});

// =============================================================================
// getDrilldownATR2
// =============================================================================

describe('getDrilldownATR2', () => {
  const makeRow = (id: number): any => ({
    id,
    year: 2024,
    month: 'January',
    status: 'Open',
    status_detailed: 'With Preparer',
    account_id: `ACC-${id}`,
    region: 'NAMER',
    rejection_status: 'Not Rejected',
    ledger: 'GL',
    name: 'Test Account',
    preparer: 'Alice',
    reviewer_1: 'Bob',
    reviewer_2: null,
    days_overdue: 0,
    rejections_count: 0,
    source_system_balance: 1000,
    source: 'NCR',
  });

  it('returns DrilldownResult with total, rows, hasMore, nextCursor', async () => {
    const mockRows = [makeRow(1), makeRow(2), makeRow(3)];
    // First call: count query; second call: data query
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 3 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: mockRows, rowCount: 3 } as any);

    const result = await getDrilldownATR2({}, undefined, 1000);

    expect(result.rows).toHaveLength(3);
    expect(result.total).toBe(3);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('sets hasMore=true and nextCursor when more rows exist', async () => {
    // limit=2, fetch 3 rows (limit+1=3) to detect hasMore
    const mockRows = [makeRow(1), makeRow(2), makeRow(3)];
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 100 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: mockRows, rowCount: 3 } as any);

    const result = await getDrilldownATR2({}, undefined, 2);

    expect(result.hasMore).toBe(true);
    expect(result.rows).toHaveLength(2);
    expect(result.nextCursor).toBe(2); // Last row id from sliced result
  });

  it('includes total from count query', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 500 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [makeRow(1)], rowCount: 1 } as any);

    const result = await getDrilldownATR2({});

    expect(result.total).toBe(500);
  });

  it('uses baseParams for count query (not affected by cursor)', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 100 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [makeRow(50)], rowCount: 1 } as any);

    await getDrilldownATR2({ source: 'NCR' }, 40, 10);

    // Count query should have params WITHOUT cursor
    const countParams = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(countParams).toContain('NCR');
    expect(countParams).not.toContain(40); // cursor should not be in count params

    // Data query should have cursor in params
    const dataParams = mockExecuteQuery.mock.calls[1][1] as any[];
    expect(dataParams).toContain('NCR');
    expect(dataParams).toContain(40);
  });

  it('count SQL uses correct table and WHERE clause', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 0 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getDrilldownATR2({ source: 'NCR' });

    const countSql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(countSql).toContain('COUNT(*)::int AS total');
    expect(countSql).toContain('account_reconciliations_atr2');
    expect(countSql).toContain('WHERE');
  });

  it('returns total=0 when count query returns empty', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getDrilldownATR2({});

    expect(result.total).toBe(0);
  });

  it('applies filters to both count and data queries', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 5 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getDrilldownATR2({ source: 'NCR', period: '202401', region: 'NAMER' });

    const countParams = mockExecuteQuery.mock.calls[0][1] as any[];
    const dataSql = mockExecuteQuery.mock.calls[1][0] as string;

    expect(countParams).toContain('NCR');
    expect(countParams).toContain(202401);
    expect(countParams).toContain('NAMER');
    expect(dataSql).toContain('WHERE');
  });

  it('returns nextCursor=null when no rows returned', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 0 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getDrilldownATR2({});

    expect(result.nextCursor).toBeNull();
    expect(result.hasMore).toBe(false);
  });
});

// =============================================================================
// getDrilldownATR4
// =============================================================================

describe('getDrilldownATR4', () => {
  const makeRow = (id: number): any => ({
    id,
    year: 2024,
    month: 'January',
    status_detailed: 'With Preparer',
    account_id: `ACC-${id}`,
    atleos_region: 'NAMER',
    catm_region: null,
    age: 10,
    name: 'Test Item',
    account_type: 'Cash',
    reconciling_item_type: 'Timing Variance',
    impact: 'Balance Sheet',
    rec_rejection_status: 'Not Rejected',
    amount: 500.0,
    short_description: 'Test description',
    source: 'NCR',
  });

  it('returns DrilldownResult with total, rows, hasMore, nextCursor', async () => {
    const mockRows = [makeRow(1), makeRow(2)];
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 2 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: mockRows, rowCount: 2 } as any);

    const result = await getDrilldownATR4({}, undefined, 1000);

    expect(result.rows).toHaveLength(2);
    expect(result.total).toBe(2);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('detects hasMore when limit+1 rows returned', async () => {
    const mockRows = [makeRow(1), makeRow(2), makeRow(3)]; // 3 rows for limit=2
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 50 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: mockRows, rowCount: 3 } as any);

    const result = await getDrilldownATR4({}, undefined, 2);

    expect(result.hasMore).toBe(true);
    expect(result.rows).toHaveLength(2);
    expect(result.nextCursor).toBe(2);
  });

  it('uses correct ATR4 table name in count SQL', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 0 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getDrilldownATR4({});

    const countSql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(countSql).toContain('reconciliation_details_atr4');
  });

  it('uses baseParams for count query NOT cursor params', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 200 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [makeRow(150)], rowCount: 1 } as any);

    await getDrilldownATR4({ source: 'CATM' }, 100, 50);

    const countParams = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(countParams).toContain('CATM');
    expect(countParams).not.toContain(100); // cursor not in count params

    const dataParams = mockExecuteQuery.mock.calls[1][1] as any[];
    expect(dataParams).toContain('CATM');
    expect(dataParams).toContain(100); // cursor is in data params
  });

  it('returns total=0 when count query returns empty', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getDrilldownATR4({});

    expect(result.total).toBe(0);
  });

  it('data SQL selects expected ATR4 columns', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ total: 0 }], rowCount: 1 } as any)
      .mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getDrilldownATR4({});

    const dataSql = mockExecuteQuery.mock.calls[1][0] as string;
    expect(dataSql).toContain('status_detailed');
    expect(dataSql).toContain('account_id');
    expect(dataSql).toContain('atleos_region');
    expect(dataSql).toContain('catm_region');
    expect(dataSql).toContain('rec_rejection_status');
  });
});

// =============================================================================
// getAgingByRegion
// =============================================================================

describe('getAgingByRegion', () => {
  it('returns aging count rows', async () => {
    const mockRows = [
      { region: 'NAMER', value_threshold: '$<10K', aging_bucket: 'Current', count: 5 },
      { region: 'NAMER', value_threshold: '$<10K', aging_bucket: '1-30 Days', count: 3 },
      { region: 'EMEA', value_threshold: '$10K-100K', aging_bucket: '31-60 Days', count: 2 },
    ];
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: mockRows, rowCount: 3 } as any);

    const result = await getAgingByRegion({});

    expect(result).toEqual(mockRows);
    expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
  });

  it('SQL contains all six aging buckets including Current and 180+ Days', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain("THEN 'Current'");
    expect(sql).toContain("THEN '1-30 Days'");
    expect(sql).toContain("THEN '31-60 Days'");
    expect(sql).toContain("THEN '61-90 Days'");
    expect(sql).toContain("THEN '91-180 Days'");
    expect(sql).toContain("ELSE '180+ Days'");
  });

  it('SQL handles age = 0 as Current bucket first', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('COALESCE(age, 0) = 0');
  });

  it('SQL handles age in 91-180 range before 180+ catch-all', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('COALESCE(age, 0) <= 180');
  });

  it('SQL does NOT use old bucket names', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).not.toContain("'0-30 Days'");
    expect(sql).not.toContain("'91+ Days'");
  });

  it('uses CATM region expression when source is CATM', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({ source: 'CATM' });

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('organizational_unit');
    expect(sql).not.toContain("COALESCE(region, 'Unknown')");
  });

  it('uses region expression when source is NCR', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({ source: 'NCR' });

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain("COALESCE(region, 'Unknown')");
  });

  it('applies source filter in WHERE clause', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({ source: 'NCR' });

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    const params = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(sql).toContain('WHERE');
    expect(params).toContain('NCR');
  });

  it('applies period filter correctly', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({ period: '202401' });

    const params = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(params).toContain(202401);
  });

  it('returns empty array when no rows found', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getAgingByRegion({});

    expect(result).toEqual([]);
  });

  it('SQL includes ORDER BY region, value_threshold, aging_bucket', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('ORDER BY region, value_threshold, aging_bucket');
  });

  it('SQL includes COUNT(*)::int AS count', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('COUNT(*)::int AS count');
  });
});

// =============================================================================
// getAgingAmountByRegion
// =============================================================================

describe('getAgingAmountByRegion', () => {
  it('returns aging amount rows with net and abs amounts', async () => {
    const mockRows = [
      { region: 'NAMER', aging_bucket: 'Current', net_amount: 5000, abs_amount: 5000 },
      { region: 'NAMER', aging_bucket: '1-30 Days', net_amount: -2000, abs_amount: 2000 },
      { region: 'EMEA', aging_bucket: '91-180 Days', net_amount: 1500, abs_amount: 1500 },
    ];
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: mockRows, rowCount: 3 } as any);

    const result = await getAgingAmountByRegion({});

    expect(result).toEqual(mockRows);
    expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
  });

  it('SQL contains all six aging buckets including Current and 180+ Days', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain("THEN 'Current'");
    expect(sql).toContain("THEN '1-30 Days'");
    expect(sql).toContain("THEN '31-60 Days'");
    expect(sql).toContain("THEN '61-90 Days'");
    expect(sql).toContain("THEN '91-180 Days'");
    expect(sql).toContain("ELSE '180+ Days'");
  });

  it('SQL handles age = 0 as Current bucket first', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('COALESCE(age, 0) = 0');
  });

  it('SQL handles age in 91-180 range before 180+ catch-all', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('COALESCE(age, 0) <= 180');
  });

  it('SQL does NOT use old bucket names', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).not.toContain("'0-30 Days'");
    expect(sql).not.toContain("'91+ Days'");
  });

  it('uses CATM region expression when source is CATM', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({ source: 'CATM' });

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('organizational_unit');
    expect(sql).not.toContain("COALESCE(region, 'Unknown')");
  });

  it('uses region expression when source is NCR', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({ source: 'NCR' });

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain("COALESCE(region, 'Unknown')");
  });

  it('applies source filter in WHERE clause', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({ source: 'NCR' });

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    const params = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(sql).toContain('WHERE');
    expect(params).toContain('NCR');
  });

  it('applies period filter correctly', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({ period: '202401' });

    const params = mockExecuteQuery.mock.calls[0][1] as any[];
    expect(params).toContain(202401);
  });

  it('returns empty array when no rows found', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    const result = await getAgingAmountByRegion({});

    expect(result).toEqual([]);
  });

  it('SQL includes SUM(amount_functional) for net and abs amounts', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('SUM(amount_functional)');
    expect(sql).toContain('ABS(amount_functional)');
    expect(sql).toContain('net_amount');
    expect(sql).toContain('abs_amount');
  });

  it('SQL includes ORDER BY region, aging_bucket', async () => {
    setupCachePassthrough();
    mockExecuteQuery.mockResolvedValueOnce({ rows: [], rowCount: 0 } as any);

    await getAgingAmountByRegion({});

    const sql = mockExecuteQuery.mock.calls[0][0] as string;
    expect(sql).toContain('ORDER BY region, aging_bucket');
  });
});


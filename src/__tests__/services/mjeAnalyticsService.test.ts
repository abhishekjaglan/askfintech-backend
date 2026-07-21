import { jest } from '@jest/globals';

// Mock PostgresConnection
jest.mock('../../database/postgres', () => ({
  PostgresConnection: {
    executeQuery: jest.fn(),
  },
}));

// Mock cacheService — pass-through so SQL actually reaches executeQuery
jest.mock('../../services/cacheService', () => ({
  cacheGetOrSet: jest.fn(),
  cacheClearAll: jest.fn(),
  cacheKey: jest.fn((...args: string[]) => args.join(':')),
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
    postgres_mje_table: 'manual_journal_entries',
    postgres_mje_analytics_timeout: 600000,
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
  getKPIs,
  getTopAccounts,
  getRegionBreakdown,
  getDrilldownData,
  getDollarThresholdByRegion,
  getFilterOptions,
  invalidateMJEQueryCache,
} from '../../services/mjeAnalyticsService';

const mockExecuteQuery = PostgresConnection.executeQuery as jest.MockedFunction<
  typeof PostgresConnection.executeQuery
>;
const mockCacheGetOrSet = cacheGetOrSet as jest.MockedFunction<typeof cacheGetOrSet>;

/** Make cacheGetOrSet transparent — directly invokes the factory */
function setupCachePassthrough() {
  mockCacheGetOrSet.mockImplementation(async (_key: any, factory: any, _ttl: any) => {
    return factory();
  });
}

/** Returns a minimal KPI row so getKPIs can parse the result */
function kpiRow() {
  return {
    rows: [
      {
        total_entries: '10',
        total_usd_volume: '500000',
        unique_users: '3',
        unique_regions: '2',
        unique_accounts: '4',
        unique_entry_types: '1',
        unique_currencies: '2',
        total_debits_usd: '250000',
        total_credits_usd: '250000',
      },
    ],
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  setupCachePassthrough();
});

// =============================================================================
// invalidateMJEQueryCache
// =============================================================================
describe('invalidateMJEQueryCache', () => {
  it('calls cacheClearAll', async () => {
    const { cacheClearAll } = await import('../../services/cacheService');
    await invalidateMJEQueryCache();
    expect(cacheClearAll).toHaveBeenCalled();
  });
});

// =============================================================================
// includeReversals filter — buildWhereClause behaviour
// =============================================================================
describe('MJEFilters.includeReversals — SQL generation', () => {
  describe('getKPIs', () => {
    it('adds (is_reversal IS NOT TRUE) to SQL when includeReversals is "false"', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'false' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS NOT TRUE');
    });

    it('adds (is_reversal IS NOT TRUE) to SQL when includeReversals is "exclude"', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'exclude' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS NOT TRUE');
    });

    it('adds (is_reversal IS TRUE) to SQL when includeReversals is "only"', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'only' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS TRUE');
      expect(sql).not.toContain('IS NOT TRUE');
    });

    it('does NOT add reversal filter when includeReversals is "true"', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'true' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).not.toContain('is_reversal');
    });

    it('does NOT add reversal filter when includeReversals is omitted', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({});

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).not.toContain('is_reversal');
    });

    it('produces a WHERE clause containing the reversal condition alongside other filters', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ region: 'NA', includeReversals: 'false' });

      const [sql, params] = mockExecuteQuery.mock.calls[0] as any[];
      expect(sql).toContain('is_reversal IS NOT TRUE');
      expect(sql).toContain('company_level_1_name');
      expect(params).toContain('NA');
    });

    it('reversal condition uses IS NOT TRUE (safe for NULL)', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'false' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      // Must use IS NOT TRUE so that NULL rows (non-reversal) are kept
      expect(sql).toContain('IS NOT TRUE');
      expect(sql).not.toContain('= false');
      expect(sql).not.toContain('= FALSE');
    });

    it('does not add reversal condition for arbitrary string values other than "false"', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'yes' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).not.toContain('is_reversal');
    });

    it('"exclude" produces the same reversal condition as "false"', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'exclude' });
      const sqlExclude: string = (mockExecuteQuery.mock.calls[0] as any[])[0];

      mockExecuteQuery.mockClear();
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ includeReversals: 'false' });
      const sqlFalse: string = (mockExecuteQuery.mock.calls[0] as any[])[0];

      expect(sqlExclude).toContain('is_reversal IS NOT TRUE');
      expect(sqlFalse).toContain('is_reversal IS NOT TRUE');
    });

    it('"only" adds reversal-only filter alongside other filters', async () => {
      mockExecuteQuery.mockResolvedValue(kpiRow() as any);

      await getKPIs({ region: 'EMEA', includeReversals: 'only' });

      const [sql, params] = mockExecuteQuery.mock.calls[0] as any[];
      expect(sql).toContain('is_reversal IS TRUE');
      expect(sql).toContain('company_level_1_name');
      expect(params).toContain('EMEA');
    });
  });

  describe('getTopAccounts', () => {
    it('adds reversal filter when includeReversals is "false"', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

      await getTopAccounts({ includeReversals: 'false' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS NOT TRUE');
    });

    it('adds (is_reversal IS NOT TRUE) when includeReversals is "exclude"', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

      await getTopAccounts({ includeReversals: 'exclude' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS NOT TRUE');
    });

    it('adds (is_reversal IS TRUE) when includeReversals is "only"', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

      await getTopAccounts({ includeReversals: 'only' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS TRUE');
      expect(sql).not.toContain('IS NOT TRUE');
    });

    it('omits reversal filter when includeReversals is not set', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

      await getTopAccounts({});

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).not.toContain('is_reversal');
    });
  });

  describe('getRegionBreakdown', () => {
    it('adds reversal filter when includeReversals is "false"', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

      await getRegionBreakdown({ includeReversals: 'false' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS NOT TRUE');
    });
  });

  describe('getDrilldownData', () => {
    it('adds reversal filter when includeReversals is "false"', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

      await getDrilldownData({ includeReversals: 'false' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS NOT TRUE');
    });

    it('adds (is_reversal IS NOT TRUE) when includeReversals is "exclude"', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

      await getDrilldownData({ includeReversals: 'exclude' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS NOT TRUE');
    });

    it('adds (is_reversal IS TRUE) when includeReversals is "only"', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

      await getDrilldownData({ includeReversals: 'only' });

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).toContain('is_reversal IS TRUE');
      expect(sql).not.toContain('IS NOT TRUE');
    });

    it('omits reversal filter when includeReversals is not set', async () => {
      mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

      await getDrilldownData({});

      const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
      expect(sql).not.toContain('is_reversal');
    });
  });
});

// =============================================================================
// getKPIs — general contract
// =============================================================================
describe('getKPIs — general contract', () => {
  it('returns numeric KPI fields', async () => {
    mockExecuteQuery.mockResolvedValue(kpiRow() as any);

    const result = await getKPIs({});

    expect(typeof result.total_entries).toBe('number');
    expect(typeof result.total_usd_volume).toBe('number');
    expect(typeof result.unique_users).toBe('number');
  });

  it('uses header granularity by default', async () => {
    mockExecuteQuery.mockResolvedValue(kpiRow() as any);

    await getKPIs({}, 'header');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('COUNT(DISTINCT journal_entry_header_identifier)');
  });

  it('uses COUNT(*) for line granularity', async () => {
    mockExecuteQuery.mockResolvedValue(kpiRow() as any);

    await getKPIs({}, 'line');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('COUNT(*)');
  });
});

// =============================================================================
// getDollarThresholdByRegion — ThresholdColumn SQL generation
// =============================================================================
describe('getDollarThresholdByRegion — thresholdColumn SQL generation', () => {
  it('uses journal_entry_net_amount_usd by default (net)', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({});

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_net_amount_usd');
    expect(sql).not.toContain('journal_entry_debit_amount_usd');
    expect(sql).not.toContain('journal_entry_credit_amount_usd');
  });

  it('uses journal_entry_net_amount_usd when thresholdColumn is "net"', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'header', 'net');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_net_amount_usd');
    expect(sql).not.toContain('journal_entry_debit_amount_usd');
    expect(sql).not.toContain('journal_entry_credit_amount_usd');
  });

  it('uses journal_entry_debit_amount_usd when thresholdColumn is "debit"', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'header', 'debit');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_debit_amount_usd');
  });

  it('uses journal_entry_credit_amount_usd when thresholdColumn is "credit"', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'header', 'credit');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_credit_amount_usd');
  });

  it('uses COALESCE(NULLIF...) expression when thresholdColumn is "smart"', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'header', 'smart');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('NULLIF');
    expect(sql).toContain('journal_entry_debit_amount_usd');
    expect(sql).toContain('journal_entry_credit_amount_usd');
    expect(sql).toContain('journal_entry_net_amount_usd');
  });

  it('applies debit column in line-granularity query', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'line', 'debit');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_debit_amount_usd');
  });

  it('applies credit column in line-granularity query', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'line', 'credit');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_credit_amount_usd');
  });
});

// =============================================================================
// getDrilldownData — dollarBucketColumn filter for HAVING clause
// =============================================================================
describe('getDrilldownData — dollarBucketColumn filter in HAVING', () => {
  it('uses debit column in HAVING when dollarBucketColumn is "debit"', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

    await getDrilldownData({
      dollarBucket: 'Under $100',
      dollarBucketColumn: 'debit',
    });

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_debit_amount_usd');
  });

  it('uses credit column in HAVING when dollarBucketColumn is "credit"', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

    await getDrilldownData({
      dollarBucket: 'Under $100',
      dollarBucketColumn: 'credit',
    });

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_credit_amount_usd');
  });

  it('defaults to net column in HAVING when dollarBucketColumn is omitted', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

    await getDrilldownData({
      dollarBucket: 'Under $100',
    });

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('journal_entry_net_amount_usd');
  });

  it('uses smart COALESCE expression in HAVING when dollarBucketColumn is "smart"', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 } as any);

    await getDrilldownData({
      dollarBucket: 'Under $100',
      dollarBucketColumn: 'smart',
    });

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('NULLIF');
  });
});

// =============================================================================
// region filter — uses company_level_1_name (not geography_level_4_name)
// =============================================================================
describe('region filter — column name change', () => {
  it('getKPIs uses company_level_1_name for region filter', async () => {
    mockExecuteQuery.mockResolvedValue(kpiRow() as any);

    await getKPIs({ region: 'AMER' });

    const [sql, params] = mockExecuteQuery.mock.calls[0] as any[];
    expect(sql).toContain('company_level_1_name');
    expect(sql).not.toContain('geography_level_4_name');
    expect(params).toContain('AMER');
  });

  it('getRegionBreakdown selects company_level_1_name as region', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getRegionBreakdown({});

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('company_level_1_name AS region');
    expect(sql).not.toContain('geography_level_4_name');
  });

  it('getDollarThresholdByRegion uses company_level_1_name', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({});

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('company_level_1_name AS region');
    expect(sql).not.toContain('geography_level_4_name');
  });

  it('getTopAccounts counts distinct company_level_1_name for unique_regions', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getTopAccounts({});

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    expect(sql).toContain('COUNT(DISTINCT company_level_1_name)');
    expect(sql).not.toContain('COUNT(DISTINCT geography_level_4_name)');
  });
});

// =============================================================================
// getDollarThresholdByRegion — new BUCKET_RANGES
// =============================================================================
describe('getDollarThresholdByRegion — new BUCKET_RANGES', () => {
  it('bucket_id mapping includes finer ranges beyond $100K', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({});

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    // New thresholds at 500000, 1000000, 2000000, 5000000, 10000000
    expect(sql).toContain('500000');
    expect(sql).toContain('10000000');
  });

  it('returns "Over $10,000,000" bucket label for the highest bucket', async () => {
    mockExecuteQuery.mockResolvedValue({
      rows: [{ region: 'AMER', bucket_id: 12, entry_count: 5 }],
    } as any);

    const result = await getDollarThresholdByRegion({});

    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dollar_bucket: 'Over $10,000,000', entry_count: 5 }),
      ])
    );
  });

  it('returns "$100,000 - $500,000" for bucket_id 7', async () => {
    mockExecuteQuery.mockResolvedValue({
      rows: [{ region: 'EMEA', bucket_id: 7, entry_count: 3 }],
    } as any);

    const result = await getDollarThresholdByRegion({});

    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dollar_bucket: '$100,000 - $500,000', entry_count: 3 }),
      ])
    );
  });

  it('returns "$500,000 - $1,000,000" for bucket_id 8', async () => {
    mockExecuteQuery.mockResolvedValue({
      rows: [{ region: 'APAC', bucket_id: 8, entry_count: 2 }],
    } as any);

    const result = await getDollarThresholdByRegion({});

    expect(result).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ dollar_bucket: '$500,000 - $1,000,000', entry_count: 2 }),
      ])
    );
  });

  it('unknown bucket_id falls back to "Bucket N" label', async () => {
    mockExecuteQuery.mockResolvedValue({
      rows: [
        { region: 'AMER', bucket_id: 99, entry_count: 1 },
        { region: 'AMER', bucket_id: 1, entry_count: 10 },
      ],
    } as any);

    const result = await getDollarThresholdByRegion({});

    const bucketLabels = result.map((r: any) => r.dollar_bucket);
    expect(bucketLabels).toContain('Bucket 99');
    expect(bucketLabels).toContain('Under $100');
  });
});

// =============================================================================
// getDollarThresholdByRegion — smart aggregated threshold (SUM-based)
// =============================================================================
describe('getDollarThresholdByRegion — smart aggregated thresholdColumn', () => {
  it('uses SUM-based COALESCE(NULLIF(SUM(...))) expression for header granularity + smart', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'header', 'smart');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    // The new aggregated-smart formula uses SUM() inside NULLIF
    expect(sql).toContain('SUM(');
    expect(sql).toContain('NULLIF');
    expect(sql).toContain('journal_entry_debit_amount_usd');
    expect(sql).toContain('journal_entry_credit_amount_usd');
    expect(sql).toContain('journal_entry_net_amount_usd');
  });

  it('line granularity smart uses row-level COALESCE (not SUM-based)', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getDollarThresholdByRegion({}, 'line', 'smart');

    const sql: string = (mockExecuteQuery.mock.calls[0] as any[])[0];
    // Line-level smart still uses COALESCE with NULLIF but without SUM aggregation wrapping
    expect(sql).toContain('COALESCE');
    expect(sql).toContain('NULLIF');
  });
});

// =============================================================================
// getFilterOptions — includes posterIds
// =============================================================================
describe('getFilterOptions — posterIds field', () => {
  it('returns posterIds array in filter options', async () => {
    mockExecuteQuery
      .mockResolvedValueOnce({ rows: [{ value: 'AMER' }] } as any)        // regions
      .mockResolvedValueOnce({ rows: [{ value: 'Manual' }] } as any)      // entryTypes
      .mockResolvedValueOnce({ rows: [{ value: 'USD' }] } as any)         // currencies
      .mockResolvedValueOnce({ rows: [{ value: 'Acct1' }] } as any)       // accounts
      .mockResolvedValueOnce({ rows: [{ value: 'HFM1' }] } as any)        // hfmProducts
      .mockResolvedValueOnce({ rows: [{ value: '2024-01' }] } as any)     // periods
      .mockResolvedValueOnce({ rows: [{ value: '2024' }] } as any)        // years
      .mockResolvedValueOnce({ rows: [{ min_date: '2024-01-01', max_date: '2024-12-31' }] } as any) // dateRange
      .mockResolvedValueOnce({ rows: [{ value: 'Finance' }] } as any)     // departments
      .mockResolvedValueOnce({ rows: [{ value: 'GL' }] } as any)          // ledgerNames
      .mockResolvedValueOnce({ rows: [{ value: 'Primary' }] } as any)     // ledgerTypes
      .mockResolvedValueOnce({ rows: [{ id: 'u001', name: 'Alice' }, { id: 'u002', name: 'Bob' }] } as any); // posterIds

    const result = await getFilterOptions();

    expect(result).toHaveProperty('posterIds');
    expect(result.posterIds).toEqual([
      { id: 'u001', name: 'Alice' },
      { id: 'u002', name: 'Bob' },
    ]);
  });

  it('posterIds query joins employee_hierarchy for display names', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getFilterOptions();

    // Find the call that contains the posterIds query
    const posterCall = (mockExecuteQuery.mock.calls as any[][]).find(([sql]) =>
      typeof sql === 'string' && sql.includes('employee_hierarchy') && sql.includes('employee_name')
    );
    expect(posterCall).toBeDefined();
  });

  it('posterIds query uses company_level_1_name column (not geography_level_4_name) in regions', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [] } as any);

    await getFilterOptions();

    const regionsCall = (mockExecuteQuery.mock.calls as any[][]).find(([sql]) =>
      typeof sql === 'string' && sql.includes('company_level_1_name') && !sql.includes('employee_hierarchy')
    );
    expect(regionsCall).toBeDefined();
    const [regionsSql] = regionsCall!;
    expect(regionsSql).not.toContain('geography_level_4_name');
  });
});

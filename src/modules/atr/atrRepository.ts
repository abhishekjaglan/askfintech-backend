/**
 * ATR Analytics Service
 * Provides pre-built parameterized SQL queries for the ATR (Account Reconciliation) analytics dashboard.
 * 
 * TABLES:
 * - account_reconciliations_atr2: Account-level summaries (one row per account per period)
 * - reconciliation_details_atr4: Line-item details (multiple rows per account)
 * 
 * SOURCES:
 * - NCR (Atleos): Has region, department, ledger segments
 * - CATM (CardTronics): Uses organizational_unit as region, fewer columns
 * 
 * CACHING:
 * - Filter options: 60 minutes
 * - KPIs and charts: 5 minutes
 * - Drilldown: No cache (too many permutations)
 * - Key prefix: 'atr:' (isolated from MJE 'query:' namespace)
 * 
 * PERFORMANCE:
 * - Uses rag_readonly user for all reads
 * - Statement timeout: 60s (vs MJE 10 min — ATR tables are much smaller)
 * - Leverages existing composite indexes on (period_year_month, source/region/status)
 */

import { BaseRepository } from '../../shared/repositories/baseRepository.js';
import { logger } from '../../shared/utils/logger.js';
import { CACHE_TTL } from '../../shared/cache/cacheService.js';
import { config } from '../../shared/utils/config.js';
import type {
  ATRFilters,
  ATR2KPISummary,
  ATR4KPISummary,
  HistoricalKPISummary,
  RecItemsKPISummary,
  StatusByDimensionRow,
  PctClosedRow,
  ReconcilingValueRow,
  OpenQueueRow,
  RejectionBucketRow,
  AgingCountRow,
  AgingAmountRow,
  TrendDataRow,
  AgingTrendRow,
  DaysLateBucketRow,
  ATR2DrilldownRow,
  ATR4DrilldownRow,
  DrilldownResult,
  ATRFilterOptions,
  StatusCount,
  StatusValue,
  BalanceRow,
  RejectionRow,
  ItemsByDimensionRow,
} from './atrTypes.js';

// Table names
const ATR2_TABLE = 'account_reconciliations_atr2';
const ATR4_TABLE = 'reconciliation_details_atr4';

// Statement timeout for ATR queries (60 seconds)
const ATR_QUERY_TIMEOUT = 60000;

// Cache key prefix for ATR (isolated from MJE)
const ATR_CACHE_PREFIX = 'atr';

// =============================================================================
// KEY CALLOUTS
// =============================================================================

import type {
  KeyCalloutsData,
  KeyCalloutsHistoricalRow,
  KPITargetProgress,
  ItemsByRegionAmountRow,
  AgingRegionSummaryRow,
  AgingAmountTrendRow,
  AgingAmountTrendResponse,
  KeyCalloutsSnapshotData,
  KeyCalloutsSnapshotSummary,
  KeyCalloutsSnapshotRecord,
} from './atrTypes.js';

/**
 * December 2025 benchmark values (hardcoded per meeting decision).
 * These were one-time adjustments due to year-end close decisions.
 * Only used for KPI Target Progress, NOT for the highlights comparison.
 */
const DEC_2025_BENCHMARK = {
  period: 202512,
  count_rec_items: 2092,
  items_aged_60_plus: 68,
};

const KEY_CALLOUT_HISTORY_START_PERIOD = 202511;

/**
 * First period computed live from ATR4 for the Account Reconciliation Trend Analysis
 * visual. Every quarter-end column before 2026 (Dec-2024 through Dec-2025) is instead
 * served from FIXED_TREND_ANALYSIS_BUCKETS below, sourced from the reference report,
 * because the source system changed hands (Accenture -> in-house) during that window
 * and the historical ATR4 data does not reproduce the originally reported figures for
 * those periods. 2026-onward periods (including whatever the current period resolves
 * to) are trusted and continue to be computed live - that query logic is unchanged.
 */
const LIVE_TREND_ANALYSIS_START_PERIOD = 202601;

/**
 * Fixed (hardcoded) aging-bucket values for every pre-2026 quarter-end column shown on
 * the Account Reconciliation Trend Analysis visual, sourced from the reference report.
 * These never change and are never recomputed from ATR4, regardless of what's loaded
 * into the database for those periods - see LIVE_TREND_ANALYSIS_START_PERIOD above for
 * why. Only the 5 real buckets are defined per period (no synthetic "Total") - the Total
 * row is always frontend-computed by summing buckets, same as every live period, so no
 * special-casing is needed downstream. Verified against the reference report: each
 * period's buckets sum exactly to that period's reported Total row.
 */
const FIXED_TREND_ANALYSIS_BUCKETS: Record<number, Record<string, { total_count: number; over_100k_count: number }>> = {
  202412: {
    '180+': { total_count: 5899, over_100k_count: 1138 },
    '91-180': { total_count: 2960, over_100k_count: 499 },
    '61-90': { total_count: 1892, over_100k_count: 601 },
    '31-60': { total_count: 3208, over_100k_count: 758 },
    '0-30': { total_count: 4703, over_100k_count: 406 },
  },
  202503: {
    '180+': { total_count: 3216, over_100k_count: 177 },
    '91-180': { total_count: 1713, over_100k_count: 176 },
    '61-90': { total_count: 1840, over_100k_count: 305 },
    '31-60': { total_count: 2956, over_100k_count: 544 },
    '0-30': { total_count: 5488, over_100k_count: 411 },
  },
  202506: {
    '180+': { total_count: 3486, over_100k_count: 51 },
    '91-180': { total_count: 1108, over_100k_count: 34 },
    '61-90': { total_count: 360, over_100k_count: 14 },
    '31-60': { total_count: 510, over_100k_count: 107 },
    '0-30': { total_count: 4691, over_100k_count: 60 },
  },
  202509: {
    '180+': { total_count: 625, over_100k_count: 54 },
    '91-180': { total_count: 252, over_100k_count: 14 },
    '61-90': { total_count: 145, over_100k_count: 6 },
    '31-60': { total_count: 152, over_100k_count: 11 },
    '0-30': { total_count: 3286, over_100k_count: 208 },
  },
  202512: {
    '180+': { total_count: 6, over_100k_count: 0 },
    '91-180': { total_count: 20, over_100k_count: 1 },
    '61-90': { total_count: 42, over_100k_count: 0 },
    '31-60': { total_count: 249, over_100k_count: 14 },
    '0-30': { total_count: 1775, over_100k_count: 158 },
  },
};

const KPI_TARGETS = {
  count_recons: 4431,
  count_late_recons: 0,
  avg_days_late: 0,
  count_rec_items: 1465,
  items_aged_60_plus: 0,
};

/**
 * Key-callouts rec-item scope:
 * - include only adjustment-to-source/subsystem item types
 * - exclude Timing Variance reconciling item type
 */
const KEY_CALLOUT_REC_ITEMS_FILTER = `
  type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
  AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
`;

const ATR_FX_RATES_TABLE = 'atr_fx_rates';

export class ATRRepository extends BaseRepository {
    constructor() {
        super(ATR2_TABLE, ATR_CACHE_PREFIX, ATR_QUERY_TIMEOUT);
    }
    // =============================================================================
    // CACHE HELPERS
    // =============================================================================

    /** Clear all ATR query cache (called after data reload) */
    async invalidateATRQueryCache(): Promise<void> {
      await this.invalidateCache();
      logger.info('[ATR] Query result cache cleared');
    }
    
    
    // =============================================================================
    // FILTER HELPERS
    // =============================================================================

    /** Split comma-separated filter value into array; also handles pre-split string arrays */
    private splitMulti(val: string | string[]): string[] {
      if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean);
      return val.split(',').map((v) => v.trim()).filter(Boolean);
    }

    private normalizeAgingBracket(raw: string): '0-30' | '31-60' | '61-90' | '91-180' | '180+' | null {
      const normalized = raw.toLowerCase().replace(/\s+/g, '');
      if (['0-30', '1-30', 'current', 'currentperiod'].includes(normalized)) return '0-30';
      if (['31-60', '31-60days'].includes(normalized)) return '31-60';
      if (['61-90', '61-90days'].includes(normalized)) return '61-90';
      if (['91-180', '91-180days'].includes(normalized)) return '91-180';
      if (['180+', '180plus', '180+days', '181+'].includes(normalized)) return '180+';
      return null;
    }
    /** Build parameterized WHERE clause for ATR queries */
    private buildATRWhereClause(
      filters: ATRFilters,
      table: 'atr2' | 'atr4' = 'atr2'
    ): { clause: string; params: any[] } {
      const conditions: string[] = [];
      const params: any[] = [];
      let idx = 1;

      // Helper to add a multi-value filter condition
      const addMultiFilter = (filterVal: string | string[] | undefined, column: string) => {
        if (!filterVal || (Array.isArray(filterVal) && filterVal.length === 0)) return;
        const vals = this.splitMulti(filterVal as string | string[]);
        if (vals.length === 1) {
          conditions.push(`${column} = $${idx}`);
          params.push(vals[0]);
          idx++;
        } else if (vals.length > 1) {
          const placeholders = vals.map((_, i) => `$${idx + i}`).join(', ');
          conditions.push(`${column} IN (${placeholders})`);
          params.push(...vals);
          idx += vals.length;
        }
      };

      // Helper for integer multi-value filters
      const addMultiFilterInt = (filterVal: string | string[] | undefined, column: string) => {
        if (!filterVal || (Array.isArray(filterVal) && filterVal.length === 0)) return;
        const vals = this.splitMulti(filterVal as string | string[]).map((v) => parseInt(v, 10)).filter((v) => !isNaN(v));
        if (vals.length === 1) {
          conditions.push(`${column} = $${idx}`);
          params.push(vals[0]);
          idx++;
        } else if (vals.length > 1) {
          const placeholders = vals.map((_, i) => `$${idx + i}`).join(', ');
          conditions.push(`${column} IN (${placeholders})`);
          params.push(...vals);
          idx += vals.length;
        }
      };

      // Period (YYYYMM integer)
      addMultiFilterInt(filters.period, 'period_year_month');

      // Source
      addMultiFilter(filters.source, 'source');

      // Location & Organization
      addMultiFilter(filters.region, 'region');
      addMultiFilter(filters.orgUnit, 'organizational_unit');
      addMultiFilter(filters.department, 'department');

      // Status
      addMultiFilter(filters.status, 'status');
      addMultiFilter(filters.statusDetailed, 'status_detailed');

      // Account identifiers
      addMultiFilter(filters.ledger, 'ledger');
      addMultiFilter(filters.company, 'company');

      // Account ID - support partial match
      if (filters.accountId) {
        const vals = this.splitMulti(filters.accountId);
        const firstVal = vals[0];
        if (vals.length === 1 && firstVal) {
          // Single value: exact match or LIKE if contains wildcard
          if (firstVal.includes('%')) {
            conditions.push(`account_id ILIKE $${idx}`);
          } else {
            conditions.push(`account_id = $${idx}`);
          }
          params.push(firstVal);
          idx++;
        } else if (vals.length > 1) {
          const placeholders = vals.map((_, i) => `$${idx + i}`).join(', ');
          conditions.push(`account_id IN (${placeholders})`);
          params.push(...vals);
          idx += vals.length;
        }
      }

      // People
      addMultiFilter(filters.preparer, 'preparer');
      addMultiFilter(filters.reviewer1, 'reviewer_1');
      addMultiFilter(filters.reviewer2, 'reviewer_2');

      // Frequency
      addMultiFilter(filters.frequency, 'preparer_frequency');

      // ATR4-specific filters
      if (table === 'atr4') {
        addMultiFilter(filters.accountType, 'account_type');
        addMultiFilter(filters.itemType, 'type');
        addMultiFilter(filters.impact, 'impact');
        addMultiFilter(filters.reconcilingItemType, 'reconciling_item_type');
        // risk_rating is ATR4-only: NCR values are Low/Medium/High, CATM values are
        // still legacy Key/Non-Key until that source's file format is updated. Scoped
        // to atr4 because ATR2's risk_rating column is always stale Key/Non-Key
        // (no source file for ATR2 has a RISK_RATING column yet).
        addMultiFilter(filters.riskRating, 'risk_rating');
      }

      // Derived: rejection status
      if (filters.rejectionStatus) {
        if (filters.rejectionStatus === 'Rejected') {
          conditions.push(`rejections_count > 0`);
        } else if (filters.rejectionStatus === 'Not Rejected') {
          conditions.push(`(rejections_count IS NULL OR rejections_count = 0)`);
        }
      }

      // Derived: overdue status (ATR2 only)
      if (table === 'atr2' && filters.overdueStatus) {
        if (filters.overdueStatus === 'Overdue') {
          conditions.push(`days_overdue > 0`);
        } else if (filters.overdueStatus === 'On Time') {
          conditions.push(`(days_overdue IS NULL OR days_overdue = 0)`);
        }
      }

      // Derived: value threshold (based on absolute balance)
      if (filters.valueThreshold) {
        // Each period uses its respective FX rates
        const absExpr = table === 'atr4'
          ? `ABS(
              CASE
                WHEN source = 'NCR' THEN COALESCE(amount_reporting, amount_functional, 0)
                WHEN source = 'CATM' THEN COALESCE(amount_functional, 0) * COALESCE((
                  SELECT fx.rate
                  FROM ${ATR_FX_RATES_TABLE} fx
                  WHERE fx.period_year_month = period_year_month
                    AND UPPER(fx.from_currency) = UPPER(COALESCE(source_system_balance_functional_currency, 'USD'))
                    AND UPPER(fx.to_currency) = 'USD'
                  ORDER BY fx.id DESC
                  LIMIT 1
                ), 1)
                ELSE COALESCE(amount_reporting, amount_functional, 0)
              END
            )`
          : `ABS(COALESCE(source_system_balance_functional, 0))`;

        switch (filters.valueThreshold) {
          case '$<10K':
            conditions.push(`${absExpr} < 10000`);
            break;
          case '$10K-100K':
            conditions.push(`${absExpr} >= 10000`);
            conditions.push(`${absExpr} < 100000`);
            break;
          case '$>100K':
            conditions.push(`${absExpr} >= 100000`);
            break;
        }
      }

      // Derived: aging bracket (ATR4 only - uses age column)
      if (table === 'atr4' && filters.agingBracket) {
        const brackets = this.splitMulti(filters.agingBracket);
        const agingConditions: string[] = [];
        for (const rawBracket of brackets) {
          const bracket = this.normalizeAgingBracket(rawBracket);
          if (!bracket) continue;
          switch (bracket) {
            case '0-30':
              agingConditions.push(`(age >= 0 AND age <= 30)`);
              break;
            case '31-60':
              agingConditions.push(`(age >= 31 AND age <= 60)`);
              break;
            case '61-90':
              agingConditions.push(`(age >= 61 AND age <= 90)`);
              break;
            case '91-180':
              agingConditions.push(`(age >= 91 AND age <= 180)`);
              break;
            case '180+':
              agingConditions.push(`(age > 180)`);
              break;
          }
        }
        if (agingConditions.length > 0) {
          conditions.push(`(${agingConditions.join(' OR ')})`);
        }
      }

      // Exclusion filter: exclude specific reconciling item types (ATR4 only)
      if (table === 'atr4' && filters.excludeReconcilingItemType) {
        const excludeVals = this.splitMulti(filters.excludeReconcilingItemType);
        for (const val of excludeVals) {
          conditions.push(`LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> LOWER($${idx})`);
          params.push(val.trim());
          idx++;
        }
      }

      const clause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      return { clause, params };
    }
    /** Helper to append AND to existing WHERE or start WHERE */
    private andWhere(clause: string): string {
      return clause ? 'AND' : 'WHERE';
    }

    /** Source-aware amount used by key-callout visuals and drilldown.
     * NCR uses reporting amount; CATM uses functional amount converted by period FX to USD. */
    private keyCalloutAmountExpr(alias = 'd'): string {
      return `
        CASE
          WHEN ${alias}.source = 'NCR'
            THEN COALESCE(${alias}.amount_reporting, ${alias}.amount_functional, 0)
          WHEN ${alias}.source = 'CATM'
            THEN COALESCE(${alias}.amount_functional, 0) * COALESCE((
                SELECT fx.rate
                FROM ${ATR_FX_RATES_TABLE} fx
                WHERE fx.period_year_month = ${alias}.period_year_month
                  AND UPPER(fx.from_currency) = UPPER(COALESCE(${alias}.source_system_balance_functional_currency, 'USD'))
                  AND UPPER(fx.to_currency) = 'USD'
                ORDER BY fx.id DESC
                LIMIT 1
              ), 1)
          ELSE COALESCE(${alias}.amount_reporting, ${alias}.amount_functional, 0)
        END
      `;
    }

    /** Absolute amount used for key-callout threshold bucketing. */
    private keyCalloutThresholdAbsExpr(alias = 'd'): string {
      const amountExpr = this.keyCalloutAmountExpr(alias);
      return `ABS(${amountExpr})`;
    }

    private keyCalloutThresholdLabelExpr(alias = 'd'): string {
      const absExpr = this.keyCalloutThresholdAbsExpr(alias);
      return `
        CASE
          WHEN ${absExpr} < 10000 THEN '$<10K'
          WHEN ${absExpr} >= 10000 AND ${absExpr} < 100000 THEN '$10K-100K'
          ELSE '$>100K'
        END
      `;
    }

    private normalizeSnapshotDate(snapshotDate: string): string {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(snapshotDate)) {
        throw new Error('Invalid snapshotDate. Expected YYYY-MM-DD');
      }
      return snapshotDate;
    }
    // =============================================================================
    // FILTER OPTIONS
    // =============================================================================

    async getATRFilterOptions(): Promise<ATRFilterOptions> {
      const cacheKey = `${ATR_CACHE_PREFIX}:filters`;

      return this.cache.getOrSet(
        cacheKey,
        async () => {
          // Query distinct values from both tables
          const [
            periods,
            sources,
            regions,
            orgUnits,
            departments,
            statuses,
            statusesDetailed,
            riskRatings,
            ledgers,
            companies,
            preparers,
            reviewers,
            accountTypes,
            itemTypes,
            impacts,
            reconcilingItemTypes,
            frequencies,
          ] = await Promise.all([
            this.queryDirect<{ val: number }>(`SELECT DISTINCT period_year_month AS val FROM ${ATR2_TABLE} WHERE period_year_month IS NOT NULL ORDER BY val DESC`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT source AS val FROM ${ATR2_TABLE} WHERE source IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT region AS val FROM ${ATR2_TABLE} WHERE region IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT organizational_unit AS val FROM ${ATR2_TABLE} WHERE organizational_unit IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT department AS val FROM ${ATR2_TABLE} WHERE department IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT status AS val FROM ${ATR2_TABLE} WHERE status IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT status_detailed AS val FROM ${ATR2_TABLE} WHERE status_detailed IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT risk_rating AS val FROM ${ATR4_TABLE} WHERE risk_rating IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT ledger AS val FROM ${ATR2_TABLE} WHERE ledger IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT company AS val FROM ${ATR2_TABLE} WHERE company IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT preparer AS val FROM ${ATR2_TABLE} WHERE preparer IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT reviewer_1 AS val FROM ${ATR2_TABLE} WHERE reviewer_1 IS NOT NULL UNION SELECT DISTINCT reviewer_2 AS val FROM ${ATR2_TABLE} WHERE reviewer_2 IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT account_type AS val FROM ${ATR4_TABLE} WHERE account_type IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT type AS val FROM ${ATR4_TABLE} WHERE type IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT impact AS val FROM ${ATR4_TABLE} WHERE impact IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT reconciling_item_type AS val FROM ${ATR4_TABLE} WHERE reconciling_item_type IS NOT NULL ORDER BY val`),
            this.queryDirect<{ val: string }>(`SELECT DISTINCT preparer_frequency AS val FROM ${ATR2_TABLE} WHERE preparer_frequency IS NOT NULL ORDER BY val`),
          ]);

          return {
            periods: periods.rows.map((r) => r.val),
            sources: sources.rows.map((r) => r.val),
            regions: regions.rows.map((r) => r.val),
            orgUnits: orgUnits.rows.map((r) => r.val),
            departments: departments.rows.map((r) => r.val),
            statuses: statuses.rows.map((r) => r.val),
            statusesDetailed: statusesDetailed.rows.map((r) => r.val),
            riskRatings: riskRatings.rows.map((r) => r.val),
            ledgers: ledgers.rows.map((r) => r.val),
            companies: companies.rows.map((r) => r.val),
            preparers: preparers.rows.map((r) => r.val),
            reviewers: reviewers.rows.map((r) => r.val),
            accountTypes: accountTypes.rows.map((r) => r.val),
            itemTypes: itemTypes.rows.map((r) => r.val),
            impacts: impacts.rows.map((r) => r.val),
            reconcilingItemTypes: reconcilingItemTypes.rows.map((r) => r.val),
            frequencies: frequencies.rows.map((r) => r.val),
          };
        },
        CACHE_TTL.FILTER_OPTIONS
      );
    }
    // =============================================================================
    // TAB 1: CURRENT STATUS (ATR2)
    // =============================================================================

    /** Get KPIs for current month status (Tab 1) */
    async getATR2KPIs(filters: ATRFilters): Promise<ATR2KPISummary> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COUNT(*) FILTER (WHERE status = 'Closed' OR status_detailed ILIKE '%Closed%')::int AS closed_count,
          COUNT(*) FILTER (WHERE status != 'Closed' AND (status_detailed IS NULL OR status_detailed NOT ILIKE '%Closed%'))::int AS open_count,
          COUNT(*)::int AS total_count,
          COALESCE(SUM(ABS(source_system_balance_functional)) FILTER (WHERE status = 'Closed' OR status_detailed ILIKE '%Closed%'), 0) AS closed_balance_abs,
          COALESCE(SUM(ABS(source_system_balance_functional)) FILTER (WHERE status != 'Closed' AND (status_detailed IS NULL OR status_detailed NOT ILIKE '%Closed%')), 0) AS open_balance_abs,
          COALESCE(SUM(ABS(source_system_balance_functional)), 0) AS total_balance_abs,
          MAX(load_time) AS last_load_time
        FROM ${ATR2_TABLE}
        ${clause}
      `;

      const rows = await this.queryCached<any>(sql, params);
      const row = rows[0] || {};

      const total = Number(row.total_count) || 0;
      const closed = Number(row.closed_count) || 0;

      return {
        closed_count: closed,
        open_count: Number(row.open_count) || 0,
        total_count: total,
        closed_balance_abs: Number(row.closed_balance_abs) || 0,
        open_balance_abs: Number(row.open_balance_abs) || 0,
        total_balance_abs: Number(row.total_balance_abs) || 0,
        pct_closed: total > 0 ? Math.round((closed / total) * 10000) / 100 : 0,
        last_load_time: row.last_load_time || new Date().toISOString(),
      };
    }
    /** Get status breakdown by organizational unit */
    async getStatusByOrgUnit(filters: ATRFilters): Promise<StatusByDimensionRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(organizational_unit, 'Unknown') AS dimension,
          COALESCE(status_detailed, status, 'Unknown') AS status_detailed,
          COUNT(*)::int AS count
        FROM ${ATR2_TABLE}
        ${clause}
        GROUP BY COALESCE(organizational_unit, 'Unknown'), COALESCE(status_detailed, status, 'Unknown')
        ORDER BY COALESCE(organizational_unit, 'Unknown'), COALESCE(status_detailed, status, 'Unknown')
      `;

      return this.queryCached<StatusByDimensionRow>(sql, params);
    }
    /** Get status breakdown by region */
    async getStatusByRegion(filters: ATRFilters): Promise<StatusByDimensionRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(region, 'Unknown') AS dimension,
          COALESCE(status_detailed, status, 'Unknown') AS status_detailed,
          COUNT(*)::int AS count
        FROM ${ATR2_TABLE}
        ${clause}
        GROUP BY COALESCE(region, 'Unknown'), COALESCE(status_detailed, status, 'Unknown')
        ORDER BY COALESCE(region, 'Unknown'), COALESCE(status_detailed, status, 'Unknown')
      `;

      return this.queryCached<StatusByDimensionRow>(sql, params);
    }
    /** Get % reconciliations closed matrix (region × org unit) */
    async getPctReconciliationsClosed(filters: ATRFilters): Promise<PctClosedRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(region, 'Unknown') AS region,
          COALESCE(organizational_unit, 'Unknown') AS organizational_unit,
          COUNT(*)::int AS total_count,
          COUNT(*) FILTER (WHERE status = 'Closed' OR status_detailed ILIKE '%Closed%')::int AS closed_count,
          ROUND(
            COUNT(*) FILTER (WHERE status = 'Closed' OR status_detailed ILIKE '%Closed%')::numeric * 100.0 / 
            NULLIF(COUNT(*), 0),
            2
          ) AS pct_closed
        FROM ${ATR2_TABLE}
        ${clause}
        GROUP BY region, organizational_unit
        ORDER BY region, organizational_unit
      `;

      return this.queryCached<PctClosedRow>(sql, params);
    }
    /** Get reconciling items value matrix (region × org unit) */
    async getReconcilingItemsValue(filters: ATRFilters): Promise<ReconcilingValueRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(region, 'Unknown') AS region,
          COALESCE(organizational_unit, 'Unknown') AS organizational_unit,
          COALESCE(SUM(ABS(source_system_balance_functional)), 0) AS abs_value
        FROM ${ATR2_TABLE}
        ${clause}
        GROUP BY region, organizational_unit
        ORDER BY region, organizational_unit
      `;

      return this.queryCached<ReconcilingValueRow>(sql, params);
    }
    /** Get open reconciliations queue (top N by preparer) */
    async getOpenQueue(filters: ATRFilters, limit = 15): Promise<OpenQueueRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');
      const limitIdx = params.length + 1;

      const sql = `
        SELECT
          COALESCE(preparer, 'Unknown') AS preparer,
          COALESCE(status_detailed, status, 'Unknown') AS status_detailed,
          COUNT(*)::int AS count
        FROM ${ATR2_TABLE}
        ${clause}
        ${this.andWhere(clause)} (status != 'Closed' AND (status_detailed IS NULL OR status_detailed NOT ILIKE '%Closed%'))
        GROUP BY COALESCE(preparer, 'Unknown'), COALESCE(status_detailed, status, 'Unknown')
        ORDER BY count DESC
        LIMIT $${limitIdx}
      `;

      return this.queryCached<OpenQueueRow>(sql, [...params, limit]);
    }
    /** Get rejection breakdown (donut chart buckets) */
    async getRejectionBreakdown(filters: ATRFilters): Promise<RejectionBucketRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      // Use a CTE to simplify the ORDER BY clause
      const sql = `
        WITH rejection_buckets AS (
          SELECT
            CASE
              WHEN rejections_count = 1 THEN 'Once'
              WHEN rejections_count = 2 THEN 'Twice'
              WHEN rejections_count = 3 THEN '3 Times'
              WHEN rejections_count >= 5 THEN '5+ Times'
              ELSE 'Unknown'
            END AS bucket,
            COUNT(*)::int AS count
          FROM ${ATR2_TABLE}
          ${clause}
          ${this.andWhere(clause)} rejections_count > 0
          GROUP BY
            CASE
              WHEN rejections_count = 1 THEN 'Once'
              WHEN rejections_count = 2 THEN 'Twice'
              WHEN rejections_count = 3 THEN '3 Times'
              WHEN rejections_count >= 5 THEN '5+ Times'
              ELSE 'Unknown'
            END
        )
        SELECT bucket, count
        FROM rejection_buckets
        ORDER BY
          CASE bucket
            WHEN 'Once' THEN 1
            WHEN 'Twice' THEN 2
            WHEN '3 Times' THEN 3
            WHEN '5+ Times' THEN 4
            ELSE 5
          END
      `;

      return this.queryCached<RejectionBucketRow>(sql, params);
    }
    // =============================================================================
    // TAB 2: AGING & ITEMS (ATR4)
    // =============================================================================

    /** Get KPIs for current reconciling items (Tab 2) */
    async getATR4KPIs(filters: ATRFilters): Promise<ATR4KPISummary> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr4');

      const sqlByStatus = `
        SELECT
          COALESCE(status_detailed, status, 'Unknown') AS status,
          COUNT(*)::int AS count,
          COALESCE(SUM(amount_functional), 0) AS net_amount,
          COALESCE(SUM(ABS(amount_functional)), 0) AS abs_amount
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY COALESCE(status_detailed, status, 'Unknown')
        ORDER BY COALESCE(status_detailed, status, 'Unknown')
      `;

      const sqlTotal = `
        SELECT
          COUNT(*)::int AS total_items,
          COUNT(*) FILTER (WHERE COALESCE(status_detailed, status, 'Unknown') NOT ILIKE '%Closed%')::int AS open_items,
          COALESCE(SUM(ABS(amount_functional)), 0) AS total_amount,
          ROUND(AVG(COALESCE(age, 0)), 1) AS avg_days_open
        FROM ${ATR4_TABLE}
        ${clause}
      `;

      const [statusRows, totalRows] = await Promise.all([
        this.queryCached<any>(sqlByStatus, params),
        this.queryCached<any>(sqlTotal, params),
      ]);

      const itemsByStatus: StatusCount[] = statusRows.map((r) => ({
        status: r.status,
        count: Number(r.count),
      }));

      const valueByStatus: StatusValue[] = statusRows.map((r) => ({
        status: r.status,
        net_amount: Number(r.net_amount),
        abs_amount: Number(r.abs_amount),
      }));

      const total = totalRows[0] || { total_items: 0, open_items: 0, total_amount: 0, avg_days_open: null };

      return {
        items_by_status: itemsByStatus,
        value_by_status: valueByStatus,
        total_items: Number(total.total_items),
        open_items: Number(total.open_items),
        total_amount: Number(total.total_amount),
        avg_days_open: total.avg_days_open !== null ? Number(total.avg_days_open) : null,
      };
    }
    /** Get aging count matrix (region × value threshold × aging bucket) */
    async getAgingByRegion(filters: ATRFilters): Promise<AgingCountRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr4');

      // Determine which "region" column to use based on source
      const regionExpr = filters.source === 'CATM' 
        ? `COALESCE(organizational_unit, 'N/A for CATM')` 
        : `COALESCE(region, 'Unknown')`;

      const sql = `
        SELECT
          ${regionExpr} AS region,
          CASE
            WHEN ABS(COALESCE(amount_functional, 0)) < 10000 THEN '$<10K'
            WHEN ABS(COALESCE(amount_functional, 0)) >= 100000 THEN '$>100K'
            ELSE '$10K-100K'
          END AS value_threshold,
          CASE
            WHEN COALESCE(age, 0) = 0 THEN 'Current'
            WHEN COALESCE(age, 0) <= 30 THEN '1-30 Days'
            WHEN COALESCE(age, 0) <= 60 THEN '31-60 Days'
            WHEN COALESCE(age, 0) <= 90 THEN '61-90 Days'
            WHEN COALESCE(age, 0) <= 180 THEN '91-180 Days'
            ELSE '180+ Days'
          END AS aging_bucket,
          COUNT(*)::int AS count
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY
          ${regionExpr},
          CASE
            WHEN ABS(COALESCE(amount_functional, 0)) < 10000 THEN '$<10K'
            WHEN ABS(COALESCE(amount_functional, 0)) >= 100000 THEN '$>100K'
            ELSE '$10K-100K'
          END,
          CASE
            WHEN COALESCE(age, 0) = 0 THEN 'Current'
            WHEN COALESCE(age, 0) <= 30 THEN '1-30 Days'
            WHEN COALESCE(age, 0) <= 60 THEN '31-60 Days'
            WHEN COALESCE(age, 0) <= 90 THEN '61-90 Days'
            WHEN COALESCE(age, 0) <= 180 THEN '91-180 Days'
            ELSE '180+ Days'
          END
        ORDER BY region, value_threshold, aging_bucket
      `;

      return this.queryCached<AgingCountRow>(sql, params);
    }
    /** Get aging amount matrix (region × aging bucket → net/abs amounts) */
    async getAgingAmountByRegion(filters: ATRFilters): Promise<AgingAmountRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr4');

      const regionExpr = filters.source === 'CATM'
        ? `COALESCE(organizational_unit, 'N/A for CATM')`
        : `COALESCE(region, 'Unknown')`;

      const sql = `
        SELECT
          ${regionExpr} AS region,
          CASE
            WHEN COALESCE(age, 0) = 0 THEN 'Current'
            WHEN COALESCE(age, 0) <= 30 THEN '1-30 Days'
            WHEN COALESCE(age, 0) <= 60 THEN '31-60 Days'
            WHEN COALESCE(age, 0) <= 90 THEN '61-90 Days'
            WHEN COALESCE(age, 0) <= 180 THEN '91-180 Days'
            ELSE '180+ Days'
          END AS aging_bucket,
          COALESCE(SUM(amount_functional), 0) AS net_amount,
          COALESCE(SUM(ABS(amount_functional)), 0) AS abs_amount
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY
          ${regionExpr},
          CASE
            WHEN COALESCE(age, 0) = 0 THEN 'Current'
            WHEN COALESCE(age, 0) <= 30 THEN '1-30 Days'
            WHEN COALESCE(age, 0) <= 60 THEN '31-60 Days'
            WHEN COALESCE(age, 0) <= 90 THEN '61-90 Days'
            WHEN COALESCE(age, 0) <= 180 THEN '91-180 Days'
            ELSE '180+ Days'
          END
        ORDER BY region, aging_bucket
      `;

      return this.queryCached<AgingAmountRow>(sql, params);
    }
    // =============================================================================
    // TAB 3: HISTORICAL OVERVIEW (ATR2)
    // =============================================================================

    /** Get historical KPIs with % change vs prior period */
    async getHistoricalKPIs(filters: ATRFilters): Promise<HistoricalKPISummary> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      // Get current period stats
      const sqlCurrent = `
        SELECT
          COUNT(*)::int AS count_recons,
          COUNT(*) FILTER (WHERE days_overdue > 0)::int AS count_late,
          ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 1) AS avg_days_late
        FROM ${ATR2_TABLE}
        ${clause}
      `;

      // For prior period comparison, we need to find the prior period
      // This is simplified — assumes single period filter
      let currentPeriod: number | null = null;
      if (filters.period) {
        const periodVals = this.splitMulti(filters.period);
        const firstPeriod = periodVals[0];
        if (firstPeriod) {
          currentPeriod = parseInt(firstPeriod, 10);
        }
      }
      let priorPeriod: number | null = null;

      if (currentPeriod) {
        // Calculate prior month (handle year boundary)
        const year = Math.floor(currentPeriod / 100);
        const month = currentPeriod % 100;
        if (month === 1) {
          priorPeriod = (year - 1) * 100 + 12;
        } else {
          priorPeriod = year * 100 + (month - 1);
        }
      }

      const currentRows = await this.queryCached<any>(sqlCurrent, params);
      const current = currentRows[0] || { count_recons: 0, count_late: 0, avg_days_late: null };

      let result: HistoricalKPISummary = {
        count_recons: Number(current.count_recons) || 0,
        count_recons_pct_change: 0,
        count_late_recons: Number(current.count_late) || 0,
        count_late_recons_pct_change: 0,
        avg_days_late: current.avg_days_late !== null ? Number(current.avg_days_late) : null,
        avg_days_late_pct_change: null,
      };

      // Get prior period stats if we have a prior period
      if (priorPeriod) {
        const priorFilters: ATRFilters = { ...filters, period: String(priorPeriod) };
        const { clause: priorClause, params: priorParams } = this.buildATRWhereClause(priorFilters, 'atr2');

        const sqlPrior = `
          SELECT
            COUNT(*)::int AS count_recons,
            COUNT(*) FILTER (WHERE days_overdue > 0)::int AS count_late,
            ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 1) AS avg_days_late
          FROM ${ATR2_TABLE}
          ${priorClause}
        `;

        const priorRows = await this.queryCached<any>(sqlPrior, priorParams);
        const prior = priorRows[0] || { count_recons: 0, count_late: 0, avg_days_late: null };

        // Calculate % change
        const priorRecons = Number(prior.count_recons) || 0;
        const priorLate = Number(prior.count_late) || 0;
        const priorAvg = prior.avg_days_late !== null ? Number(prior.avg_days_late) : null;

        if (priorRecons > 0) {
          result.count_recons_pct_change = Math.round(((result.count_recons - priorRecons) / priorRecons) * 100);
        }
        if (priorLate > 0) {
          result.count_late_recons_pct_change = Math.round(((result.count_late_recons - priorLate) / priorLate) * 100);
        }
        if (priorAvg !== null && priorAvg > 0 && result.avg_days_late !== null) {
          result.avg_days_late_pct_change = Math.round(((result.avg_days_late - priorAvg) / priorAvg) * 100);
        }
      }

      return result;
    }
    /** Get total reconciliations by region over time */
    async getTotalReconsByRegion(filters: ATRFilters): Promise<TrendDataRow[]> {
      // For trends, we need multiple periods — remove single-period filter if present
      const trendFilters = { ...filters };
      delete trendFilters.period;

      const { clause, params } = this.buildATRWhereClause(trendFilters, 'atr2');

      const sql = `
        SELECT
          period_year_month,
          COALESCE(organizational_unit, 'Unknown') AS dimension,
          COUNT(*)::int AS count
        FROM ${ATR2_TABLE}
        ${clause}
        GROUP BY period_year_month, organizational_unit
        ORDER BY period_year_month, organizational_unit
      `;

      return this.queryCached<TrendDataRow>(sql, params);
    }
    /** Get late reconciliations by region over time */
    async getLateReconsByRegion(filters: ATRFilters): Promise<TrendDataRow[]> {
      const trendFilters = { ...filters };
      delete trendFilters.period;

      const { clause, params } = this.buildATRWhereClause(trendFilters, 'atr2');

      const sql = `
        SELECT
          period_year_month,
          COALESCE(organizational_unit, 'Unknown') AS dimension,
          COUNT(*)::int AS count
        FROM ${ATR2_TABLE}
        ${clause}
        ${this.andWhere(clause)} days_overdue > 0
        GROUP BY period_year_month, organizational_unit
        ORDER BY period_year_month, organizational_unit
      `;

      return this.queryCached<TrendDataRow>(sql, params);
    }
    /** Get aging trends table (aging bucket × period) */
    async getAgingTrends(filters: ATRFilters): Promise<AgingTrendRow[]> {
      const trendFilters = { ...filters };
      delete trendFilters.period;

      const { clause, params } = this.buildATRWhereClause(trendFilters, 'atr4');

      const sql = `
        SELECT
          CASE
            WHEN COALESCE(age, 0) <= 30 THEN '0-30 Days'
            WHEN COALESCE(age, 0) <= 60 THEN '31-60 Days'
            WHEN COALESCE(age, 0) <= 90 THEN '61-90 Days'
            ELSE '91+ Days'
          END AS aging_bucket,
          period_year_month,
          COUNT(*)::int AS count
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY
          CASE
            WHEN COALESCE(age, 0) <= 30 THEN '0-30 Days'
            WHEN COALESCE(age, 0) <= 60 THEN '31-60 Days'
            WHEN COALESCE(age, 0) <= 90 THEN '61-90 Days'
            ELSE '91+ Days'
          END,
          period_year_month
        ORDER BY aging_bucket, period_year_month
      `;

      return this.queryCached<AgingTrendRow>(sql, params);
    }
    /** Get late reconciliations by days-late bucket over time */
    async getLateByDaysLate(filters: ATRFilters): Promise<DaysLateBucketRow[]> {
      const trendFilters = { ...filters };
      delete trendFilters.period;

      const { clause, params } = this.buildATRWhereClause(trendFilters, 'atr2');

      const sql = `
        SELECT
          period_year_month,
          CASE
            WHEN days_overdue = 1 THEN '1'
            WHEN days_overdue = 2 THEN '2'
            WHEN days_overdue = 3 THEN '3'
            WHEN days_overdue = 4 THEN '4'
            WHEN days_overdue BETWEEN 5 AND 30 THEN '5-30'
            WHEN days_overdue > 30 THEN '30+'
            ELSE 'Unknown'
          END AS days_late_bucket,
          COUNT(*)::int AS count
        FROM ${ATR2_TABLE}
        ${clause}
        ${this.andWhere(clause)} days_overdue > 0
        GROUP BY
          period_year_month,
          CASE
            WHEN days_overdue = 1 THEN '1'
            WHEN days_overdue = 2 THEN '2'
            WHEN days_overdue = 3 THEN '3'
            WHEN days_overdue = 4 THEN '4'
            WHEN days_overdue BETWEEN 5 AND 30 THEN '5-30'
            WHEN days_overdue > 30 THEN '30+'
            ELSE 'Unknown'
          END
        ORDER BY period_year_month, days_late_bucket
      `;

      return this.queryCached<DaysLateBucketRow>(sql, params);
    }
    // =============================================================================
    // TAB 4: REC ITEMS & REJECTIONS (ATR4 + ATR2)
    // =============================================================================

    /** Get rec items KPIs with % change */
    async getRecItemsKPIs(filters: ATRFilters): Promise<RecItemsKPISummary> {
      const { clause: clause4, params: params4 } = this.buildATRWhereClause(filters, 'atr4');
      const { clause: clause2, params: params2 } = this.buildATRWhereClause(filters, 'atr2');

      const sqlItems = `
        SELECT
          COUNT(*)::int AS count_rec_items,
          COALESCE(SUM(ABS(amount_functional)), 0) AS abs_value_rec_items
        FROM ${ATR4_TABLE}
        ${clause4}
      `;

      const sqlRejected = `
        SELECT COUNT(*)::int AS count_rejected
        FROM ${ATR2_TABLE}
        ${clause2}
        ${this.andWhere(clause2)} rejections_count > 0
      `;

      const [itemRows, rejectedRows] = await Promise.all([
        this.queryCached<any>(sqlItems, params4),
        this.queryCached<any>(sqlRejected, params2),
      ]);

      const items = itemRows[0] || { count_rec_items: 0, abs_value_rec_items: 0 };
      const rejected = rejectedRows[0] || { count_rejected: 0 };

      // For % change, we'd need prior period data — simplified version returns 0
      return {
        count_rec_items: Number(items.count_rec_items) || 0,
        count_rec_items_pct_change: 0,
        abs_value_rec_items: Number(items.abs_value_rec_items) || 0,
        abs_value_rec_items_pct_change: 0,
        count_rejected_recons: Number(rejected.count_rejected) || 0,
        count_rejected_recons_pct_change: 0,
      };
    }
    /** Get reconciling items by region over time */
    async getRecItemsByRegion(filters: ATRFilters): Promise<TrendDataRow[]> {
      const trendFilters = { ...filters };
      delete trendFilters.period;

      const { clause, params } = this.buildATRWhereClause(trendFilters, 'atr4');

      const regionExpr = filters.source === 'CATM'
        ? `COALESCE(organizational_unit, 'N/A for CATM')`
        : `COALESCE(region, 'Unknown')`;

      const sql = `
        SELECT
          period_year_month,
          ${regionExpr} AS dimension,
          COUNT(*)::int AS count
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY period_year_month, ${regionExpr}
        ORDER BY period_year_month, dimension
      `;

      return this.queryCached<TrendDataRow>(sql, params);
    }
    /** Get rejections trend over time */
    async getRejectionsTrend(filters: ATRFilters): Promise<TrendDataRow[]> {
      const trendFilters = { ...filters };
      delete trendFilters.period;

      const { clause, params } = this.buildATRWhereClause(trendFilters, 'atr2');

      const sql = `
        SELECT
          period_year_month,
          'Rejected' AS dimension,
          COUNT(*)::int AS count
        FROM ${ATR2_TABLE}
        ${clause}
        ${this.andWhere(clause)} rejections_count > 0
        GROUP BY period_year_month
        ORDER BY period_year_month
      `;

      return this.queryCached<TrendDataRow>(sql, params);
    }
    /** Get late prepared by days over time */
    async getLatePreparedByDays(filters: ATRFilters): Promise<DaysLateBucketRow[]> {
      // This uses preparer deadline - for now, same as getLateByDaysLate
      // In a full implementation, would filter on preparer_end_date vs actual
      return this.getLateByDaysLate(filters);
    }
    /** Get late reviewed by days over time */
    async getLateReviewedByDays(filters: ATRFilters): Promise<DaysLateBucketRow[]> {
      // Similar to above — would filter on reviewer deadlines
      return this.getLateByDaysLate(filters);
    }
    // =============================================================================
    // BALANCE BY DIMENSION (ATR2)
    // =============================================================================

    /** Get account balance breakdown by organizational unit */
    async getBalanceByOrgUnit(filters: ATRFilters): Promise<BalanceRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(organizational_unit, 'Unknown') AS organizational_unit,
          COALESCE(SUM(ABS(source_system_balance_functional)) FILTER (WHERE status = 'Closed' OR status_detailed ILIKE '%Closed%'), 0) AS closed_balance_abs,
          COALESCE(SUM(ABS(source_system_balance_functional)) FILTER (WHERE status != 'Closed' AND (status_detailed IS NULL OR status_detailed NOT ILIKE '%Closed%')), 0) AS open_balance_abs
        FROM ${ATR2_TABLE}
        ${clause}
        GROUP BY COALESCE(organizational_unit, 'Unknown')
        ORDER BY COALESCE(organizational_unit, 'Unknown')
      `;

      return this.queryCached<BalanceRow>(sql, params);
    }
    /** Get account balance breakdown by region */
    async getBalanceByRegion(filters: ATRFilters): Promise<BalanceRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(region, 'Unknown') AS region,
          COALESCE(SUM(ABS(source_system_balance_functional)) FILTER (WHERE status = 'Closed' OR status_detailed ILIKE '%Closed%'), 0) AS closed_balance_abs,
          COALESCE(SUM(ABS(source_system_balance_functional)) FILTER (WHERE status != 'Closed' AND (status_detailed IS NULL OR status_detailed NOT ILIKE '%Closed%')), 0) AS open_balance_abs
        FROM ${ATR2_TABLE}
        ${clause}
        GROUP BY COALESCE(region, 'Unknown')
        ORDER BY COALESCE(region, 'Unknown')
      `;

      return this.queryCached<BalanceRow>(sql, params);
    }
    // =============================================================================
    // REJECTIONS BY DIMENSION (ATR2)
    // =============================================================================

    /** Get rejection count breakdown by organizational unit */
    async getRejectionsByOrgUnit(filters: ATRFilters): Promise<RejectionRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(organizational_unit, 'Unknown') AS organizational_unit,
          COALESCE(SUM(rejections_count), 0)::int AS rejection_count
        FROM ${ATR2_TABLE}
        ${clause}
        ${this.andWhere(clause)} rejections_count > 0
        GROUP BY COALESCE(organizational_unit, 'Unknown')
        ORDER BY rejection_count DESC
      `;

      return this.queryCached<RejectionRow>(sql, params);
    }
    /** Get rejection count breakdown by region */
    async getRejectionsByRegion(filters: ATRFilters): Promise<RejectionRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr2');

      const sql = `
        SELECT
          COALESCE(region, 'Unknown') AS region,
          COALESCE(SUM(rejections_count), 0)::int AS rejection_count
        FROM ${ATR2_TABLE}
        ${clause}
        ${this.andWhere(clause)} rejections_count > 0
        GROUP BY COALESCE(region, 'Unknown')
        ORDER BY rejection_count DESC
      `;

      return this.queryCached<RejectionRow>(sql, params);
    }
    // =============================================================================
    // ITEMS BY DIMENSION (ATR4)
    // =============================================================================

    /** Get item count breakdown by region */
    async getItemsByRegion(filters: ATRFilters): Promise<ItemsByDimensionRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr4');

      const regionExpr = filters.source === 'CATM'
        ? `COALESCE(organizational_unit, 'N/A for CATM')`
        : `COALESCE(region, 'Unknown')`;

      const sql = `
        SELECT
          ${regionExpr} AS dimension_value,
          COUNT(*)::int AS item_count,
          COALESCE(SUM(ABS(amount_functional)), 0) AS total_amount
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY ${regionExpr}
        ORDER BY item_count DESC
      `;

      return this.queryCached<ItemsByDimensionRow>(sql, params);
    }
    /** Get item count breakdown by organizational unit */
    async getItemsByOrgUnit(filters: ATRFilters): Promise<ItemsByDimensionRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr4');

      const sql = `
        SELECT
          COALESCE(organizational_unit, 'Unknown') AS dimension_value,
          COUNT(*)::int AS item_count,
          COALESCE(SUM(ABS(amount_functional)), 0) AS total_amount
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY COALESCE(organizational_unit, 'Unknown')
        ORDER BY item_count DESC
      `;

      return this.queryCached<ItemsByDimensionRow>(sql, params);
    }
    /** Get item amount breakdown by organizational unit */
    async getItemsByAmount(filters: ATRFilters): Promise<ItemsByDimensionRow[]> {
      const { clause, params } = this.buildATRWhereClause(filters, 'atr4');

      const sql = `
        SELECT
          COALESCE(organizational_unit, 'Unknown') AS dimension_value,
          COUNT(*)::int AS item_count,
          COALESCE(SUM(ABS(amount_functional)), 0) AS total_amount
        FROM ${ATR4_TABLE}
        ${clause}
        GROUP BY COALESCE(organizational_unit, 'Unknown')
        ORDER BY total_amount DESC
      `;

      return this.queryCached<ItemsByDimensionRow>(sql, params);
    }
    // =============================================================================
    // DRILLDOWN QUERIES
    // =============================================================================

    /** Get ATR2 drilldown data with keyset pagination */
    async getDrilldownATR2(
      filters: ATRFilters,
      cursor?: number,
      limit = 1000
    ): Promise<DrilldownResult<ATR2DrilldownRow>> {
      const { clause, params: baseParams } = this.buildATRWhereClause(filters, 'atr2');

      // Clone params for data query
      const dataParams = [...baseParams];
      let idx = dataParams.length + 1;

      let cursorClause = '';
      if (cursor) {
        cursorClause = `${this.andWhere(clause)} id > $${idx}`;
        dataParams.push(cursor);
        idx++;
      }

      dataParams.push(limit + 1); // Fetch one extra to check hasMore

      // Get total count (without cursor or limit)
      const countSql = `SELECT COUNT(*)::int AS total FROM ${ATR2_TABLE} ${clause}`;
      const { rows: countRows } = await this.queryDirect<{ total: number }>(countSql, baseParams);
      const total = countRows[0]?.total || 0;

      const sql = `
        SELECT
          id,
          EXTRACT(YEAR FROM TO_DATE(period_year_month::text, 'YYYYMM'))::int AS year,
          TO_CHAR(TO_DATE(period_year_month::text, 'YYYYMM'), 'FMMonth') AS month,
          status,
          status_detailed,
          account_id,
          region,
          department,
          CASE WHEN rejections_count > 0 THEN 'Rejected' ELSE 'Not Rejected' END AS rejection_status,
          ledger,
          name,
          preparer,
          reviewer_1,
          reviewer_2,
          days_overdue,
          rejections_count,
          source_system_balance_functional AS source_system_balance,
          source
        FROM ${ATR2_TABLE}
        ${clause}
        ${cursorClause}
        ORDER BY id ASC
        LIMIT $${idx}
      `;

      const { rows } = await this.queryDirect<ATR2DrilldownRow>(sql, dataParams);

      const hasMore = rows.length > limit;
      const resultRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = resultRows[resultRows.length - 1];
      const nextCursor = hasMore && lastRow ? lastRow.id : null;

      return {
        rows: resultRows,
        total,
        hasMore,
        nextCursor,
      };
    }
    /** Get ATR4 drilldown data with keyset pagination */
    async getDrilldownATR4(
      filters: ATRFilters,
      cursor?: number,
      limit = 1000
    ): Promise<DrilldownResult<ATR4DrilldownRow>> {
      const { clause, params: baseParams } = this.buildATRWhereClause(filters, 'atr4');

      // Clone params for data query
      const dataParams = [...baseParams];
      let idx = dataParams.length + 1;

      let cursorClause = '';
      if (cursor) {
        cursorClause = `${this.andWhere(clause)} d.id > $${idx}`;
        dataParams.push(cursor);
        idx++;
      }

      dataParams.push(limit + 1);

      // Get total count (without cursor or limit)
      const countSql = `SELECT COUNT(*)::int AS total FROM ${ATR4_TABLE} ${clause}`;
      const { rows: countRows } = await this.queryDirect<{ total: number }>(countSql, baseParams);
      const total = countRows[0]?.total || 0;
      const dollarBracketExpr = this.keyCalloutThresholdLabelExpr('d');

      const sql = `
        SELECT
          d.id,
          EXTRACT(YEAR FROM TO_DATE(d.period_year_month::text, 'YYYYMM'))::int AS year,
          TO_CHAR(TO_DATE(d.period_year_month::text, 'YYYYMM'), 'FMMonth') AS month,
          d.status_detailed,
          d.account_id,
          d.region AS atleos_region,
          d.organizational_unit AS catm_region,
          d.age,
          d.name,
          d.type,
          d.account_type,
          d.reconciling_item_type,
          d.impact,
          CASE WHEN d.rejections_count > 0 THEN 'Rejected' ELSE 'Not Rejected' END AS rec_rejection_status,
          ${this.keyCalloutAmountExpr('d')} AS amount,
          ${dollarBracketExpr} AS dollar_bracket,
          d.short_description,
          d.source
        FROM ${ATR4_TABLE} d
        ${clause}
        ${cursorClause}
        ORDER BY d.id ASC
        LIMIT $${idx}
      `;

      const { rows } = await this.queryDirect<ATR4DrilldownRow>(sql, dataParams);

      const hasMore = rows.length > limit;
      const resultRows = hasMore ? rows.slice(0, limit) : rows;
      const lastRow = resultRows[resultRows.length - 1];
      const nextCursor = hasMore && lastRow ? lastRow.id : null;

      return {
        rows: resultRows,
        total,
        hasMore,
        nextCursor,
      };
    }
    /** Resolve the two periods to compare. Returns [currentPeriod, comparisonPeriod]. */
    private async resolveComparisonPeriods(
      filters: ATRFilters,
      comparePeriod?: string,
      periodTable: 'atr2' | 'atr4' = 'atr2',
    ): Promise<[number, number]> {
      // Resolve available periods with the active filters (excluding any explicit period)
      // so "current period" always maps to an existing dataset period.
      const periodFilters: ATRFilters = { ...filters };
      delete periodFilters.period;
      const { clause, params } = this.buildATRWhereClause(periodFilters, periodTable);
      const tableName = periodTable === 'atr2' ? ATR2_TABLE : ATR4_TABLE;
      const periodScopeClause = periodTable === 'atr4'
        ? `${this.andWhere(clause)} ${KEY_CALLOUT_REC_ITEMS_FILTER}`
        : '';

      const periodsSql = `
        SELECT DISTINCT period_year_month
        FROM ${tableName}
        ${clause}
        ${periodScopeClause}
        ORDER BY period_year_month DESC
      `;
      const periodsRows = await this.queryCached<{ period_year_month: number }>(periodsSql, params);
      const allPeriods = periodsRows.map((r) => r.period_year_month);

      // Determine current period
      const requestedCurrent = filters.period
        ? parseInt(this.splitMulti(filters.period)[0] ?? '', 10)
        : NaN;
      const hasRequestedCurrent = Number.isFinite(requestedCurrent) && allPeriods.includes(requestedCurrent);

      const fallbackCurrent = allPeriods[0]
        ?? (Number.isFinite(requestedCurrent) ? requestedCurrent : DEC_2025_BENCHMARK.period);
      const currentPeriod = hasRequestedCurrent ? requestedCurrent : fallbackCurrent;

      // Determine comparison period
      let compPeriod: number;
      const requestedComp = comparePeriod ? parseInt(comparePeriod, 10) : NaN;
      if (Number.isFinite(requestedComp)) {
        compPeriod = requestedComp;
      } else {
        // Default to previous period in the data
        const idx = allPeriods.indexOf(currentPeriod);
        compPeriod = idx >= 0 && idx + 1 < allPeriods.length ? allPeriods[idx + 1]! : currentPeriod;
      }

      return [currentPeriod, compPeriod];
    }
    /** Get Key Callouts data: current period vs comparison period */
    async getKeyCalloutsData(filters: ATRFilters, comparePeriod?: string): Promise<KeyCalloutsData> {
      const [currentPeriod, compPeriod] = await this.resolveComparisonPeriods(filters, comparePeriod, 'atr2');

      // Build filter for a specific period
      const buildPeriodQuery = (period: number) => {
        const f = { ...filters, period: String(period) };
        return {
          atr2: this.buildATRWhereClause(f, 'atr2'),
          atr4: this.buildATRWhereClause(f, 'atr4'),
        };
      };

      const currentQ = buildPeriodQuery(currentPeriod);
      const compQ = buildPeriodQuery(compPeriod);

      const atr2Sql = (clause: string) => `
        SELECT
          COUNT(*)::int AS count_recons,
          COUNT(*) FILTER (WHERE days_overdue > 0)::int AS count_late_recons,
          COALESCE(ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 2), 0) AS avg_days_late
        FROM ${ATR2_TABLE} ${clause}
      `;

      const atr4Sql = (clause: string) => `
        SELECT
          COUNT(*) FILTER (WHERE ${KEY_CALLOUT_REC_ITEMS_FILTER})::int AS count_rec_items,
          COUNT(*) FILTER (WHERE ${KEY_CALLOUT_REC_ITEMS_FILTER} AND age > 60)::int AS items_aged_60_plus
        FROM ${ATR4_TABLE}
        ${clause}
      `;

      const [curATR2, curATR4, compATR2, compATR4] = await Promise.all([
        this.queryCached<any>(atr2Sql(currentQ.atr2.clause), currentQ.atr2.params),
        this.queryCached<any>(atr4Sql(currentQ.atr4.clause), currentQ.atr4.params),
        this.queryCached<any>(atr2Sql(compQ.atr2.clause), compQ.atr2.params),
        this.queryCached<any>(atr4Sql(compQ.atr4.clause), compQ.atr4.params),
      ]);

      const cur2 = curATR2[0] || {};
      const cur4 = curATR4[0] || {};
      const comp2 = compATR2[0] || {};
      const comp4 = compATR4[0] || {};

      const pct = (c: number, b: number): number | null => {
        if (b === 0) return c > 0 ? 100 : null;
        return Math.round(((c - b) / b) * 100);
      };

      return {
        current_period: currentPeriod,
        comparison_period: compPeriod,
        count_recons: Number(cur2.count_recons) || 0,
        count_late_recons: Number(cur2.count_late_recons) || 0,
        avg_days_late: Number(cur2.avg_days_late) || 0,
        count_rec_items: Number(cur4.count_rec_items) || 0,
        items_aged_60_plus: Number(cur4.items_aged_60_plus) || 0,
        count_recons_pct_change: pct(cur2.count_recons, comp2.count_recons),
        count_late_recons_pct_change: pct(cur2.count_late_recons, comp2.count_late_recons),
        avg_days_late_pct_change: pct(cur2.avg_days_late, comp2.avg_days_late),
        count_rec_items_pct_change: pct(cur4.count_rec_items, comp4.count_rec_items),
        items_aged_60_plus_pct_change: pct(cur4.items_aged_60_plus, comp4.items_aged_60_plus),
        // Decrease is good for all KPIs
        count_recons_is_improvement: (pct(cur2.count_recons, comp2.count_recons) ?? 0) <= 0,
        count_late_recons_is_improvement: (pct(cur2.count_late_recons, comp2.count_late_recons) ?? 0) <= 0,
        avg_days_late_is_improvement: (pct(cur2.avg_days_late, comp2.avg_days_late) ?? 0) <= 0,
        count_rec_items_is_improvement: (pct(cur4.count_rec_items, comp4.count_rec_items) ?? 0) <= 0,
        items_aged_60_plus_is_improvement: (pct(cur4.items_aged_60_plus, comp4.items_aged_60_plus) ?? 0) <= 0,
        benchmark_period: DEC_2025_BENCHMARK.period,
        benchmark_count_rec_items: DEC_2025_BENCHMARK.count_rec_items,
        benchmark_items_aged_60_plus: DEC_2025_BENCHMARK.items_aged_60_plus,
        baseline_periods: [202511, 202512],
      };
    }
    /** Get historical KPI data for Key Callouts table */
    async getKeyCalloutsHistorical(filters: ATRFilters): Promise<KeyCalloutsHistoricalRow[]> {
      const historicalFilters = { ...filters };
      delete historicalFilters.period;

      const { clause, params } = this.buildATRWhereClause(historicalFilters, 'atr2');
      const { clause: clause4, params: params4 } = this.buildATRWhereClause(historicalFilters, 'atr4');

      const sqlATR2 = `
        SELECT
          period_year_month,
          COUNT(*)::int AS count_recons,
          COUNT(*) FILTER (WHERE days_overdue > 0)::int AS count_late_recons,
          COALESCE(ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 1), 0) AS avg_days_late
        FROM ${ATR2_TABLE}
        ${clause}
        ${this.andWhere(clause)} period_year_month >= ${KEY_CALLOUT_HISTORY_START_PERIOD}
        GROUP BY period_year_month
        ORDER BY period_year_month
      `;

      const sqlATR4 = `
        SELECT
          period_year_month,
          COUNT(*) FILTER (WHERE ${KEY_CALLOUT_REC_ITEMS_FILTER})::int AS count_rec_items,
          COUNT(*) FILTER (WHERE ${KEY_CALLOUT_REC_ITEMS_FILTER} AND age > 60)::int AS items_aged_60_plus
        FROM ${ATR4_TABLE}
        ${clause4}
        ${this.andWhere(clause4)} period_year_month >= ${KEY_CALLOUT_HISTORY_START_PERIOD}
        GROUP BY period_year_month
        ORDER BY period_year_month
      `;

      const [atr2Rows, atr4Rows] = await Promise.all([
        this.queryCached<any>(sqlATR2, params),
        this.queryCached<any>(sqlATR4, params4),
      ]);

      const atr4Map = new Map<number, any>();
      for (const row of atr4Rows) atr4Map.set(row.period_year_month, row);

      return atr2Rows.map((r: any) => {
        const a4 = atr4Map.get(r.period_year_month) || { count_rec_items: 0, items_aged_60_plus: 0 };
        return {
          period_year_month: r.period_year_month,
          count_recons: Number(r.count_recons) || 0,
          count_late_recons: Number(r.count_late_recons) || 0,
          avg_days_late: r.avg_days_late !== null ? Number(r.avg_days_late) : null,
          count_rec_items: Number(a4.count_rec_items) || 0,
          items_aged_60_plus: Number(a4.items_aged_60_plus) || 0,
        };
      });
    }
    /** Get KPI Target Progress data */
    async getKPITargetProgress(filters: ATRFilters, comparePeriod?: string): Promise<KPITargetProgress[]> {
      const callouts = await this.getKeyCalloutsData(filters, comparePeriod);

      // Get Dec 2025 system-derived baselines for recons / late recons / avg days late
      const benchFilter: ATRFilters = { ...filters, period: String(DEC_2025_BENCHMARK.period) };
      const { clause, params } = this.buildATRWhereClause(benchFilter, 'atr2');
      const benchRows = await this.queryCached<any>(`
        SELECT
          COUNT(*)::int AS count_recons,
          COUNT(*) FILTER (WHERE days_overdue > 0)::int AS count_late_recons,
          COALESCE(ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 2), 0) AS avg_days_late
        FROM ${ATR2_TABLE} ${clause}
      `, params);
      const b = benchRows[0] || { count_recons: 6330, count_late_recons: 1157, avg_days_late: 5 };
      const baseRecons = Number(b.count_recons) || 6330;
      const baseLate = Number(b.count_late_recons) || 1157;
      const baseAvg = Number(b.avg_days_late) || 5;

      const safePct = (baseline: number, current: number, target: number): number => {
        const range = baseline - target;
        if (range === 0) return current <= target ? 100 : 0;
        return Math.round(((baseline - current) / range) * 100);
      };

      return [
        {
          metric_name: 'Count of Reconciliations',
          target: KPI_TARGETS.count_recons,
          baseline: baseRecons,
          current: callouts.count_recons,
          gap: callouts.count_recons - KPI_TARGETS.count_recons,
          closed: baseRecons - callouts.count_recons,
          progress_pct: safePct(baseRecons, callouts.count_recons, KPI_TARGETS.count_recons),
        },
        {
          metric_name: 'Count of Late Reconciliations',
          target: KPI_TARGETS.count_late_recons,
          baseline: baseLate,
          current: callouts.count_late_recons,
          gap: callouts.count_late_recons,
          closed: baseLate - callouts.count_late_recons,
          progress_pct: safePct(baseLate, callouts.count_late_recons, KPI_TARGETS.count_late_recons),
        },
        {
          metric_name: 'Average Days Late',
          target: KPI_TARGETS.avg_days_late,
          baseline: baseAvg,
          current: callouts.avg_days_late,
          gap: callouts.avg_days_late,
          closed: baseAvg - callouts.avg_days_late,
          progress_pct: safePct(baseAvg, callouts.avg_days_late, KPI_TARGETS.avg_days_late),
        },
        {
          metric_name: 'Count of Reconciling Items',
          target: KPI_TARGETS.count_rec_items,
          baseline: DEC_2025_BENCHMARK.count_rec_items,
          current: callouts.count_rec_items,
          gap: callouts.count_rec_items - KPI_TARGETS.count_rec_items,
          closed: DEC_2025_BENCHMARK.count_rec_items - callouts.count_rec_items,
          progress_pct: safePct(DEC_2025_BENCHMARK.count_rec_items, callouts.count_rec_items, KPI_TARGETS.count_rec_items),
        },
        {
          metric_name: 'Items Aged 60+ Days',
          target: KPI_TARGETS.items_aged_60_plus,
          baseline: DEC_2025_BENCHMARK.items_aged_60_plus,
          current: callouts.items_aged_60_plus,
          gap: callouts.items_aged_60_plus,
          closed: DEC_2025_BENCHMARK.items_aged_60_plus - callouts.items_aged_60_plus,
          progress_pct: safePct(DEC_2025_BENCHMARK.items_aged_60_plus, callouts.items_aged_60_plus, KPI_TARGETS.items_aged_60_plus),
        },
      ];
    }
    /** Get items by region and amount grouping for two-period comparison */
    async getItemsByRegionAmount(filters: ATRFilters, comparePeriod?: string): Promise<ItemsByRegionAmountRow[]> {
      const [currentPeriod, compPeriod] = await this.resolveComparisonPeriods(filters, comparePeriod, 'atr4');

      // Remove period from filters to build base clause, then add both periods manually
      const baseFilters = { ...filters };
      delete baseFilters.period;
      const { clause, params } = this.buildATRWhereClause(baseFilters, 'atr4');

      const regionExpr = `
        CASE
          WHEN source = 'CATM' THEN 'CATM'
          ELSE COALESCE(region, 'Unknown')
        END
      `;

      const valueThresholdExpr = this.keyCalloutThresholdLabelExpr('d');

      const nextIdx = params.length + 1;
      const sql = `
        SELECT
          ${regionExpr} AS region,
          ${valueThresholdExpr} AS value_threshold,
          d.period_year_month,
          COUNT(*)::int AS item_count,
          d.source
        FROM ${ATR4_TABLE} d
        ${clause}
        ${this.andWhere(clause)} d.period_year_month IN ($${nextIdx}, $${nextIdx + 1})
        AND ${KEY_CALLOUT_REC_ITEMS_FILTER}
        GROUP BY ${regionExpr}, ${valueThresholdExpr}, d.period_year_month, d.source
        ORDER BY region, value_threshold, d.period_year_month
      `;

      return this.queryCached<ItemsByRegionAmountRow>(sql, [...params, compPeriod, currentPeriod]);
    }
    /** Get aging summary by region with extended buckets (91-180, 180+) */
    async getAgingRegionSummary(filters: ATRFilters, comparePeriod?: string): Promise<AgingRegionSummaryRow[]> {
      const [currentPeriod, compPeriod] = await this.resolveComparisonPeriods(filters, comparePeriod, 'atr4');

      const baseFilters = { ...filters };
      delete baseFilters.period;
      const { clause, params } = this.buildATRWhereClause(baseFilters, 'atr4');

      const regionExpr = `
        CASE
          WHEN source = 'CATM' THEN 'CATM'
          ELSE COALESCE(region, 'Unknown')
        END
      `;

      const agingBucketExpr = `
        CASE
          WHEN age IS NULL OR age <= 30 THEN '0-30'
          WHEN age <= 60 THEN '31-60'
          WHEN age <= 90 THEN '61-90'
          WHEN age <= 180 THEN '91-180'
          ELSE '180+'
        END
      `;

      const nextIdx = params.length + 1;
      const periodFilter = `d.period_year_month IN ($${nextIdx}, $${nextIdx + 1})`;
      const allParams = [...params, compPeriod, currentPeriod];
      const agingBucketOrderExpr = `
        CASE ab.aging_bucket
          WHEN '0-30' THEN 1
          WHEN '31-60' THEN 2
          WHEN '61-90' THEN 3
          WHEN '91-180' THEN 4
          WHEN '180+' THEN 5
          ELSE 99
        END
      `;

      const sql = `
        WITH region_totals AS (
          SELECT
            ${regionExpr} AS region,
            d.period_year_month,
            COUNT(*)::int AS total_items,
            COUNT(*) FILTER (WHERE age > 60)::int AS items_60_plus
          FROM ${ATR4_TABLE} d
          ${clause}
          ${this.andWhere(clause)} ${periodFilter}
          AND ${KEY_CALLOUT_REC_ITEMS_FILTER}
          GROUP BY ${regionExpr}, d.period_year_month
        ),
        aging_breakdown AS (
          SELECT
            ${regionExpr} AS region,
            ${agingBucketExpr} AS aging_bucket,
            d.period_year_month,
            COUNT(*)::int AS item_count
          FROM ${ATR4_TABLE} d
          ${clause}
          ${this.andWhere(clause)} ${periodFilter}
          AND ${KEY_CALLOUT_REC_ITEMS_FILTER}
          GROUP BY ${regionExpr}, ${agingBucketExpr}, d.period_year_month
        )
        SELECT
          ab.region,
          ab.aging_bucket,
          ab.period_year_month,
          ab.item_count,
          CASE
            WHEN rt.total_items > 0
            THEN ROUND((rt.items_60_plus::numeric / rt.total_items) * 100, 2)
            ELSE 0
          END AS pct_aged_60_plus
        FROM aging_breakdown ab
        LEFT JOIN region_totals rt
          ON ab.region = rt.region AND ab.period_year_month = rt.period_year_month
        ORDER BY ab.region, ${agingBucketOrderExpr}, ab.period_year_month
      `;

      return this.queryCached<AgingRegionSummaryRow>(sql, allParams).then((rows) =>
        this.computeAgingMomChange(rows),
      );
    }

    /**
     * Compute MoM change for aging region summary rows.
     * MoM change = pct_aged_60_plus(current_period) - pct_aged_60_plus(previous_period) per region.
     * Positive = worsening (more 60+ items as % of total). Negative = improvement.
     */
    private computeAgingMomChange(rows: AgingRegionSummaryRow[]): AgingRegionSummaryRow[] {
      // Build a map of region → sorted periods → pct_aged_60_plus
      const regionPctMap = new Map<string, Map<number, number>>();
      for (const row of rows) {
        if (!regionPctMap.has(row.region)) {
          regionPctMap.set(row.region, new Map());
        }
        const periodMap = regionPctMap.get(row.region)!;
        if (!periodMap.has(row.period_year_month)) {
          periodMap.set(row.period_year_month, Number(row.pct_aged_60_plus) || 0);
        }
      }

      // For each region, get sorted periods
      const regionSortedPeriods = new Map<string, number[]>();
      for (const [region, periodMap] of regionPctMap) {
        regionSortedPeriods.set(region, [...periodMap.keys()].sort((a, b) => a - b));
      }

      return rows.map((row) => {
        const sortedPeriods = regionSortedPeriods.get(row.region) ?? [];
        const periodIdx = sortedPeriods.indexOf(row.period_year_month);
        let momChange: number | null = null;

        if (periodIdx > 0) {
          const prevPeriod = sortedPeriods[periodIdx - 1]!;
          const prevPct = regionPctMap.get(row.region)!.get(prevPeriod) ?? 0;
          const curPct = Number(row.pct_aged_60_plus) || 0;
          momChange = Math.round((curPct - prevPct) * 100) / 100;
        }

        return { ...row, mom_change: momChange };
      });
    }

    /** Snapshot payload version: includes all periods for compare dropdowns. */
    private async getItemsByRegionAmountForSnapshot(filters: ATRFilters): Promise<ItemsByRegionAmountRow[]> {
      const baseFilters = { ...filters };
      delete baseFilters.period;
      const { clause, params } = this.buildATRWhereClause(baseFilters, 'atr4');

      const regionExpr = `
        CASE
          WHEN source = 'CATM' THEN 'CATM'
          ELSE COALESCE(region, 'Unknown')
        END
      `;

      const valueThresholdExpr = this.keyCalloutThresholdLabelExpr('d');

      const sql = `
        SELECT
          ${regionExpr} AS region,
          ${valueThresholdExpr} AS value_threshold,
          d.period_year_month,
          COUNT(*)::int AS item_count,
          d.source
        FROM ${ATR4_TABLE} d
        ${clause}
        ${this.andWhere(clause)} d.period_year_month >= ${KEY_CALLOUT_HISTORY_START_PERIOD}
        AND ${KEY_CALLOUT_REC_ITEMS_FILTER}
        GROUP BY ${regionExpr}, ${valueThresholdExpr}, d.period_year_month, d.source
        ORDER BY region, value_threshold, d.period_year_month
      `;

      return this.queryCached<ItemsByRegionAmountRow>(sql, params);
    }

    /** Snapshot payload version: includes all periods for compare dropdowns. */
    private async getAgingRegionSummaryForSnapshot(filters: ATRFilters): Promise<AgingRegionSummaryRow[]> {
      const baseFilters = { ...filters };
      delete baseFilters.period;
      const { clause, params } = this.buildATRWhereClause(baseFilters, 'atr4');

      const regionExpr = `
        CASE
          WHEN source = 'CATM' THEN 'CATM'
          ELSE COALESCE(region, 'Unknown')
        END
      `;

      const agingBucketExpr = `
        CASE
          WHEN age IS NULL OR age <= 30 THEN '0-30'
          WHEN age <= 60 THEN '31-60'
          WHEN age <= 90 THEN '61-90'
          WHEN age <= 180 THEN '91-180'
          ELSE '180+'
        END
      `;
      const agingBucketOrderExpr = `
        CASE ab.aging_bucket
          WHEN '0-30' THEN 1
          WHEN '31-60' THEN 2
          WHEN '61-90' THEN 3
          WHEN '91-180' THEN 4
          WHEN '180+' THEN 5
          ELSE 99
        END
      `;

      const sql = `
        WITH region_totals AS (
          SELECT
            ${regionExpr} AS region,
            d.period_year_month,
            COUNT(*)::int AS total_items,
            COUNT(*) FILTER (WHERE age > 60)::int AS items_60_plus
          FROM ${ATR4_TABLE} d
          ${clause}
          ${this.andWhere(clause)} d.period_year_month >= ${KEY_CALLOUT_HISTORY_START_PERIOD}
          AND ${KEY_CALLOUT_REC_ITEMS_FILTER}
          GROUP BY ${regionExpr}, d.period_year_month
        ),
        aging_breakdown AS (
          SELECT
            ${regionExpr} AS region,
            ${agingBucketExpr} AS aging_bucket,
            d.period_year_month,
            COUNT(*)::int AS item_count
          FROM ${ATR4_TABLE} d
          ${clause}
          ${this.andWhere(clause)} d.period_year_month >= ${KEY_CALLOUT_HISTORY_START_PERIOD}
          AND ${KEY_CALLOUT_REC_ITEMS_FILTER}
          GROUP BY ${regionExpr}, ${agingBucketExpr}, d.period_year_month
        )
        SELECT
          ab.region,
          ab.aging_bucket,
          ab.period_year_month,
          ab.item_count,
          CASE
            WHEN rt.total_items > 0
            THEN ROUND((rt.items_60_plus::numeric / rt.total_items) * 100, 2)
            ELSE 0
          END AS pct_aged_60_plus
        FROM aging_breakdown ab
        LEFT JOIN region_totals rt
          ON ab.region = rt.region AND ab.period_year_month = rt.period_year_month
        ORDER BY ab.region, ${agingBucketOrderExpr}, ab.period_year_month
      `;

      return this.queryCached<AgingRegionSummaryRow>(sql, params).then((rows) =>
        this.computeAgingMomChange(rows),
      );
    }

    /**
     * Account Reconciliation Trend Analysis: combines the aging-bucket breakdown
     * (getAgingRegionSummaryForSnapshot) with the >$100K amount-threshold split
     * (getItemsByRegionAmountForSnapshot) into a single trended table - no region
     * dimension, just period x aging_bucket. `currentPeriod` is resolved the exact
     * same way as every other ATR4 visual (via resolveComparisonPeriods: first value
     * of the `period` filter if present and valid, else the true latest available
     * period) so the "current period" column always tracks the dashboard's period
     * filter instead of always jumping to whatever the newest loaded period is.
     *
     * Used by the live dashboard and at snapshot-creation time only, where "live" ATR4
     * data is exactly what's wanted. Do NOT use this to backfill agingAmountTrend on an
     * already-existing snapshot - see deriveAgingAmountTrendFromSnapshot for that, since
     * ATR4 is fully truncated and reloaded on every data load and no longer reflects the
     * item population that existed when an older snapshot was originally taken.
     *
     * Every pre-2026 quarter-end column (Dec-2024 through Dec-2025) always comes from
     * FIXED_TREND_ANALYSIS_BUCKETS, never from ATR4 - see LIVE_TREND_ANALYSIS_START_PERIOD
     * for why. Only 2026-onward periods are computed live, capped at the resolved current
     * period so switching the filter to an earlier period drops any later periods from
     * the table, matching how the reference report freezes the view as of a given month.
     */
    async getAgingAmountTrendAnalysis(filters: ATRFilters): Promise<AgingAmountTrendResponse> {
      const [currentPeriod] = await this.resolveComparisonPeriods(filters, undefined, 'atr4');

      const fixedRows: AgingAmountTrendRow[] = Object.entries(FIXED_TREND_ANALYSIS_BUCKETS).flatMap(
        ([period, buckets]) =>
          Object.entries(buckets).map(([aging_bucket, counts]) => ({
            period_year_month: Number(period),
            aging_bucket,
            total_count: counts.total_count,
            over_100k_count: counts.over_100k_count,
          })),
      );

      // Nothing to compute live if the resolved current period is itself before the
      // live cutoff (e.g. the period filter is pinned to an old month) - the fixed
      // rows already cover every pre-2026 period.
      if (currentPeriod < LIVE_TREND_ANALYSIS_START_PERIOD) {
        return { currentPeriod, rows: fixedRows };
      }

      const baseFilters = { ...filters };
      delete baseFilters.period;
      const { clause, params } = this.buildATRWhereClause(baseFilters, 'atr4');
      const currentPeriodParamIndex = params.length + 1;

      const agingBucketExpr = `
        CASE
          WHEN d.age IS NULL OR d.age <= 30 THEN '0-30'
          WHEN d.age <= 60 THEN '31-60'
          WHEN d.age <= 90 THEN '61-90'
          WHEN d.age <= 180 THEN '91-180'
          ELSE '180+'
        END
      `;
      const thresholdAbsExpr = this.keyCalloutThresholdAbsExpr('d');

      // NOTE: the aging_bucket sort order is applied in an outer SELECT (referencing
      // agg.aging_bucket) rather than inline in this CTE's own ORDER BY, because
      // Postgres cannot resolve a SELECT-list alias when it's nested inside another
      // expression (e.g. CASE aging_bucket WHEN ...) at the same query level - only
      // a bare `ORDER BY aging_bucket` reference would work there. Wrapping in a CTE
      // makes aging_bucket a real output column that the outer query can reference.
      const sql = `
        WITH agg AS (
          SELECT
            d.period_year_month,
            ${agingBucketExpr} AS aging_bucket,
            COUNT(*)::int AS total_count,
            COUNT(*) FILTER (WHERE ${thresholdAbsExpr} >= 100000)::int AS over_100k_count
          FROM ${ATR4_TABLE} d
          ${clause}
          ${this.andWhere(clause)} d.period_year_month >= ${LIVE_TREND_ANALYSIS_START_PERIOD}
          AND d.period_year_month <= $${currentPeriodParamIndex}
          AND ${KEY_CALLOUT_REC_ITEMS_FILTER}
          GROUP BY d.period_year_month, 2
        )
        SELECT * FROM agg
        ORDER BY period_year_month,
          CASE aging_bucket
            WHEN '0-30' THEN 1
            WHEN '31-60' THEN 2
            WHEN '61-90' THEN 3
            WHEN '91-180' THEN 4
            WHEN '180+' THEN 5
            ELSE 99
          END
      `;

      const liveRows = await this.queryCached<AgingAmountTrendRow>(sql, [...params, currentPeriod]);

      return { currentPeriod, rows: [...fixedRows, ...liveRows] };
    }

    /**
     * Derive Account Reconciliation Trend Analysis rows purely from a snapshot's own
     * already-stored agingRegionSummary + itemsByRegionAmount arrays - no ATR4 query at all.
     *
     * Used only to backfill agingAmountTrend on snapshots taken before that field existed
     * (see expandSnapshotComparisonPayloadIfNeeded). getAgingAmountTrendAnalysis (used by the
     * live dashboard and at snapshot-creation time) is NOT reused here on purpose: ATR4 is
     * fully truncated and reloaded on every data load, so a live query run long after the
     * snapshot was taken reflects today's item population (and today's item ages), not the
     * one frozen into that snapshot's own agingRegionSummary/itemsByRegionAmount at creation
     * time - which is exactly why the backfill was showing live/current numbers instead of
     * the snapshot's real numbers.
     *
     * total_count per aging bucket is exact: it's summed straight from agingRegionSummary,
     * which ties to keyCallouts.count_rec_items for that period. over_100k_count per aging
     * bucket was never stored at that granularity anywhere (itemsByRegionAmount only has a
     * region x amount-threshold dimension, no aging bucket), so it's estimated per region by
     * distributing that region's real >$100K count (exact, from itemsByRegionAmount) across
     * its aging buckets in proportion to each bucket's share of that region's item count.
     * That split uses the largest-remainder method (floor + top-up the largest fractional
     * remainders) rather than independent per-bucket rounding, so each region's bucket
     * estimates always sum back to that region's exact >$100K count - and the grand total
     * across all buckets/regions always ties to the "Count of Reconciling Items by Region
     * and Amount" visual's own >$100K total, instead of drifting from independent rounding.
     */
    deriveAgingAmountTrendFromSnapshot(
      data: Pick<KeyCalloutsSnapshotData, 'agingRegionSummary' | 'itemsByRegionAmount'>,
      currentPeriod: number,
    ): AgingAmountTrendRow[] {
      const fixedRows: AgingAmountTrendRow[] = Object.entries(FIXED_TREND_ANALYSIS_BUCKETS).flatMap(
        ([period, buckets]) =>
          Object.entries(buckets).map(([aging_bucket, counts]) => ({
            period_year_month: Number(period),
            aging_bucket,
            total_count: counts.total_count,
            over_100k_count: counts.over_100k_count,
          })),
      );

      if (currentPeriod < LIVE_TREND_ANALYSIS_START_PERIOD) {
        return fixedRows;
      }

      const bucketOrder = ['0-30', '31-60', '61-90', '91-180', '180+'];
      const livePeriods = [...new Set(
        data.agingRegionSummary
          .map((row) => row.period_year_month)
          .filter((period) => period >= LIVE_TREND_ANALYSIS_START_PERIOD && period <= currentPeriod),
      )].sort((a, b) => a - b);

      const derivedRows: AgingAmountTrendRow[] = [];

      for (const period of livePeriods) {
        // region -> aging_bucket -> item_count (exact, straight from agingRegionSummary)
        const regionBucketCounts = new Map<string, Map<string, number>>();
        // region -> total item_count across buckets (exact)
        const regionTotals = new Map<string, number>();
        for (const row of data.agingRegionSummary) {
          if (row.period_year_month !== period) continue;
          let bucketMap = regionBucketCounts.get(row.region);
          if (!bucketMap) {
            bucketMap = new Map();
            regionBucketCounts.set(row.region, bucketMap);
          }
          bucketMap.set(row.aging_bucket, (bucketMap.get(row.aging_bucket) ?? 0) + row.item_count);
          regionTotals.set(row.region, (regionTotals.get(row.region) ?? 0) + row.item_count);
        }

        // region -> exact >$100K item_count (summed across source, e.g. NCR + CATM)
        const regionOver100k = new Map<string, number>();
        for (const row of data.itemsByRegionAmount) {
          if (row.period_year_month !== period || row.value_threshold !== '$>100K') continue;
          regionOver100k.set(row.region, (regionOver100k.get(row.region) ?? 0) + row.item_count);
        }

        const bucketTotals = new Map<string, { total_count: number; over_100k_count: number }>();
        for (const [region, bucketMap] of regionBucketCounts) {
          const regionTotal = regionTotals.get(region) ?? 0;
          const regionOver = regionOver100k.get(region) ?? 0;

          // Largest-remainder allocation: floor each bucket's exact share, then hand out the
          // few leftover units (regionOver - sum of floors) to the buckets with the largest
          // fractional remainder. Guarantees this region's bucket estimates sum to exactly
          // regionOver, unlike rounding each bucket independently.
          const shares = [...bucketMap.entries()].map(([bucket, count]) => {
            const exact = regionTotal > 0 ? (count / regionTotal) * regionOver : 0;
            const floor = Math.floor(exact);
            return { bucket, count, floor, remainder: exact - floor };
          });
          let leftover = regionOver - shares.reduce((sum, s) => sum + s.floor, 0);
          shares.sort((a, b) => b.remainder - a.remainder);
          for (const share of shares) {
            if (leftover <= 0) break;
            share.floor += 1;
            leftover -= 1;
          }

          for (const { bucket, count, floor } of shares) {
            const existing = bucketTotals.get(bucket) ?? { total_count: 0, over_100k_count: 0 };
            existing.total_count += count;
            existing.over_100k_count += floor;
            bucketTotals.set(bucket, existing);
          }
        }

        for (const aging_bucket of bucketOrder) {
          const counts = bucketTotals.get(aging_bucket);
          if (!counts) continue;
          derivedRows.push({ period_year_month: period, aging_bucket, ...counts });
        }
      }

      return [...fixedRows, ...derivedRows];
    }

    private async expandSnapshotComparisonPayloadIfNeeded(
      filters: ATRFilters,
      payload: KeyCalloutsSnapshotData,
      currentPeriod: number,
    ): Promise<KeyCalloutsSnapshotData> {
      const itemsPeriods = new Set(payload.itemsByRegionAmount.map((row) => row.period_year_month));
      const agingPeriods = new Set(payload.agingRegionSummary.map((row) => row.period_year_month));

      let result = payload;

      if (itemsPeriods.size <= 2 || agingPeriods.size <= 2) {
        const [itemsByRegionAmount, agingRegionSummary] = await Promise.all([
          this.getItemsByRegionAmountForSnapshot(filters),
          this.getAgingRegionSummaryForSnapshot(filters),
        ]);
        result = { ...result, itemsByRegionAmount, agingRegionSummary };
      }

      // Backfill legacy snapshots that still store a combined 91+ bucket.
      const hasLegacyAgingBuckets = result.agingRegionSummary.some((row) => {
        const normalized = String(row.aging_bucket ?? '').trim().toLowerCase();
        return normalized === '91+' || normalized === '91+ days';
      });
      if (hasLegacyAgingBuckets) {
        const agingRegionSummary = await this.getAgingRegionSummaryForSnapshot(filters);
        result = { ...result, agingRegionSummary };
      }

      // Ensure mom_change is present on all aging rows (backfill old snapshots)
      const hasMomChange = result.agingRegionSummary.some((r) => r.mom_change !== undefined);
      if (!hasMomChange) {
        result = {
          ...result,
          agingRegionSummary: this.computeAgingMomChange(result.agingRegionSummary),
        };
      }

      // Ensure agingAmountTrend (Account Reconciliation Trend Analysis) is present (backfill old
      // snapshots). Derive it purely from this snapshot's own already-stored agingRegionSummary
      // + itemsByRegionAmount (see deriveAgingAmountTrendFromSnapshot) instead of running a live
      // ATR4 query - ATR4 is fully truncated and reloaded on every data load, so a live query run
      // long after the snapshot was taken reflects today's item population, not the one frozen
      // into this snapshot at creation time, which made old snapshots show today's live dashboard
      // values instead of the values for the period they represent.
      if (!result.agingAmountTrend) {
        const agingAmountTrend = this.deriveAgingAmountTrendFromSnapshot(
          { agingRegionSummary: result.agingRegionSummary, itemsByRegionAmount: result.itemsByRegionAmount },
          currentPeriod,
        );
        result = { ...result, agingAmountTrend };
      }

      // Ensure baseline_periods + improvement flags on keyCallouts (backfill old snapshots)
      if (!result.keyCallouts.baseline_periods) {
        result = {
          ...result,
          keyCallouts: {
            ...result.keyCallouts,
            baseline_periods: [202511, 202512],
            count_recons_is_improvement: (result.keyCallouts.count_recons_pct_change ?? 0) <= 0,
            count_late_recons_is_improvement: (result.keyCallouts.count_late_recons_pct_change ?? 0) <= 0,
            avg_days_late_is_improvement: (result.keyCallouts.avg_days_late_pct_change ?? 0) <= 0,
            count_rec_items_is_improvement: (result.keyCallouts.count_rec_items_pct_change ?? 0) <= 0,
            items_aged_60_plus_is_improvement: (result.keyCallouts.items_aged_60_plus_pct_change ?? 0) <= 0,
          },
        };
      }

      return result;
    }

    async createKeyCalloutsSnapshot(
      filters: ATRFilters,
      snapshotDate: string,
      comparePeriod?: string,
      title?: string,
      snapshotType: 'automatic' | 'manual' = 'manual',
      createdByUserId?: string,
      createdByEmail?: string,
    ): Promise<KeyCalloutsSnapshotRecord> {
      const normalizedDate = this.normalizeSnapshotDate(snapshotDate);
      const isManual = snapshotType === 'manual';

      if (isManual && !createdByUserId) {
        throw new Error('createdByUserId is required for manual snapshots');
      }

      const [keyCallouts, historical, targetProgress, itemsByRegionAmount, agingRegionSummary, agingAmountTrend] =
        await Promise.all([
          this.getKeyCalloutsData(filters, comparePeriod),
          this.getKeyCalloutsHistorical(filters),
          this.getKPITargetProgress(filters, comparePeriod),
          this.getItemsByRegionAmountForSnapshot(filters),
          this.getAgingRegionSummaryForSnapshot(filters),
          this.getAgingAmountTrendAnalysis(filters).then((response) => response.rows),
        ]);

      const payload: KeyCalloutsSnapshotData = {
        keyCallouts,
        historical,
        targetProgress,
        itemsByRegionAmount,
        agingRegionSummary,
        agingAmountTrend,
      };

      const insertSql = isManual
        ? `
            INSERT INTO atr_key_callout_snapshots (
              snapshot_date,
              filters,
              payload,
              current_period,
              comparison_period,
              title,
              snapshot_type,
              created_by_user_id,
              created_by_email
            )
            VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (snapshot_date, created_by_user_id) WHERE snapshot_type = 'manual'
            DO UPDATE SET
              filters = EXCLUDED.filters,
              payload = EXCLUDED.payload,
              current_period = EXCLUDED.current_period,
              comparison_period = EXCLUDED.comparison_period,
              title = EXCLUDED.title,
              created_by_email = EXCLUDED.created_by_email,
              created_at = NOW()
            RETURNING id AS snapshot_id
          `
        : `
            INSERT INTO atr_key_callout_snapshots (
              snapshot_date,
              filters,
              payload,
              current_period,
              comparison_period,
              title,
              snapshot_type,
              created_by_user_id,
              created_by_email
            )
            VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6, $7, NULL, NULL)
            ON CONFLICT (snapshot_date) WHERE snapshot_type = 'automatic'
            DO UPDATE SET
              filters = EXCLUDED.filters,
              payload = EXCLUDED.payload,
              current_period = EXCLUDED.current_period,
              comparison_period = EXCLUDED.comparison_period,
              title = EXCLUDED.title,
              created_at = NOW()
            RETURNING id AS snapshot_id
          `;

      const insertParams = isManual
        ? [
            normalizedDate,
            JSON.stringify(filters),
            JSON.stringify(payload),
            keyCallouts.current_period,
            keyCallouts.comparison_period,
            title || null,
            snapshotType,
            createdByUserId,
            createdByEmail || null,
          ]
        : [
            normalizedDate,
            JSON.stringify(filters),
            JSON.stringify(payload),
            keyCallouts.current_period,
            keyCallouts.comparison_period,
            title || null,
            snapshotType,
          ];

      const { rows: upsertRows } = await this.queryDirect<{ snapshot_id: number }>(insertSql, insertParams);
      const snapshotId = upsertRows[0]?.snapshot_id;
      if (!snapshotId) {
        throw new Error('Snapshot created but could not read snapshot ID');
      }

      const snapshot = await this.getKeyCalloutsSnapshotById(snapshotId, createdByUserId);
      if (!snapshot) {
        throw new Error('Snapshot created but could not be reloaded with user scope');
      }
      return snapshot;
    }

    async listKeyCalloutsSnapshots(userId: string): Promise<KeyCalloutsSnapshotSummary[]> {
      const { rows } = await this.queryDirect<KeyCalloutsSnapshotSummary>(
        `
          SELECT
            id AS snapshot_id,
            snapshot_date::text,
            created_at::text,
            current_period,
            comparison_period,
            title,
            snapshot_type,
            created_by_user_id,
            created_by_email
          FROM atr_key_callout_snapshots
          WHERE snapshot_type = 'automatic'
             OR (snapshot_type = 'manual' AND created_by_user_id = $1)
          ORDER BY snapshot_date DESC, created_at DESC
        `,
        [userId],
      );
      return rows;
    }

    async getKeyCalloutsSnapshotById(snapshotId: number, userId?: string): Promise<KeyCalloutsSnapshotRecord | null> {
      const { rows } = await this.queryDirect<{
        snapshot_id: number;
        snapshot_date: string;
        created_at: string;
        current_period: number;
        comparison_period: number;
        filters: ATRFilters;
        payload: KeyCalloutsSnapshotData;
        snapshot_type: 'automatic' | 'manual';
        created_by_user_id: string | null;
        created_by_email: string | null;
        title: string | null;
      }>(
        `
          SELECT
            id AS snapshot_id,
            snapshot_date::text,
            created_at::text,
            current_period,
            comparison_period,
            filters,
            payload,
            snapshot_type,
            created_by_user_id,
            created_by_email,
            title
          FROM atr_key_callout_snapshots
          WHERE id = $1
            AND (
              snapshot_type = 'automatic'
              OR ($2::text IS NOT NULL AND created_by_user_id = $2::text)
            )
          LIMIT 1
        `,
        [snapshotId, userId ?? null],
      );

      if (!rows[0]) return null;
      const row = rows[0];
      const payload = await this.expandSnapshotComparisonPayloadIfNeeded(row.filters, row.payload, row.current_period);
      return {
        snapshot_id: row.snapshot_id,
        snapshot_date: row.snapshot_date,
        created_at: row.created_at,
        current_period: row.current_period,
        comparison_period: row.comparison_period,
        ...(row.title ? { title: row.title } : {}),
        filters: row.filters,
        payload,
        snapshot_type: row.snapshot_type,
        created_by_user_id: row.created_by_user_id,
        created_by_email: row.created_by_email,
      };
    }

    async getKeyCalloutsSnapshotByDate(snapshotDate: string, userId?: string): Promise<KeyCalloutsSnapshotRecord | null> {
      const normalizedDate = this.normalizeSnapshotDate(snapshotDate);
      const { rows } = await this.queryDirect<{
        snapshot_id: number;
        snapshot_date: string;
        created_at: string;
        current_period: number;
        comparison_period: number;
        filters: ATRFilters;
        payload: KeyCalloutsSnapshotData;
        snapshot_type: 'automatic' | 'manual';
        created_by_user_id: string | null;
        created_by_email: string | null;
        title: string | null;
      }>(
        `
          SELECT
            id AS snapshot_id,
            snapshot_date::text,
            created_at::text,
            current_period,
            comparison_period,
            filters,
            payload,
            snapshot_type,
            created_by_user_id,
            created_by_email,
            title
          FROM atr_key_callout_snapshots
          WHERE snapshot_date = $1::date
            AND (
              snapshot_type = 'automatic'
              OR ($2::text IS NOT NULL AND created_by_user_id = $2::text)
            )
          ORDER BY
            CASE WHEN snapshot_type = 'manual' AND created_by_user_id = $2::text THEN 0 ELSE 1 END,
            created_at DESC
          LIMIT 1
        `,
        [normalizedDate, userId ?? null],
      );

      if (!rows[0]) return null;
      const row = rows[0];
      const payload = await this.expandSnapshotComparisonPayloadIfNeeded(row.filters, row.payload, row.current_period);
      return {
        snapshot_id: row.snapshot_id,
        snapshot_date: row.snapshot_date,
        created_at: row.created_at,
        current_period: row.current_period,
        comparison_period: row.comparison_period,
        ...(row.title ? { title: row.title } : {}),
        filters: row.filters,
        payload,
        snapshot_type: row.snapshot_type,
        created_by_user_id: row.created_by_user_id,
        created_by_email: row.created_by_email,
      };
    }
}

export const atrRepository = new ATRRepository();

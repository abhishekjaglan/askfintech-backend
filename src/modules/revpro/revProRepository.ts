/**
 * RevPro-GL Analytics Repository
 * SQL query implementations for the RevPro (Zuora RevPro -> Oracle GL) reconciliation
 * analytics dashboard.
 *
 * TABLE:
 * - revpro_gl_reconciliation: one row per RAW CSV row, loaded as-is (no grouping,
 *   summing, or deduplication at load time). RC_ID is NOT unique in the source
 *   export (confirmed against the file), so the primary key is a synthetic `id`
 *   (BIGSERIAL); rc_id is a plain, non-unique, indexed column.
 *
 * QUERY-TIME GROUPING ("visual level" per product decision):
 * - Count-oriented methods accept `filters.groupBy` ('detail' | 'rc_id'):
 *     - 'detail' (default): COUNT(*) — every raw row counted, matches the file exactly.
 *     - 'rc_id':             COUNT(DISTINCT rc_id) — deduplicated reconciliation-record count.
 *   Amount SUMs are always row-level (raw), regardless of groupBy — deduplicating
 *   amounts would require an unspecified "which duplicate wins" business rule.
 *
 * REGION DERIVATION:
 * - LEFT JOIN ledger_region_map ON r.ledger_name = lrm.ledger_code (reused from MJE,
 *   see postgres-init/09-ledger-region-map.sql). COALESCE to 'Unknown' when unmapped.
 *
 * CURRENCY CONVERSION:
 * - The source export has no pre-converted USD column (unlike MJE). Amount-based KPIs
 *   and charts convert to USD via a LEFT JOIN-style subquery against atr_fx_rates
 *   (period_year_month + currency -> rate), reusing the same table ATR/CATM already
 *   populate via loadFXRates.ts.
 *
 * CACHING:
 * - Filter options: cached (FILTER_OPTIONS TTL)
 * - KPIs / charts: cached (QUERY_RESULT TTL)
 * - Drilldown: uncached (too many filter permutations, matches MJE/ATR convention)
 */

import { BaseRepository } from '../../shared/repositories/baseRepository.js';
import { CACHE_TTL } from '../../shared/cache/cacheService.js';
import { config } from '../../shared/utils/config.js';
import type {
    RevProFilters,
    RevProKPISummary,
    RevProStatusRow,
    RevProStatusByRegionRow,
    RevProTrendRow,
    RevProAmountByRegionRow,
    RevProAmountByStatusRow,
    RevProBalanceVarianceRow,
    RevProDrilldownRow,
    RevProDrilldownResult,
    RevProFilterOptions,
    RevProGroupBy,
} from './revProTypes.js';

const REVPRO_TABLE = 'revpro_gl_reconciliation';
const LEDGER_REGION_MAP_TABLE = 'ledger_region_map';
const ATR_FX_RATES_TABLE = 'atr_fx_rates';
const REVPRO_CACHE_PREFIX = 'revpro';

const REVPRO_FROM_CLAUSE = `
    FROM ${REVPRO_TABLE} r
    LEFT JOIN ${LEDGER_REGION_MAP_TABLE} lrm ON r.ledger_name = lrm.ledger_code
`;

export class RevProRepository extends BaseRepository {
    constructor() {
        super(REVPRO_TABLE, REVPRO_CACHE_PREFIX, config.postgres_revpro_analytics_timeout);
    }

    /** Clear all RevPro query cache (called after data reload). */
    async invalidateRevProQueryCache(): Promise<void> {
        await this.invalidateCache();
    }

    // =========================================================================
    // FILTER HELPERS
    // =========================================================================

    /** Split comma-separated filter value into a trimmed array. */
    private splitMulti(val: string): string[] {
        return val.split(',').map((v) => v.trim()).filter(Boolean);
    }

    private andWhere(clause: string): string {
        return clause ? 'AND' : 'WHERE';
    }

    /**
     * USD-converted amount expression: multiplies a local-currency amount expression
     * by the atr_fx_rates rate for (period_year_month, ledger_currency -> USD).
     * USD-denominated rows always convert at 1 (no lookup needed). For non-USD rows,
     * if NO matching FX rate exists for that (period, currency) — the atr_fx_rates
     * table currently only covers a handful of recent periods — the expression
     * evaluates to NULL rather than silently assuming a 1:1 rate, so unconverted
     * rows are correctly EXCLUDED from SUM()/AVG() aggregates instead of producing
     * a misleading blended total.
     */
    private usdAmountExpr(amountExpr: string, alias = 'r'): string {
        const currencyExpr = `UPPER(COALESCE(${alias}.ledger_currency, ${alias}.revpro_ledger_currency, 'USD'))`;
        return `
            (${amountExpr}) * (
                CASE WHEN ${currencyExpr} = 'USD' THEN 1 ELSE (
                    SELECT fx.rate
                    FROM ${ATR_FX_RATES_TABLE} fx
                    WHERE fx.period_year_month = ${alias}.period_year_month
                      AND UPPER(fx.from_currency) = ${currencyExpr}
                      AND UPPER(fx.to_currency) = 'USD'
                    ORDER BY fx.id DESC
                    LIMIT 1
                ) END
            )
        `;
    }

    /** Build parameterized WHERE clause for RevPro queries (alias `r`, region via joined `lrm`). */
    private buildWhereClause(filters: RevProFilters): { clause: string; params: any[] } {
        const conditions: string[] = [];
        const params: any[] = [];
        let idx = 1;

        const addMultiFilter = (filterVal: string | undefined, column: string) => {
            if (!filterVal) return;
            const vals = this.splitMulti(filterVal);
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

        const addMultiFilterInt = (filterVal: string | undefined, column: string) => {
            if (!filterVal) return;
            const vals = this.splitMulti(filterVal).map((v) => parseInt(v, 10)).filter((v) => !isNaN(v));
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

        addMultiFilterInt(filters.period, 'r.period_year_month');
        addMultiFilter(filters.status, 'r.status');
        addMultiFilter(filters.ledger, 'r.ledger_name');
        addMultiFilter(filters.company, 'r.company');
        addMultiFilter(filters.region, `COALESCE(lrm.region, 'Unknown')`);

        if (filters.outOfBalanceOnly === 'true') {
            conditions.push(`(r.balance_variance IS NOT NULL AND r.balance_variance <> 0)`);
        }

        const clause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        return { clause, params };
    }

    /**
     * Query-time record-count expression ("visual level" grouping, per product
     * decision — no grouping/dedup happens at load time). Amount SUMs are never
     * affected by this; only COUNT-style metrics toggle between raw rows and
     * deduplicated-by-rc_id. Defaults to 'rc_id' (deduplicated) unless the caller
     * explicitly asks for 'detail' (raw row count).
     */
    private countExpr(filters: RevProFilters): string {
        return filters.groupBy === 'detail' ? 'COUNT(*)' : 'COUNT(DISTINCT r.rc_id)';
    }

    // =========================================================================
    // KPI SUMMARY
    // =========================================================================

    async getKPIs(filters: RevProFilters): Promise<RevProKPISummary> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.countExpr(filters);
        const netAmountExpr = this.usdAmountExpr('ABS(COALESCE(r.revpro_accounted_dr, 0) - COALESCE(r.revpro_accounted_cr, 0))');
        const varianceAmountExpr = this.usdAmountExpr('ABS(r.balance_variance)');

        const sql = `
            SELECT
                ${countExpr}::int AS total_records,
                COALESCE(SUM(${netAmountExpr}), 0) AS total_amount_usd,
                ${countExpr} FILTER (WHERE r.balance_variance IS NOT NULL AND r.balance_variance <> 0)::int AS out_of_balance_count,
                COALESCE(SUM(${varianceAmountExpr}) FILTER (WHERE r.balance_variance IS NOT NULL AND r.balance_variance <> 0), 0) AS out_of_balance_amount_usd,
                COUNT(DISTINCT r.status)::int AS distinct_statuses,
                COUNT(DISTINCT COALESCE(lrm.region, 'Unknown'))::int AS unique_regions,
                COUNT(DISTINCT r.ledger_name)::int AS unique_ledgers
            ${REVPRO_FROM_CLAUSE}
            ${clause}
        `;

        const rows = await this.queryCached<RevProKPISummary>(sql, params);
        const row = rows[0];
        return {
            total_records: Number(row?.total_records || 0),
            total_amount_usd: Number(row?.total_amount_usd || 0),
            out_of_balance_count: Number(row?.out_of_balance_count || 0),
            out_of_balance_amount_usd: Number(row?.out_of_balance_amount_usd || 0),
            distinct_statuses: Number(row?.distinct_statuses || 0),
            unique_regions: Number(row?.unique_regions || 0),
            unique_ledgers: Number(row?.unique_ledgers || 0),
            last_refresh: null,
        };
    }

    // =========================================================================
    // STATUS DISTRIBUTION
    // =========================================================================

    async getStatusDistribution(filters: RevProFilters): Promise<RevProStatusRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.countExpr(filters);

        const sql = `
            SELECT
                COALESCE(r.status, 'Unknown') AS status,
                ${countExpr}::int AS count
            ${REVPRO_FROM_CLAUSE}
            ${clause}
            GROUP BY COALESCE(r.status, 'Unknown')
            ORDER BY count DESC
        `;

        return this.queryCached<RevProStatusRow>(sql, params);
    }

    // =========================================================================
    // STATUS BY REGION
    // =========================================================================

    async getStatusByRegion(filters: RevProFilters): Promise<RevProStatusByRegionRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.countExpr(filters);

        const sql = `
            SELECT
                COALESCE(lrm.region, 'Unknown') AS region,
                COALESCE(r.status, 'Unknown') AS status,
                ${countExpr}::int AS count
            ${REVPRO_FROM_CLAUSE}
            ${clause}
            GROUP BY COALESCE(lrm.region, 'Unknown'), COALESCE(r.status, 'Unknown')
            ORDER BY region, status
        `;

        return this.queryCached<RevProStatusByRegionRow>(sql, params);
    }

    // =========================================================================
    // STATUS DISTRIBUTION BY PERIOD (replaces calendar-date trend — the source's
    // record_creation_date is a system processing timestamp, not a business date,
    // so almost every row lands on the same handful of days; period_name/period_
    // year_month is the meaningful temporal dimension for this dataset)
    // =========================================================================

    async getStatusTrends(filters: RevProFilters): Promise<RevProTrendRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.countExpr(filters);

        const sql = `
            SELECT
                r.period_year_month,
                MIN(r.period_name) AS period_name,
                COALESCE(r.status, 'Unknown') AS status,
                ${countExpr}::int AS count
            ${REVPRO_FROM_CLAUSE}
            ${clause}
            ${this.andWhere(clause)} r.period_year_month IS NOT NULL
            GROUP BY r.period_year_month, COALESCE(r.status, 'Unknown')
            ORDER BY r.period_year_month
        `;

        return this.queryCached<RevProTrendRow>(sql, params);
    }

    // =========================================================================
    // AMOUNTS
    // =========================================================================

    async getAmountByRegion(filters: RevProFilters): Promise<RevProAmountByRegionRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.countExpr(filters);
        const amountExpr = this.usdAmountExpr('ABS(COALESCE(r.revpro_accounted_dr, 0) - COALESCE(r.revpro_accounted_cr, 0))');

        const sql = `
            SELECT
                COALESCE(lrm.region, 'Unknown') AS region,
                COALESCE(SUM(${amountExpr}), 0) AS amount_usd,
                ${countExpr}::int AS count
            ${REVPRO_FROM_CLAUSE}
            ${clause}
            GROUP BY COALESCE(lrm.region, 'Unknown')
            ORDER BY amount_usd DESC
        `;

        return this.queryCached<RevProAmountByRegionRow>(sql, params);
    }

    async getAmountByStatus(filters: RevProFilters): Promise<RevProAmountByStatusRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.countExpr(filters);
        const amountExpr = this.usdAmountExpr('ABS(COALESCE(r.revpro_accounted_dr, 0) - COALESCE(r.revpro_accounted_cr, 0))');

        const sql = `
            SELECT
                COALESCE(r.status, 'Unknown') AS status,
                COALESCE(SUM(${amountExpr}), 0) AS amount_usd,
                ${countExpr}::int AS count
            ${REVPRO_FROM_CLAUSE}
            ${clause}
            GROUP BY COALESCE(r.status, 'Unknown')
            ORDER BY amount_usd DESC
        `;

        return this.queryCached<RevProAmountByStatusRow>(sql, params);
    }

    async getBalanceVarianceByRegion(filters: RevProFilters): Promise<RevProBalanceVarianceRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.countExpr(filters);
        const varianceAmountExpr = this.usdAmountExpr('ABS(r.balance_variance)');

        const sql = `
            SELECT
                COALESCE(lrm.region, 'Unknown') AS region,
                ${countExpr} FILTER (WHERE r.balance_variance IS NOT NULL AND r.balance_variance <> 0)::int AS variance_count,
                COALESCE(SUM(${varianceAmountExpr}) FILTER (WHERE r.balance_variance IS NOT NULL AND r.balance_variance <> 0), 0) AS variance_amount_usd
            ${REVPRO_FROM_CLAUSE}
            ${clause}
            GROUP BY COALESCE(lrm.region, 'Unknown')
            ORDER BY variance_amount_usd DESC
        `;

        return this.queryCached<RevProBalanceVarianceRow>(sql, params);
    }

    // =========================================================================
    // FILTER OPTIONS
    // =========================================================================

    async getFilterOptions(): Promise<RevProFilterOptions> {
        const cacheKey = this.cache.key(REVPRO_CACHE_PREFIX, 'filters');

        return this.cache.getOrSet(
            cacheKey,
            async () => {
                const [regions, statuses, ledgers, companies, periods] = await Promise.all([
                    this.queryDirect<{ val: string }>(
                        `SELECT DISTINCT COALESCE(lrm.region, 'Unknown') AS val ${REVPRO_FROM_CLAUSE} ORDER BY val`
                    ),
                    this.queryDirect<{ val: string }>(
                        `SELECT DISTINCT status AS val FROM ${REVPRO_TABLE} WHERE status IS NOT NULL ORDER BY val`
                    ),
                    this.queryDirect<{ val: string }>(
                        `SELECT DISTINCT ledger_name AS val FROM ${REVPRO_TABLE} WHERE ledger_name IS NOT NULL ORDER BY val`
                    ),
                    this.queryDirect<{ val: string }>(
                        `SELECT DISTINCT company AS val FROM ${REVPRO_TABLE} WHERE company IS NOT NULL ORDER BY val`
                    ),
                    this.queryDirect<{ val: number }>(
                        `SELECT DISTINCT period_year_month AS val FROM ${REVPRO_TABLE} WHERE period_year_month IS NOT NULL ORDER BY val DESC`
                    ),
                ]);

                return {
                    regions: regions.rows.map((r) => r.val),
                    statuses: statuses.rows.map((r) => r.val),
                    ledgers: ledgers.rows.map((r) => r.val),
                    companies: companies.rows.map((r) => r.val),
                    periods: periods.rows.map((r) => r.val),
                };
            },
            CACHE_TTL.FILTER_OPTIONS,
        ) as Promise<RevProFilterOptions>;
    }

    // =========================================================================
    // DRILLDOWN (paginated, uncached)
    // =========================================================================

    async getDrilldownData(filters: RevProFilters, offset: number, limit: number): Promise<RevProDrilldownResult> {
        const { clause, params } = this.buildWhereClause(filters);

        const dataSql = `
            SELECT
                r.id,
                r.rc_id,
                r.period_name,
                r.period_year_month,
                r.status,
                COALESCE(lrm.region, 'Unknown') AS region,
                r.ledger_name,
                r.company,
                COALESCE(r.ledger_currency, r.revpro_ledger_currency) AS ledger_currency,
                r.revpro_accounted_dr,
                r.revpro_accounted_cr,
                r.gl_accounted_dr,
                r.gl_accounted_cr,
                r.balance_variance,
                r.record_creation_date,
                r.reprocessed_date,
                r.reprocess_flag,
                r.reprocess_cnt
            ${REVPRO_FROM_CLAUSE}
            ${clause}
            ORDER BY r.record_creation_date DESC NULLS LAST, r.id DESC
            LIMIT $${params.length + 1} OFFSET $${params.length + 2}
        `;

        const countSql = `
            SELECT COUNT(*)::int AS total
            ${REVPRO_FROM_CLAUSE}
            ${clause}
        `;

        const [dataResult, countResult] = await Promise.all([
            this.queryDirect<RevProDrilldownRow>(dataSql, [...params, limit, offset]),
            this.queryDirect<{ total: number }>(countSql, params),
        ]);

        return {
            rows: dataResult.rows,
            total: Number(countResult.rows[0]?.total || 0),
        };
    }
}

export const revProRepository = new RevProRepository();

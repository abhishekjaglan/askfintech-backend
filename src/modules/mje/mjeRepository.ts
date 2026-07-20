import { BaseRepository } from '../../shared/repositories/baseRepository.js';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';
import { CACHE_TTL } from '../../shared/cache/cacheService.js';
import type {
    Granularity,
    ThresholdColumn,
    RegionSource,
    MJEFilters,
    DrilldownRow,
    DrilldownResult,
    ThresholdCompanySummaryRow,
    ApproverDistributionEntry,
    ThresholdCompanyBucketRow,
    ThresholdRegionSummaryRow,
    MJEReclassBucketClassificationRow,
    MJEReclassBucketClassificationResult,
    MJEReclassBucketClassificationValidation,
} from './mjeTypes.js';

/**
 * MJE Analytics Service
 * Provides pre-built parameterized SQL queries for the MJE analytics dashboard.
 * 
 * IMPORTANT COUNTING RULE:
 * The unit of measurement depends on the `granularity` parameter:
 *   - "header" (default): COUNT(DISTINCT journal_entry_header_identifier) — one count per header
 *   - "line": COUNT(*) — one count per row/line
 * 
 * STAT currency:
 * STAT entries are NOT excluded by default. When a user selects a specific currency filter,
 * that filter is applied; otherwise all currencies (including STAT) are shown for counts.
 * For USD-monetary aggregations (SUM of USD amounts), STAT rows are excluded inline via CASE
 * so that counts remain accurate while monetary sums skip non-monetary rows.
 * 
 * MULTI-SELECT FILTERS:
 * All categorical filters (region, entryType, ledgerName, ledgerType, department, etc.) accept 
 * comma-separated values which are expanded into SQL IN (...) clauses.
 * 
 * CACHING:
 * Query results are cached using Redis (with in-memory fallback). Filter options are cached
 * for 60 minutes. Query results are cached for 5 minutes.
 */


const TABLE = config.postgres_mje_table || 'manual_journal_entries';



// Column for QuicklookID (qlid) — pre-computed via GENERATED ALWAYS AS STORED column
// to avoid per-row regex on every query. Extracts pattern like JJ350000 from journal_entry_batch_name.
const QLID_COLUMN = `poster_id`;

// COALESCE expression for user ID — prefers journal_entry_created_by_quicklook_id,
// falls back to poster_id (regex-extracted from batch name).
const COALESCED_QLID = `COALESCE(journal_entry_created_by_quicklook_id, poster_id)`;
// Use GL posted UTC date when present; otherwise fall back to timestamp date.
const POSTED_DATE_EXPR = `COALESCE(gl_posted_date_utc, general_ledger_posted_date::date)`;

// Inline CASE to sum USD only for non-STAT rows
const SUM_USD_ABS = `COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0)`;
const SUM_DEBIT_USD = `COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_debit_amount_usd ELSE 0 END), 0)`;
const SUM_CREDIT_USD = `COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_credit_amount_usd ELSE 0 END), 0)`;

// -------------------------------------------------------------------
// Granularity helpers
// -------------------------------------------------------------------


/**
 * Threshold column type for dollar bucket calculations.
 * - 'net': Use net USD amount (debit - credit)
 * - 'debit': Use debit USD amount only
 * - 'credit': Use credit USD amount only
 * - 'smart': Try debit first, then credit, then net (prefers non-zero)
 */

/**
 * Region source toggle.
 * - 'company': company_level_1_name (Oracle hierarchy — default)
 * - 'ledger':  ledger_based_region  (from ledger_region_map)
 */






// -------------------------------------------------------------------
// Region name mapping (DB value → display label)
// -------------------------------------------------------------------

const REGION_DISPLAY_MAP: Record<string, string> = {
    'Europe Region':              'Europe',
    'Asia Pacific Region':        'APAC',
    'Middle East and Africa Region': 'MEA',
    'North America Region':       'NAMER',
    'CALA Region':                'CLA',
};

const REGION_REVERSE_MAP: Record<string, string> = Object.fromEntries(
    Object.entries(REGION_DISPLAY_MAP).map(([db, display]) => [display, db])
);



// -------------------------------------------------------------------
// Filter types
// -------------------------------------------------------------------




/**
 * Bucket label → [lower, upper|null] range mapping.
 * Shared between buildWhereClause (line-level) and buildDollarBucketHaving (header-level).
 */
const BUCKET_RANGES: Record<string, [number, number | null]> = {
    'Under $100':               [0, 100],
    '$100 - $500':              [100, 500],
    '$500 - $1,000':            [500, 1000],
    '$1,000 - $5,000':          [1000, 5000],
    '$5,000 - $10,000':         [5000, 10000],
    '$10,000 - $50,000':        [10000, 50000],
    '$50,000 - $100,000':       [50000, 100000],
    '$100,000 - $500,000':      [100000, 500000],
    '$500,000 - $1,000,000':    [500000, 1000000],
    '$1,000,000 - $2,000,000':  [1000000, 2000000],
    '$2,000,000 - $5,000,000':  [2000000, 5000000],
    '$5,000,000 - $10,000,000': [5000000, 10000000],
    '$10,000,000 - $15,000,000': [10000000, 15000000],
    'Over $15,000,000':         [15000000, null],
    // Company-level 7-bucket labels (used by threshold-by-company drilldowns)
    'Under $500K':              [0, 500000],
    '$500K - $1M':              [500000, 1000000],
    '$1M - $2M':                [1000000, 2000000],
    '$2M - $5M':                [2000000, 5000000],
    '$5M - $10M':               [5000000, 10000000],
    '$10M - $15M':              [10000000, 15000000],
    'Over $15M':                [15000000, null],
};














// -------------------------------------------------------------------
// Drilldown Data (Raw Rows with Pagination)
// -------------------------------------------------------------------

/**
 * Map drilldown field names to actual column names in the database.
 */
const DRILLDOWN_FIELD_MAP: Record<string, string> = {
    region: 'company_level_1_name',
    entryType: 'general_ledger_account_type_name',
    account: 'natural_account_level_4_name',
    userId: COALESCED_QLID,
    currency: 'transaction_currency_code',
    hfmProduct: 'hfm_product_revenue_short_name',
    ledgerName: 'ledger_name',
    ledgerType: 'ledger_type',
    department: 'department_level_4_name',
    period: 'accounting_period_year_month',
    company: 'company_name',
    manager: 'eh.manager_level_03',
};

/**
 * Drilldown result interface
 */









// -------------------------------------------------------------------
// Cross-Attribute Matrix
// -------------------------------------------------------------------

const DIMENSION_MAP: Record<string, string> = {
    region: 'company_level_1_name',
    userId: COALESCED_QLID,
    entryType: 'general_ledger_account_type_name',
    account: 'natural_account_level_4_name',
    hfmProduct: 'hfm_product_revenue_short_name',
    period: 'accounting_period_year_month',
    currency: 'transaction_currency_code',
    company: 'company_name',
    department: 'department_level_4_name',
};

const DIMENSION_ALIAS: Record<string, string> = {
    region: 'region',
    userId: 'user_id',
    entryType: 'entry_type',
    account: 'account',
    hfmProduct: 'hfm_product',
    period: 'period',
    currency: 'currency',
    company: 'company',
    department: 'department',
};





// -------------------------------------------------------------------
// Dollar Threshold by Company (with Approver Counts)
// Uses 6 custom buckets and joins with journal_audit_actions table
// -------------------------------------------------------------------

/**
 * Custom 6-bucket labels for threshold by company feature.
 * Different from the 12-bucket BUCKET_LABELS used by getDollarThresholdByRegion.
 */
const COMPANY_BUCKET_LABELS: Record<number, string> = {
    1: 'Under $500K',
    2: '$500K - $1M',
    3: '$1M - $2M',
    4: '$2M - $5M',
    5: '$5M - $10M',
    6: '$10M - $15M',
    7: 'Over $15M',
};

const MJE_CLASSIFICATION_BUCKET_SEQ: Record<string, number> = {
    'STAT Journal': 1,
    'Intercompany Journal': 2,
    'Reclass': 3,
    'Bulk Reclass': 4,
    'Manual Revenue Journal': 5,
    'Manual Expense Journal': 6,
    'Balance Sheet adjustment': 7,
};

const MJE_CLASSIFICATION_INTERCOMPANY_CODES = [
    '100150', '100151', '100152', '100153', '100154', '100155',
    '100200', '100760', '100762', '102007', '102008',
    '200050', '200051', '200105', '200115', '200275', '200500', '200570',
    '400500', '400600', '400700', '400900',
    '699102', '699103', '699104', '699105', '699150',
] as const;

const MJE_CLASSIFICATION_INTERCOMPANY_VALUES = MJE_CLASSIFICATION_INTERCOMPANY_CODES
    .map((code) => `('${code}')`)
    .join(', ');


/**
 * Response type for company summary (parent row in the table).
 */

/**
 * Approver distribution entry: how many headers had N approvers.
 */

/**
 * Bucket detail row returned when expanding a company.
 */



// -------------------------------------------------------------------
// Threshold by Region (expandable table with approver distribution)
// -------------------------------------------------------------------

/**
 * Response type for region summary (parent row in the table).
 */





export class MJERepository extends BaseRepository {
    constructor() {
        super(
            config.postgres_mje_table || 'manual_journal_entries',
            'query',
            config.postgres_mje_analytics_timeout,
        );
    }

    // -------------------------------------------------------------------
    // Query-level result cache (Redis with in-memory fallback)
    // All MJE analytics queries are cached here. The dashboard data only
    // changes when a new MJE data load runs (≤ once per day), so caching
    // gives a big speedup for repeat page loads or filter changes.
    // -------------------------------------------------------------------

    /** Force all cached MJE query results to be re-fetched on next call. */

    /**
     * Execute an MJE analytics query with a generous timeout (default 600s / 10 min).
     * The general postgres_statement_timeout (60s) is too short for complex aggregations
     * over 8.4M rows. MJE analytics uses its own separate timeout.
     *
     * Results are cached using Redis (with in-memory fallback) for CACHE_TTL.QUERY_RESULT (5 min).
     * This makes repeat dashboard loads instantaneous without changing any query logic.
     */

    /** Return the SQL column for the selected region source. */
    private regionCol(source: RegionSource = 'company', alias: string = ''): string {
        const col = source === 'ledger' ? 'ledger_based_region' : 'company_level_1_name';
        return alias ? `${alias}${col}` : col;
    }
    /** Map region display name — only needed for company source (ledger values are already clean). */
    private mapRegion(raw: string, source: RegionSource = 'company'): string {
        return source === 'ledger' ? raw : this.mapRegionName(raw);
    }
    /** Reverse-map region display name — only needed for company source. */
    private unmapRegion(display: string, source: RegionSource = 'company'): string {
        return source === 'ledger' ? display : this.unmapRegionName(display);
    }
    /** Return the correct entry count expression based on granularity */
    private entryCountExpr(granularity: Granularity): string {
        if (granularity === 'line') return `COUNT(*)::int`;
        if (granularity === 'batch') return `COUNT(DISTINCT journal_entry_batch_name)::int`;
        return `COUNT(DISTINCT journal_entry_header_identifier)::int`;
    }
    /**
     * Return the user ID COALESCE expression appropriate for the given granularity.
     * - header/line: COALESCE(journal_entry_created_by_quicklook_id, poster_id)
     * - batch: adds audit table fallback — CREATED action user_id from journal_audit_actions
     */
    private userIdExpr(granularity: Granularity = 'header', tableAlias: string = ''): string {
        const t = tableAlias;
        if (granularity === 'batch') {
            return `COALESCE(${t}journal_entry_created_by_quicklook_id, ${t}poster_id, (SELECT jaa.user_id FROM journal_audit_actions jaa WHERE jaa.batch_name = ${t}journal_entry_batch_name AND jaa.action = 'CREATED' LIMIT 1))`;
        }
        return `COALESCE(${t}journal_entry_created_by_quicklook_id, ${t}poster_id)`;
    }
    /** Map a raw DB region name to its short display label. */
    private mapRegionName(raw: string): string {
        return REGION_DISPLAY_MAP[raw] || raw;
    }
    /** Map a display region label back to the raw DB value (for filtering). */
    private unmapRegionName(display: string): string {
        return REGION_REVERSE_MAP[display] || display;
    }
    // -------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------

    /**
     * Split a comma-separated filter value into an array of trimmed strings.
     */
    private splitMulti(val: string): string[] {
        return val.split('|').map(v => v.trim()).filter(Boolean);
    }
    /**
     * Build the SQL column expression for dollar threshold bucketing based on the threshold column type.
     * Used consistently across getDollarThresholdByRegion and buildDollarBucketHaving.
     *
     * @param thresholdColumn - which column to use for bucketing
     * @param aggregated - if true, wraps in SUM() for header-level aggregation
     * @param tableAlias - optional table alias prefix (e.g., 'm.' for drilldown queries)
     */
    private buildThresholdColumnExpr(
        thresholdColumn: ThresholdColumn,
        aggregated: boolean,
        tableAlias: string = ''
    ): string {
        const t = tableAlias;
        const net = `${t}journal_entry_net_amount_usd`;
        const debit = `${t}journal_entry_debit_amount_usd`;
        const credit = `${t}journal_entry_credit_amount_usd`;

        // Smart mode with aggregation: SUM each column first, then pick the best total per header
        // Priority: debit total → credit total → net total
        if (thresholdColumn === 'smart' && aggregated) {
            return `ABS(COALESCE(NULLIF(SUM(${debit}), 0), NULLIF(SUM(${credit}), 0), SUM(${net})))`;
        }

        let innerExpr: string;
        switch (thresholdColumn) {
            case 'debit':
                innerExpr = debit;
                break;
            case 'credit':
                innerExpr = credit;
                break;
            case 'smart':
                // Line-level: pick first non-zero per row
                innerExpr = `COALESCE(NULLIF(${debit}, 0), NULLIF(${credit}, 0), ${net})`;
                break;
            case 'net':
            default:
                innerExpr = net;
                break;
        }

        if (aggregated) {
            return `ABS(COALESCE(SUM(${innerExpr}), 0))`;
        } else {
            return `ABS(COALESCE(${innerExpr}, 0))`;
        }
    }
    /**
     * Build a HAVING clause for dollar bucket filtering on aggregated header totals.
     * Used by header-level queries where the bucket applies to SUM(amount), not per-line.
     *
     * @param dollarBucket - bucket label (e.g. 'Under $100')
     * @param startIdx     - next available $N parameter index
     * @param thresholdColumn - which column to use for the bucket calculation
     * @returns { having, params, nextIdx } — empty having string when no bucket.
     */
    private buildDollarBucketHaving(
        dollarBucket: string | undefined,
        startIdx: number,
        thresholdColumn: ThresholdColumn = 'net',
    ): { having: string; params: any[]; nextIdx: number } {
        if (!dollarBucket) return { having: '', params: [], nextIdx: startIdx };
        const range = BUCKET_RANGES[dollarBucket];
        if (!range) return { having: '', params: [], nextIdx: startIdx };

        const absExpr = this.buildThresholdColumnExpr(thresholdColumn, true, 'm.');
        const conds: string[] = [];
        const params: any[] = [];
        let idx = startIdx;

        conds.push(`${absExpr} >= $${idx}`);
        params.push(range[0]);
        idx++;
        if (range[1] !== null) {
            conds.push(`${absExpr} < $${idx}`);
            params.push(range[1]);
            idx++;
        }
        return { having: `HAVING ${conds.join(' AND ')}`, params, nextIdx: idx };
    }

    private buildMJEReclassBucketSequenceCase(bucketExpr: string = 'bucket'): string {
        return `
            CASE ${bucketExpr}
                WHEN 'STAT Journal' THEN 1
                WHEN 'Intercompany Journal' THEN 2
                WHEN 'Reclass' THEN 3
                WHEN 'Bulk Reclass' THEN 4
                WHEN 'Manual Revenue Journal' THEN 5
                WHEN 'Manual Expense Journal' THEN 6
                WHEN 'Balance Sheet adjustment' THEN 7
            END
        `;
    }

    private buildMJEReclassBucketClassificationBaseDatasetSql(clause: string): string {
        const aw = this.andWhere(clause);
        return `
            SELECT
                journal_entry_header_identifier AS header_id,
                COALESCE(company_code, '**NULL_COMPANY**') AS company_key,
                COALESCE(
                    NULLIF(
                        LEFT(
                            REGEXP_REPLACE(
                                UPPER(TRIM(COALESCE(natural_account_code::text, ''))),
                                '[^0-9]',
                                '',
                                'g'
                            ),
                            1
                        ),
                        ''
                    ),
                    '?'
                ) AS acct_category,
                REGEXP_REPLACE(
                    UPPER(TRIM(COALESCE(natural_account_code::text, ''))),
                    '[^0-9]',
                    '',
                    'g'
                ) AS nat_digits,
                COALESCE(ledger_based_region, 'Unmapped') AS ledger_based_region,
                COALESCE(journal_entry_debit_amount_entered, 0)::numeric AS dr_amt,
                COALESCE(journal_entry_credit_amount_entered, 0)::numeric AS cr_amt
            FROM ${TABLE}
            ${clause}
            ${aw} journal_entry_header_identifier IS NOT NULL
        `;
    }

    private buildMJEReclassBucketClassificationCTEs(baseDatasetSql: string): string {
        return `
            intercompany_accounts AS (
                SELECT code FROM (VALUES
                    ${MJE_CLASSIFICATION_INTERCOMPANY_VALUES}
                ) v(code)
            ),
            base AS (
                ${baseDatasetSql}
            ),
            line_flags AS (
                SELECT
                    b.*,
                    EXISTS (
                        SELECT 1
                        FROM intercompany_accounts i
                        WHERE i.code = b.nat_digits
                    ) AS is_intercompany_line
                FROM base b
            ),
            header_company_metrics AS (
                SELECT
                    header_id,
                    company_key,
                    COUNT(DISTINCT acct_category) AS company_cat_cnt
                FROM line_flags
                GROUP BY header_id, company_key
            ),
            dc_sets AS (
                SELECT
                    header_id,
                    ARRAY_AGG(DISTINCT acct_category ORDER BY acct_category) FILTER (WHERE dr_amt > 0) AS dr_cat_set,
                    ARRAY_AGG(DISTINCT acct_category ORDER BY acct_category) FILTER (WHERE cr_amt < 0) AS cr_cat_set
                FROM line_flags
                GROUP BY header_id
            ),
            header_metrics AS (
                SELECT
                    lf.header_id,
                    MIN(lf.ledger_based_region) AS ledger_based_region,
                    COUNT(*) FILTER (WHERE lf.acct_category <> '8') AS non_stat_line_cnt,
                    BOOL_OR(lf.is_intercompany_line) AS has_intercompany,
                    BOOL_OR(lf.acct_category = '4') AS has_cat_4,
                    BOOL_OR(lf.acct_category IN ('5', '6', '7')) AS has_cat_5_6_7,
                    COUNT(DISTINCT lf.company_key) AS company_cnt,
                    MIN(hcm.company_cat_cnt) AS min_company_cat_cnt,
                    MAX(hcm.company_cat_cnt) AS max_company_cat_cnt,
                    COALESCE(ds.dr_cat_set, ARRAY[]::text[]) AS dr_cat_set,
                    COALESCE(ds.cr_cat_set, ARRAY[]::text[]) AS cr_cat_set
                FROM line_flags lf
                JOIN header_company_metrics hcm
                  ON hcm.header_id = lf.header_id
                 AND hcm.company_key = lf.company_key
                LEFT JOIN dc_sets ds
                  ON ds.header_id = lf.header_id
                GROUP BY lf.header_id, ds.dr_cat_set, ds.cr_cat_set
            ),
            classified AS (
                SELECT
                    header_id,
                    ledger_based_region,
                    CASE
                        WHEN non_stat_line_cnt = 0 THEN 'STAT Journal'
                        WHEN has_intercompany THEN 'Intercompany Journal'
                        WHEN company_cnt = 1 AND max_company_cat_cnt = 1 THEN 'Reclass'
                        WHEN (
                            (company_cnt > 1 AND min_company_cat_cnt = 1 AND max_company_cat_cnt = 1)
                            OR (company_cnt = 1 AND max_company_cat_cnt > 1)
                        )
                        AND CARDINALITY(dr_cat_set) > 0
                        AND CARDINALITY(cr_cat_set) > 0
                        AND dr_cat_set = cr_cat_set
                        THEN 'Bulk Reclass'
                        WHEN has_cat_4 THEN 'Manual Revenue Journal'
                        WHEN has_cat_5_6_7 THEN 'Manual Expense Journal'
                        ELSE 'Balance Sheet adjustment'
                    END AS bucket
                FROM header_metrics
            )
        `;
    }

    private buildMJEReclassBucketDrilldownCondition(clause: string, bucketParamIdx: number): string {
        const ctes = this.buildMJEReclassBucketClassificationCTEs(
            this.buildMJEReclassBucketClassificationBaseDatasetSql(clause)
        );
        return `
            m.journal_entry_header_identifier IN (
                WITH ${ctes}
                SELECT header_id
                FROM classified
                WHERE bucket = $${bucketParamIdx}
            )
        `;
    }

    /**
     * Build a dynamic WHERE clause from the filter object.
     * Supports multi-select: comma-separated values become IN (...) clauses.
     *
     * @param options.excludeDollarBucket - When true, skip the dollarBucket filter in WHERE
     *   so the caller can apply it as a HAVING clause on aggregated data instead.
     */
    private buildWhereClause(
        filters: MJEFilters,
        options?: { excludeDollarBucket?: boolean },
    ): { clause: string; params: any[] } {
        const conditions: string[] = [];
        const params: any[] = [];
        let idx = 1;

        // Global hard filter: only include Primary Ledger and ATM Consol Hybrid data
        conditions.push(`ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')`);

        if (filters.dateFrom) {
            conditions.push(`${POSTED_DATE_EXPR} >= $${idx}`);
            params.push(filters.dateFrom);
            idx++;
        }
        if (filters.dateTo) {
            conditions.push(`${POSTED_DATE_EXPR} <= $${idx}`);
            params.push(filters.dateTo);
            idx++;
        }

        // Helper to add a multi-value filter condition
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

        // Reverse-map display region names to DB values before filtering
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const dbRegionFilter = filters.region
            ? this.splitMulti(filters.region).map(r => this.unmapRegion(r, rSource)).join('|')
            : undefined;

        addMultiFilter(dbRegionFilter, rCol);
        addMultiFilter(filters.entryType, 'general_ledger_account_type_name');
        addMultiFilter(filters.currency, 'transaction_currency_code');
        addMultiFilter(filters.account, 'natural_account_level_4_name');
        addMultiFilter(filters.hfmProduct, 'hfm_product_revenue_short_name');
        addMultiFilter(filters.ledgerName, 'ledger_name');
        addMultiFilter(filters.ledgerType, 'ledger_type');
        addMultiFilter(filters.department, 'department_level_4_name');
        addMultiFilter(filters.companyName, 'company_name');

        // Ledger-based region filter — maps ledger_name via ledger_region_map table
        if (filters.ledgerBasedRegion) {
            const vals = this.splitMulti(filters.ledgerBasedRegion);
            if (vals.length === 1) {
                conditions.push(`ledger_name IN (SELECT ledger_code FROM ledger_region_map WHERE region = $${idx})`);
                params.push(vals[0]);
                idx++;
            } else if (vals.length > 1) {
                const placeholders = vals.map((_, i) => `$${idx + i}`).join(', ');
                conditions.push(`ledger_name IN (SELECT ledger_code FROM ledger_region_map WHERE region IN (${placeholders}))`);
                params.push(...vals);
                idx += vals.length;
            }
        }

        // HR department filter — uses subquery against employee_hierarchy
        // Special cases:
        //   "(No Poster)" → entries where COALESCED_QLID IS NULL (no user ID at all)
        //   "Unknown"     → entries where user ID exists but is NOT in employee_hierarchy
        if (filters.hrDepartment) {
            const vals = this.splitMulti(filters.hrDepartment);
            const hasNoPoster = vals.includes('(No Poster)');
            const hasUnknownDept = vals.includes('Unknown');
            const deptVals = vals.filter(v => v !== '(No Poster)' && v !== 'Unknown');

            // Build the parts of a compound OR condition
            const orParts: string[] = [];

            // Real department names → user ID in employee_hierarchy with matching hr_department
            if (deptVals.length === 1) {
                orParts.push(`UPPER(${COALESCED_QLID}) IN (SELECT UPPER(quicklook_id) FROM employee_hierarchy WHERE hr_department = $${idx})`);
                params.push(deptVals[0]);
                idx++;
            } else if (deptVals.length > 1) {
                const placeholders = deptVals.map((_, i) => `$${idx + i}`).join(', ');
                orParts.push(`UPPER(${COALESCED_QLID}) IN (SELECT UPPER(quicklook_id) FROM employee_hierarchy WHERE hr_department IN (${placeholders}))`);
                params.push(...deptVals);
                idx += deptVals.length;
            }

            // "Unknown" → user ID exists but is NOT in employee_hierarchy at all
            if (hasUnknownDept) {
                orParts.push(`(${COALESCED_QLID} IS NOT NULL AND UPPER(${COALESCED_QLID}) NOT IN (SELECT UPPER(quicklook_id) FROM employee_hierarchy))`);
            }

            // "(No Poster)" → truly NULL user ID
            if (hasNoPoster) {
                orParts.push(`${COALESCED_QLID} IS NULL`);
            }

            if (orParts.length === 1) {
                conditions.push(orParts[0]!);
            } else if (orParts.length > 1) {
                conditions.push(`(${orParts.join(' OR ')})`);
            }
        }

        // userId (qlid) filter — uses COALESCED_QLID for consistency with aggregation
        // Special case: "(Unknown)" filters for entries with NULL user ID
        if (filters.userId) {
            const vals = this.splitMulti(filters.userId);
            // Check for "(Unknown)" special value
            const hasUnknown = vals.includes('(Unknown)');
            const knownVals = vals.filter(v => v !== '(Unknown)');

            if (hasUnknown && knownVals.length === 0) {
                // Only "(Unknown)" — filter for NULL user ID
                conditions.push(`${COALESCED_QLID} IS NULL`);
            } else if (hasUnknown && knownVals.length > 0) {
                // Mixed: "(Unknown)" + known user IDs
                if (knownVals.length === 1) {
                    conditions.push(`(${COALESCED_QLID} = $${idx} OR ${COALESCED_QLID} IS NULL)`);
                    params.push(knownVals[0]);
                    idx++;
                } else {
                    const placeholders = knownVals.map((_, i) => `$${idx + i}`).join(', ');
                    conditions.push(`(${COALESCED_QLID} IN (${placeholders}) OR ${COALESCED_QLID} IS NULL)`);
                    params.push(...knownVals);
                    idx += knownVals.length;
                }
            } else if (knownVals.length === 1) {
                conditions.push(`${COALESCED_QLID} = $${idx}`);
                params.push(knownVals[0]);
                idx++;
            } else if (knownVals.length > 1) {
                const placeholders = knownVals.map((_, i) => `$${idx + i}`).join(', ');
                conditions.push(`${COALESCED_QLID} IN (${placeholders})`);
                params.push(...knownVals);
                idx += knownVals.length;
            }
        }

        // Period filter (integer YYYYMM)
        // When period is specified it already encodes the calendar year-month,
        // so we skip the year filter to avoid fiscal-year ≠ calendar-year conflicts.
        const hasPeriodFilter = !!filters.period && this.splitMulti(filters.period).length > 0;

        if (hasPeriodFilter) {
            const vals = this.splitMulti(filters.period!);
            const intVals = vals.map(v => parseInt(v, 10)).filter(v => !isNaN(v));
            if (intVals.length === 1) {
                conditions.push(`accounting_period_year_month = $${idx}`);
                params.push(intVals[0]);
                idx++;
            } else if (intVals.length > 1) {
                const placeholders = intVals.map((_, i) => `$${idx + i}`).join(', ');
                conditions.push(`accounting_period_year_month IN (${placeholders})`);
                params.push(...intVals);
                idx += intVals.length;
            }
        } else if (filters.year) {
            // Year filter (integer YYYY) — only applied when no specific periods are selected.
            // This avoids conflicts where accounting_year (fiscal) differs from the
            // calendar year embedded in accounting_period_year_month (YYYYMM).
            const vals = this.splitMulti(filters.year);
            const intVals = vals.map(v => parseInt(v, 10)).filter(v => !isNaN(v));
            if (intVals.length === 1) {
                conditions.push(`accounting_year = $${idx}`);
                params.push(intVals[0]);
                idx++;
            } else if (intVals.length > 1) {
                const placeholders = intVals.map((_, i) => `$${idx + i}`).join(', ');
                conditions.push(`accounting_year IN (${placeholders})`);
                params.push(...intVals);
                idx += intVals.length;
            }
        }

        // Dollar bucket filter — maps label to ABS(net_usd) range
        // Skipped when excludeDollarBucket is set (caller handles it as HAVING).
        if (filters.dollarBucket && !options?.excludeDollarBucket) {
            const range = BUCKET_RANGES[filters.dollarBucket];
            if (range) {
                const absExpr = `ABS(COALESCE(journal_entry_net_amount_usd, 0))`;
                conditions.push(`${absExpr} >= $${idx}`);
                params.push(range[0]);
                idx++;
                if (range[1] !== null) {
                    conditions.push(`${absExpr} < $${idx}`);
                    params.push(range[1]);
                    idx++;
                }
            }
        }

        // Reversal entry filter (based on is_reversal computed column)
        if (filters.includeReversals === 'exclude' || filters.includeReversals === 'false') {
            conditions.push(`(is_reversal IS NOT TRUE)`);
        } else if (filters.includeReversals === 'only') {
            conditions.push(`(is_reversal IS TRUE)`);
        }

        const clause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        return { clause, params };
    }
    /** Connector word after existing WHERE */
    private andWhere(clause: string): string {
        return clause ? 'AND' : 'WHERE';
    }
    // -------------------------------------------------------------------
    // KPIs
    // -------------------------------------------------------------------

    async getKPIs(filters: MJEFilters, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);

        const sql = `
            SELECT
                ${ENTRY_COUNT} AS total_journals,
                ${SUM_USD_ABS} AS total_usd_volume,
                COUNT(DISTINCT ${COALESCED_QLID})::int AS unique_users,
                COUNT(DISTINCT ${rCol})::int AS unique_regions,
                COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts,
                COUNT(DISTINCT general_ledger_account_type_name)::int AS unique_entry_types,
                COUNT(DISTINCT transaction_currency_code)::int AS unique_currencies,
                ${SUM_DEBIT_USD} AS total_debits_usd,
                ${SUM_CREDIT_USD} AS total_credits_usd
            FROM ${TABLE}
            ${clause}
        `;

        const result = await this.queryCachedFull(sql, params);
        const row = result.rows[0];
        return {
            ...row,
            total_journals: Number(row.total_journals),
            total_usd_volume: Number(row.total_usd_volume),
            unique_users: Number(row.unique_users),
            unique_regions: Number(row.unique_regions),
            unique_accounts: Number(row.unique_accounts),
            unique_entry_types: Number(row.unique_entry_types),
            unique_currencies: Number(row.unique_currencies),
            total_debits_usd: Number(row.total_debits_usd),
            total_credits_usd: Number(row.total_credits_usd),
        };
    }
    async getKPIsByPeriod(filters: MJEFilters, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                accounting_period_year_month AS period,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume,
                COUNT(DISTINCT ${COALESCED_QLID})::int AS unique_users,
                COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts
            FROM ${TABLE}
            ${clause}
            GROUP BY accounting_period_year_month
            ORDER BY accounting_period_year_month
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // Account-Level Analysis
    // -------------------------------------------------------------------

    async getTopAccounts(filters: MJEFilters, limit = 20, metric: 'count' | 'volume' = 'count', granularity: Granularity = 'header', accountLevel: 3 | 4 | 5 = 4) {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const orderCol = metric === 'volume' ? 'usd_volume' : 'journal_count';
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);

        const acctColumn = `natural_account_level_${accountLevel}_name`;

        const sql = `
            SELECT
                ${acctColumn} AS account,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume,
                ${SUM_DEBIT_USD} AS total_debits,
                ${SUM_CREDIT_USD} AS total_credits,
                COUNT(DISTINCT ${COALESCED_QLID})::int AS unique_users,
                COUNT(DISTINCT ${rCol})::int AS unique_regions
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${acctColumn} IS NOT NULL
            GROUP BY ${acctColumn}
            ORDER BY ${orderCol} DESC
            LIMIT ${limit}
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    async getAccountTrends(filters: MJEFilters, groupBy: 'day' | 'week' | 'month' = 'week', granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const truncExpr = `DATE_TRUNC('${groupBy}', gl_posted_date_utc)`;

        const sql = `
            SELECT
                ${truncExpr}::date AS period,
                natural_account_level_4_name AS account,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} natural_account_level_4_name IS NOT NULL AND gl_posted_date_utc IS NOT NULL
            GROUP BY ${truncExpr}, natural_account_level_4_name
            ORDER BY period, journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // Region Breakdown
    // -------------------------------------------------------------------

    async getRegionBreakdown(filters: MJEFilters, granularity: Granularity = 'header') {
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                ${rCol} AS region,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume,
                COUNT(DISTINCT ${COALESCED_QLID})::int AS unique_users,
                COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts,
                COUNT(DISTINCT general_ledger_account_type_name)::int AS unique_entry_types
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${rCol} IS NOT NULL
            GROUP BY ${rCol}
            ORDER BY journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((r: any) => ({ ...r, region: this.mapRegion(r.region, rSource) }));
    }

    async getMJEReclassBucketClassification(filters: MJEFilters): Promise<MJEReclassBucketClassificationResult> {
        const { clause, params } = this.buildWhereClause(filters, { excludeDollarBucket: true });
        const ctes = this.buildMJEReclassBucketClassificationCTEs(
            this.buildMJEReclassBucketClassificationBaseDatasetSql(clause)
        );

        const bucketSql = `
            WITH ${ctes}
            SELECT
                ${this.buildMJEReclassBucketSequenceCase('bucket')} AS seq,
                bucket,
                    COUNT(*)::int AS header_count
                FROM classified
            GROUP BY bucket
            ORDER BY seq
        `;

        const validationSql = `
            WITH ${ctes},
            universe AS (
                SELECT COUNT(DISTINCT header_id)::int AS total_headers
                FROM base
            ),
            bucket_total AS (
                SELECT COUNT(*)::int AS sum_bucket_headers
                FROM classified
            )
            SELECT
                u.total_headers,
                b.sum_bucket_headers,
                (u.total_headers - b.sum_bucket_headers)::int AS delta
            FROM universe u
            CROSS JOIN bucket_total b
        `;

        const [bucketResult, validationResult] = await Promise.all([
            this.queryCachedFull(bucketSql, params),
            this.queryCachedFull(validationSql, params),
        ]);

        const countsByBucket = new Map<string, number>(
            bucketResult.rows.map((row: any) => [String(row.bucket), Number(row.header_count)])
        );

        const buckets: MJEReclassBucketClassificationRow[] = Object.entries(MJE_CLASSIFICATION_BUCKET_SEQ)
            .sort((a, b) => a[1] - b[1])
            .map(([bucket, seq]) => ({
                seq,
                bucket,
                header_count: countsByBucket.get(bucket) ?? 0,
            }));

        const validationRow = validationResult.rows[0];
        const validation: MJEReclassBucketClassificationValidation = {
            total_headers: Number(validationRow?.total_headers ?? 0),
            sum_bucket_headers: Number(validationRow?.sum_bucket_headers ?? 0),
            delta: Number(validationRow?.delta ?? 0),
        };

        return { buckets, validation };
    }

    async getRegionByEntryType(filters: MJEFilters, granularity: Granularity = 'header') {
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                ${rCol} AS region,
                general_ledger_account_type_name AS entry_type,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${rCol} IS NOT NULL AND general_ledger_account_type_name IS NOT NULL
            GROUP BY ${rCol}, general_ledger_account_type_name
            ORDER BY region, journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((r: any) => ({ ...r, region: this.mapRegion(r.region, rSource) }));
    }
    /**
     * Get region journal counts broken down by period AND entry type for multi-period comparison.
     * Returns data for the configured number of comparison periods, allowing side-by-side
     * stacked bar comparisons per region (grouped by period, stacked by entry type).
     *
     * @param filters - MJE filters (note: period filter is IGNORED to enable comparison)
     * @param granularity - header | line | batch
     * @param comparisonPeriods - number of periods to compare (default: 3)
     */
    async getRegionByPeriodComparison(
        filters: MJEFilters,
        granularity: Granularity = 'header',
        comparisonPeriods: number = 3
    ) {
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);

        // If the user specified periods (e.g. via 6m toggle or manual filter), show all of them.
        // Otherwise, limit to the latest `comparisonPeriods` (default 3) so 'All Data' isn't unreadable.
        const limitClause = filters.period ? '' : `LIMIT ${comparisonPeriods}`;

        // Get the matching periods first
        const periodsSql = `
            SELECT DISTINCT accounting_period_year_month AS period
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${rCol} IS NOT NULL
            ORDER BY accounting_period_year_month DESC
            ${limitClause}
        `;
        const periodsResult = await this.queryCachedFull(periodsSql, params);
        const targetPeriods = periodsResult.rows.map((r: any) => r.period);

        if (targetPeriods.length === 0) {
            return { periods: [], data: [] };
        }

        // Build the data query for EXACTLY these target periods (reusing params)
        const paramOffset = params.length + 1;
        const periodPlaceholders = targetPeriods.map((_: any, i: number) => `$${paramOffset + i}`).join(', ');

        // Entry-type level breakdown (for stacked bars)
        const sql = `
            SELECT
                ${rCol} AS region,
                accounting_period_year_month AS period,
                general_ledger_account_type_name AS entry_type,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${rCol} IS NOT NULL
            AND general_ledger_account_type_name IS NOT NULL
            AND accounting_period_year_month IN (${periodPlaceholders})
            GROUP BY ${rCol}, accounting_period_year_month, general_ledger_account_type_name
            ORDER BY region, accounting_period_year_month, journal_count DESC
        `;

        // Region+period totals (no entry_type split — avoids double-counting headers
        // that span multiple entry types when the frontend sums up for MoM display)
        const totalsSql = `
            SELECT
                ${rCol} AS region,
                accounting_period_year_month AS period,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${rCol} IS NOT NULL
            AND accounting_period_year_month IN (${periodPlaceholders})
            GROUP BY ${rCol}, accounting_period_year_month
            ORDER BY region, accounting_period_year_month
        `;

        const allParams = [...params, ...targetPeriods];
        const [result, totalsResult] = await Promise.all([
            this.queryCachedFull(sql, allParams),
            this.queryCachedFull(totalsSql, allParams),
        ]);
        return {
            periods: targetPeriods.sort((a: number, b: number) => a - b),
            data: result.rows.map((r: any) => ({
                region: this.mapRegion(r.region, rSource),
                period: Number(r.period),
                entry_type: r.entry_type,
                journal_count: Number(r.journal_count),
                usd_volume: Number(r.usd_volume),
            })),
            totals: totalsResult.rows.map((r: any) => ({
                region: this.mapRegion(r.region, rSource),
                period: Number(r.period),
                journal_count: Number(r.journal_count),
                usd_volume: Number(r.usd_volume),
            })),
        };
    }
    // -------------------------------------------------------------------
    // User Activity
    // -------------------------------------------------------------------

    /**
     * Returns user activity aggregation.
     * Includes ALL known users' batches PLUS an "(Unknown)" row for batches
     * where BOTH journal_entry_created_by_quicklook_id AND poster_id are NULL
     * (so that the sum matches the KPI total).
     *
     * Uses COALESCE(journal_entry_created_by_quicklook_id, poster_id) for consistency
     * with the detail view join logic.
     *
     * @param filters - Applied MJE filters
     * @param limit - Max known users to return (0 = no limit). Does not affect "(Unknown)".
     * @param granularity - batch | header | line
     */
    async getUserActivity(filters: MJEFilters, limit = 0, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const USER_ID = this.userIdExpr(granularity);
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);

        // Limit clause only for the known users CTE (0 = no limit)
        const limitClause = limit > 0 ? `LIMIT ${limit}` : '';

        const sql = `
            WITH known_users AS (
                SELECT
                    ${USER_ID} AS user_id,
                    ${ENTRY_COUNT} AS journal_count,
                    ${SUM_USD_ABS} AS usd_volume,
                    COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts,
                    COUNT(DISTINCT ${rCol})::int AS unique_regions,
                    COUNT(DISTINCT general_ledger_account_type_name)::int AS unique_entry_types,
                    COUNT(DISTINCT accounting_period_year_month)::int AS active_periods
                FROM ${TABLE}
                ${clause}
                ${this.andWhere(clause)} ${USER_ID} IS NOT NULL
                GROUP BY ${USER_ID}
                ORDER BY journal_count DESC
                ${limitClause}
            ),
            unknown_users AS (
                SELECT
                    '(Unknown)' AS user_id,
                    ${ENTRY_COUNT} AS journal_count,
                    ${SUM_USD_ABS} AS usd_volume,
                    COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts,
                    COUNT(DISTINCT ${rCol})::int AS unique_regions,
                    COUNT(DISTINCT general_ledger_account_type_name)::int AS unique_entry_types,
                    COUNT(DISTINCT accounting_period_year_month)::int AS active_periods
                FROM ${TABLE}
                ${clause}
                ${this.andWhere(clause)} ${USER_ID} IS NULL
            ),
            user_agg AS (
                SELECT * FROM known_users
                UNION ALL
                SELECT * FROM unknown_users WHERE journal_count > 0
            )
            SELECT
                ua.*,
                CASE WHEN ua.user_id = '(Unknown)' THEN '(Unknown Poster)' ELSE eh.employee_name END AS employee_name,
                eh.employee_type,
                eh.hr_department,
                eh.manager_level_03
            FROM user_agg ua
            LEFT JOIN employee_hierarchy eh ON UPPER(ua.user_id) = UPPER(eh.quicklook_id)
            ORDER BY ua.journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    async getUserTrends(filters: MJEFilters, groupBy: 'day' | 'week' | 'month' = 'week', limit = 10, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const USER_ID = this.userIdExpr(granularity);
        const truncExpr = `DATE_TRUNC('${groupBy}', gl_posted_date_utc)`;

        const sql = `
            WITH top_users AS (
                SELECT ${USER_ID} AS user_id, ${ENTRY_COUNT} AS cnt
                FROM ${TABLE}
                ${clause}
                ${this.andWhere(clause)} ${USER_ID} IS NOT NULL
                GROUP BY ${USER_ID}
                ORDER BY cnt DESC
                LIMIT ${limit}
            ),
            trend_agg AS (
                SELECT
                    ${truncExpr}::date AS period,
                    ${USER_ID} AS user_id,
                    ${ENTRY_COUNT} AS journal_count,
                    ${SUM_USD_ABS} AS usd_volume
                FROM ${TABLE}
                ${clause}
                ${this.andWhere(clause)} ${USER_ID} IN (SELECT user_id FROM top_users)
                    AND gl_posted_date_utc IS NOT NULL
                GROUP BY ${truncExpr}, ${USER_ID}
            )
            SELECT
                ta.period,
                ta.user_id,
                ta.journal_count,
                ta.usd_volume,
                eh.employee_name,
                eh.employee_type,
                eh.hr_department,
                eh.manager_level_03
            FROM trend_agg ta
            LEFT JOIN employee_hierarchy eh ON UPPER(ta.user_id) = UPPER(eh.quicklook_id)
            ORDER BY ta.period, ta.journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // HR Department Breakdown (Activity by Department)
    // Groups batches by the poster's hr_department from employee_hierarchy.
    // Users with a QLID not in employee_hierarchy are labeled "Unknown".
    // Uses COALESCE(journal_entry_created_by_quicklook_id, poster_id) for
    // consistency with the detail-view join logic.
    // -------------------------------------------------------------------

    async getHRDepartmentBreakdown(filters: MJEFilters, limit = 30, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const USER_ID = this.userIdExpr(granularity);
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource, 'm.');

        const sql = `
            SELECT
                COALESCE(eh.hr_department, 'Unknown') AS department,
                COUNT(DISTINCT ${USER_ID})::int AS user_count,
                ${ENTRY_COUNT} AS total_journals,
                ${SUM_USD_ABS} AS total_usd_volume,
                COUNT(DISTINCT m.natural_account_level_4_name)::int AS unique_accounts,
                COUNT(DISTINCT ${rCol})::int AS unique_regions,
                COUNT(DISTINCT m.accounting_period_year_month)::int AS active_periods
            FROM ${TABLE} m
            LEFT JOIN employee_hierarchy eh ON UPPER(${USER_ID}) = UPPER(eh.quicklook_id)
            ${clause}
            GROUP BY COALESCE(eh.hr_department, 'Unknown')
            ORDER BY total_journals DESC
            LIMIT ${limit}
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((row: any) => ({
            department: row.department,
            user_count: Number(row.user_count),
            total_journals: Number(row.total_journals),
            total_usd_volume: Number(row.total_usd_volume),
            unique_accounts: Number(row.unique_accounts),
            unique_regions: Number(row.unique_regions),
            active_periods: Number(row.active_periods),
        }));
    }
    /**
     * Fetch raw MJE rows for drilldown view with offset-based pagination.
     * 
     * @param filters - Standard MJE filters
     * @param drilldownField - The dimension being drilled into (e.g., 'region', 'account')
     * @param drilldownValue - The value clicked (e.g., 'AMERICAS')
     * @param cursor - Row offset to start from (null/0 for first page). Passing 0 or
     *   null also triggers a total-count query so the caller can compute total pages.
     * @param limit - Number of rows to return (default 1000; callers should clamp this)
     * @param granularity - 'header' groups by header name; 'line' shows raw rows
     */
    async getDrilldownData(
        filters: MJEFilters,
        drilldownField?: string,
        drilldownValue?: string,
        cursor?: number | null,
        limit = 1000,
        granularity: Granularity = 'header'
    ): Promise<DrilldownResult> {
        // For header/batch-level drilldowns, exclude dollarBucket from WHERE so we can
        // apply it as HAVING on the aggregated SUM (matching getDollarThresholdByRegion).
        const needHavingBucket = granularity !== 'line' && !!filters.dollarBucket;
        const { clause, params } = this.buildWhereClause(filters, { excludeDollarBucket: needHavingBucket });
        let paramIdx = params.length + 1;
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource, 'm.');

        const conditions: string[] = [];

        // Apply drilldownField/Value filter for 'manager' which requires the eh JOIN.
        // All other dimensions are encoded as standard filters (via buildWhereClause above).
        if (drilldownField === 'manager' && drilldownValue) {
            const column = DRILLDOWN_FIELD_MAP['manager'];
            conditions.push(`${column} = $${paramIdx}`);
            params.push(drilldownValue);
            paramIdx++;
        }
        if (drilldownField === 'mjeReclassBucket' && drilldownValue) {
            conditions.push(this.buildMJEReclassBucketDrilldownCondition(clause, paramIdx));
            params.push(drilldownValue);
            paramIdx++;
        }

        // Always JOIN employee_hierarchy to resolve poster name.
        // Prefers journal_entry_created_by_quicklook_id, falls back to poster_id.
        // Uses UPPER() for case-insensitive matching.
        const joinClause = `LEFT JOIN employee_hierarchy eh
            ON UPPER(COALESCE(m.journal_entry_created_by_quicklook_id, m.${QLID_COLUMN})) = UPPER(eh.quicklook_id)
        LEFT JOIN LATERAL (
            SELECT
                CASE
                    WHEN NOT EXISTS (
                        SELECT 1 FROM journal_audit_actions jaa0
                        WHERE jaa0.batch_name = m.journal_entry_batch_name
                    ) THEN -1
                    ELSE COUNT(DISTINCT sub.user_id)::int
                END AS approver_count,
                STRING_AGG(sub.user_name, ' \u2192 ' ORDER BY sub.rn) AS approver_names
            FROM (
                SELECT DISTINCT ON (jaa.user_id)
                    jaa.user_id, jaa.user_name, jaa.action_date,
                    ROW_NUMBER() OVER (ORDER BY jaa.action_date) AS rn
                FROM journal_audit_actions jaa
                WHERE jaa.batch_name = m.journal_entry_batch_name
                  AND jaa.action = 'APPROVED'
                ORDER BY jaa.user_id, jaa.action_date
            ) sub
        ) appr ON true`;

        if (granularity === 'header' || granularity === 'batch') {
            // Grouped drilldown: aggregate amounts by header_identifier or batch_name
            const groupByCol = granularity === 'batch'
                ? 'm.journal_entry_batch_name'
                : 'm.journal_entry_header_identifier, m.journal_entry_header_name';

            // Build final WHERE clause
            let whereClause = clause;
            if (conditions.length > 0) {
                whereClause = clause
                    ? `${clause} AND ${conditions.join(' AND ')}`
                    : `WHERE ${conditions.join(' AND ')}`;
            }

            // Build HAVING clause for dollar bucket on aggregated total.
            // This mirrors getDollarThresholdByRegion which buckets on SUM, not per-line.
            // Uses dollarBucketColumn to match the same column logic used by the chart.
            let havingClause = '';
            if (needHavingBucket) {
                const thresholdCol = filters.dollarBucketColumn || 'net';
                const { having, params: havingParams } = this.buildDollarBucketHaving(filters.dollarBucket, paramIdx, thresholdCol);
                havingClause = having;
                params.push(...havingParams);
                paramIdx += havingParams.length;
            }

            // Only compute the (relatively expensive) total count on the first page —
            // it doesn't change across subsequent pages for the same filters, and the
            // frontend caches it client-side to avoid recomputing on every page turn.
            const needTotalCount = !cursor;

            const sql = `
                SELECT
                    MIN(m.id) AS id,
                    ${granularity === 'batch'
                        ? `COALESCE(m.journal_entry_batch_name, '') AS journal_entry_batch_name,`
                        : `m.journal_entry_header_identifier,
                    COALESCE(m.journal_entry_header_name, '') AS journal_entry_header_name,`}
                    COALESCE(
                        (array_agg(DISTINCT COALESCE(m.journal_entry_created_by_quicklook_id, m.${QLID_COLUMN}, '')) FILTER (WHERE COALESCE(m.journal_entry_created_by_quicklook_id, m.${QLID_COLUMN}, '') != ''))[1],
                        ''
                    ) AS poster_id,
                    COALESCE(
                        (array_agg(DISTINCT COALESCE(eh.employee_name, '')) FILTER (WHERE COALESCE(eh.employee_name, '') != ''))[1],
                        ''
                    ) AS poster_name,
                    MAX(m.gl_posted_date_utc)::text AS gl_posted_date_utc,
                    (array_agg(m.accounting_period_year_month ORDER BY m.accounting_period_year_month DESC))[1] AS accounting_period_year_month,
                    (array_agg(DISTINCT ${rCol}) FILTER (WHERE ${rCol} IS NOT NULL))[1] AS region,
                    (array_agg(DISTINCT m.general_ledger_account_type_name) FILTER (WHERE m.general_ledger_account_type_name IS NOT NULL))[1] AS entry_type,
                    (array_agg(DISTINCT m.natural_account_level_4_name) FILTER (WHERE m.natural_account_level_4_name IS NOT NULL))[1] AS account,
                    (array_agg(DISTINCT m.ledger_name) FILTER (WHERE m.ledger_name IS NOT NULL))[1] AS ledger_name,
                    (array_agg(DISTINCT m.company_name) FILTER (WHERE m.company_name IS NOT NULL))[1] AS company,
                    (array_agg(DISTINCT m.company_code) FILTER (WHERE m.company_code IS NOT NULL))[1] AS company_code,
                    (array_agg(DISTINCT m.department_code) FILTER (WHERE m.department_code IS NOT NULL))[1] AS department_code,
                    (array_agg(DISTINCT m.natural_account_code) FILTER (WHERE m.natural_account_code IS NOT NULL))[1] AS natural_account_code,
                    (array_agg(DISTINCT m.analysis_code) FILTER (WHERE m.analysis_code IS NOT NULL))[1] AS analysis_code,
                    (array_agg(DISTINCT m.industry_code) FILTER (WHERE m.industry_code IS NOT NULL))[1] AS industry_code,
                    (array_agg(DISTINCT m.geography_code) FILTER (WHERE m.geography_code IS NOT NULL))[1] AS geography_code,
                    (array_agg(DISTINCT m.intercompany_code) FILTER (WHERE m.intercompany_code IS NOT NULL))[1] AS intercompany_code,
                    (array_agg(DISTINCT m.business_segment_code) FILTER (WHERE m.business_segment_code IS NOT NULL))[1] AS business_segment_code,
                    (array_agg(DISTINCT m.future2_code) FILTER (WHERE m.future2_code IS NOT NULL))[1] AS future2_code,
                    (array_agg(DISTINCT m.hfm_product_revenue_short_name) FILTER (WHERE m.hfm_product_revenue_short_name IS NOT NULL))[1] AS hfm_product_revenue_short_name,
                    (array_agg(DISTINCT m.transaction_currency_code) FILTER (WHERE m.transaction_currency_code IS NOT NULL))[1] AS currency,
                    COALESCE(SUM(m.journal_entry_debit_amount_usd), 0) AS debit_usd,
                    COALESCE(SUM(m.journal_entry_credit_amount_usd), 0) AS credit_usd,
                    COALESCE(SUM(m.journal_entry_net_amount_usd), 0) AS net_usd,
                    COUNT(*)::int AS line_count,
                    COALESCE(MAX(appr.approver_count), -1) AS approver_count,
                    COALESCE(MAX(appr.approver_names), '') AS approver_names
                FROM ${TABLE} m
                ${joinClause}
                ${whereClause}
                GROUP BY ${groupByCol}
                ${havingClause}
                ORDER BY MIN(m.id) ASC
                LIMIT ${limit + 1}
                ${cursor != null ? `OFFSET ${cursor}` : ''}
            `;

            const [result, totalCount] = await Promise.all([
                this.queryCachedFull(sql, params),
                needTotalCount
                    ? this.getDrilldownCount(filters, drilldownField, drilldownValue, granularity)
                    : Promise.resolve(null),
            ]);
            const rows = result.rows.slice(0, limit);
            const hasMore = result.rows.length > limit;
            const nextCursorVal = hasMore ? (cursor ?? 0) + limit : null;

            const typedRows: DrilldownRow[] = rows.map((row: any) => ({
                id: Number(row.id),
                journal_entry_header_identifier: row.journal_entry_header_identifier != null ? String(row.journal_entry_header_identifier) : '',
                journal_entry_header_name: row.journal_entry_header_name || '',
                journal_entry_batch_name: row.journal_entry_batch_name || '',
                poster_id: row.poster_id || '',
                poster_name: row.poster_name || '',
                gl_posted_date_utc: row.gl_posted_date_utc || '',
                accounting_period_year_month: Number(row.accounting_period_year_month),
                region: this.mapRegionName(row.region || ''),
                entry_type: row.entry_type || '',
                account: row.account || '',
                ledger_name: row.ledger_name || '',
                company: row.company || '',
                company_code: row.company_code || '',
                department_code: row.department_code || '',
                natural_account_code: row.natural_account_code || '',
                analysis_code: row.analysis_code || '',
                industry_code: row.industry_code || '',
                geography_code: row.geography_code || '',
                intercompany_code: row.intercompany_code || '',
                business_segment_code: row.business_segment_code || '',
                future2_code: row.future2_code || '',
                hfm_product_revenue_short_name: row.hfm_product_revenue_short_name || '',
                currency: row.currency || '',
                debit_usd: Number(row.debit_usd),
                credit_usd: Number(row.credit_usd),
                net_usd: Number(row.net_usd),
                description: '',
                line_count: Number(row.line_count),
                approver_count: row.approver_count != null ? Number(row.approver_count) : -1,
                approver_names: row.approver_names || '',
            }));

            return {
                rows: typedRows,
                hasMore,
                nextCursor: nextCursorVal,
                totalEstimate: totalCount,
            };
        }

        // Line-level: raw rows with offset-based pagination (cursor = row offset,
        // consistent with the header/batch grouped queries above — this enables
        // jumping directly to an arbitrary page, not just sequential "next").
        // Build final WHERE clause
        let whereClause = clause;
        if (conditions.length > 0) {
            whereClause = clause
                ? `${clause} AND ${conditions.join(' AND ')}`
                : `WHERE ${conditions.join(' AND ')}`;
        }

        const offset = cursor ?? 0;
        const needTotalCountLine = !cursor;

        // Fetch limit + 1 to check if there are more rows
        const sql = `
            SELECT
                m.id,
                m.journal_entry_header_identifier,
                COALESCE(m.journal_entry_header_name, '') AS journal_entry_header_name,
                m.journal_entry_batch_name,
                COALESCE(m.journal_entry_created_by_quicklook_id, m.${QLID_COLUMN}, '') AS poster_id,
                COALESCE(eh.employee_name, '') AS poster_name,
                m.gl_posted_date_utc::text AS gl_posted_date_utc,
                m.accounting_period_year_month,
                ${rCol} AS region,
                m.general_ledger_account_type_name AS entry_type,
                m.natural_account_level_4_name AS account,
                m.ledger_name,
                m.company_name AS company,
                COALESCE(m.company_code, '') AS company_code,
                COALESCE(m.department_code, '') AS department_code,
                COALESCE(m.natural_account_code, '') AS natural_account_code,
                COALESCE(m.analysis_code, '') AS analysis_code,
                COALESCE(m.industry_code, '') AS industry_code,
                COALESCE(m.geography_code, '') AS geography_code,
                COALESCE(m.intercompany_code, '') AS intercompany_code,
                COALESCE(m.business_segment_code, '') AS business_segment_code,
                COALESCE(m.future2_code, '') AS future2_code,
                COALESCE(m.hfm_product_revenue_short_name, '') AS hfm_product_revenue_short_name,
                m.transaction_currency_code AS currency,
                COALESCE(m.journal_entry_debit_amount_usd, 0) AS debit_usd,
                COALESCE(m.journal_entry_credit_amount_usd, 0) AS credit_usd,
                COALESCE(m.journal_entry_net_amount_usd, 0) AS net_usd,
                m.journal_entry_line_description AS description,
                COALESCE(appr.approver_count, -1) AS approver_count,
                COALESCE(appr.approver_names, '') AS approver_names
            FROM ${TABLE} m
            ${joinClause}
            ${whereClause}
            ORDER BY m.id ASC
            LIMIT ${limit + 1}
            OFFSET ${offset}
        `;

        const [result, totalCountLine] = await Promise.all([
            this.queryCachedFull(sql, params),
            needTotalCountLine
                ? this.getDrilldownCount(filters, drilldownField, drilldownValue, granularity)
                : Promise.resolve(null),
        ]);
        const rows = result.rows.slice(0, limit);
        const hasMore = result.rows.length > limit;
        const nextCursor = hasMore ? offset + limit : null;

        // Type-cast the results
        const typedRows: DrilldownRow[] = rows.map((row: any) => ({
            id: Number(row.id),
            journal_entry_header_identifier: row.journal_entry_header_identifier || '',
            journal_entry_header_name: row.journal_entry_header_name || '',
            journal_entry_batch_name: row.journal_entry_batch_name || '',
            poster_id: row.poster_id || '',
            poster_name: row.poster_name || '',
            gl_posted_date_utc: row.gl_posted_date_utc || '',
            accounting_period_year_month: Number(row.accounting_period_year_month),
            region: this.mapRegionName(row.region || ''),
            entry_type: row.entry_type || '',
            account: row.account || '',
            ledger_name: row.ledger_name || '',
            company: row.company || '',
            company_code: row.company_code || '',
            department_code: row.department_code || '',
            natural_account_code: row.natural_account_code || '',
            analysis_code: row.analysis_code || '',
            industry_code: row.industry_code || '',
            geography_code: row.geography_code || '',
            intercompany_code: row.intercompany_code || '',
            business_segment_code: row.business_segment_code || '',
            future2_code: row.future2_code || '',
            hfm_product_revenue_short_name: row.hfm_product_revenue_short_name || '',
            currency: row.currency || '',
            debit_usd: Number(row.debit_usd),
            credit_usd: Number(row.credit_usd),
            net_usd: Number(row.net_usd),
            description: row.description || '',
            approver_count: row.approver_count != null ? Number(row.approver_count) : -1,
            approver_names: row.approver_names || '',
        }));

        return {
            rows: typedRows,
            hasMore,
            nextCursor,
            totalEstimate: totalCountLine,
        };
    }

    /**
     * Get the total matching row/group count for a drilldown query, independent
     * of pagination. Used by the frontend to compute "Page X of Y". Mirrors the
     * WHERE/HAVING/GROUP BY logic in getDrilldownData, but skips the poster-name
     * and approver-count joins since those are display-only and never affect
     * which rows/groups match.
     */
    private async getDrilldownCount(
        filters: MJEFilters,
        drilldownField?: string,
        drilldownValue?: string,
        granularity: Granularity = 'header'
    ): Promise<number> {
        const needHavingBucket = granularity !== 'line' && !!filters.dollarBucket;
        const { clause, params } = this.buildWhereClause(filters, { excludeDollarBucket: needHavingBucket });
        let paramIdx = params.length + 1;

        const conditions: string[] = [];
        if (drilldownField === 'manager' && drilldownValue) {
            const column = DRILLDOWN_FIELD_MAP['manager'];
            conditions.push(`${column} = $${paramIdx}`);
            params.push(drilldownValue);
            paramIdx++;
        }
        if (drilldownField === 'mjeReclassBucket' && drilldownValue) {
            conditions.push(this.buildMJEReclassBucketDrilldownCondition(clause, paramIdx));
            params.push(drilldownValue);
            paramIdx++;
        }

        let whereClause = clause;
        if (conditions.length > 0) {
            whereClause = clause
                ? `${clause} AND ${conditions.join(' AND ')}`
                : `WHERE ${conditions.join(' AND ')}`;
        }

        // Only the 'manager' drilldown filter references the employee_hierarchy
        // join (as `eh.manager_level_03`) — everything else filters on `m.` columns
        // directly, so we can skip the join (and the much pricier approver-count
        // LATERAL join) entirely for this count-only query.
        const joinClause = drilldownField === 'manager'
            ? `LEFT JOIN employee_hierarchy eh
                ON UPPER(COALESCE(m.journal_entry_created_by_quicklook_id, m.${QLID_COLUMN})) = UPPER(eh.quicklook_id)`
            : '';

        if (granularity === 'header' || granularity === 'batch') {
            const groupByCol = granularity === 'batch'
                ? 'm.journal_entry_batch_name'
                : 'm.journal_entry_header_identifier, m.journal_entry_header_name';

            let havingClause = '';
            if (needHavingBucket) {
                const thresholdCol = filters.dollarBucketColumn || 'net';
                const { having, params: havingParams } = this.buildDollarBucketHaving(filters.dollarBucket, paramIdx, thresholdCol);
                havingClause = having;
                params.push(...havingParams);
                paramIdx += havingParams.length;
            }

            const sql = `
                SELECT COUNT(*)::int AS total FROM (
                    SELECT 1
                    FROM ${TABLE} m
                    ${joinClause}
                    ${whereClause}
                    GROUP BY ${groupByCol}
                    ${havingClause}
                ) sub
            `;
            const result = await this.queryCachedFull(sql, params);
            return Number(result.rows[0]?.total ?? 0);
        }

        // Line-level: simple count of matching rows
        const sql = `
            SELECT COUNT(*)::int AS total
            FROM ${TABLE} m
            ${joinClause}
            ${whereClause}
        `;
        const result = await this.queryCachedFull(sql, params);
        return Number(result.rows[0]?.total ?? 0);
    }

    // -------------------------------------------------------------------
    // Entry Type Trends
    // -------------------------------------------------------------------

    async getEntryTypeTrends(filters: MJEFilters, groupBy: 'day' | 'week' | 'month' = 'week', granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const truncExpr = `DATE_TRUNC('${groupBy}', gl_posted_date_utc)`;

        const sql = `
            SELECT
                ${truncExpr}::date AS period,
                general_ledger_account_type_name AS entry_type,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} general_ledger_account_type_name IS NOT NULL AND gl_posted_date_utc IS NOT NULL
            GROUP BY ${truncExpr}, general_ledger_account_type_name
            ORDER BY period, entry_type
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // Region × Day Trends (heatmap data)
    // -------------------------------------------------------------------

    async getRegionDayTrends(filters: MJEFilters, groupBy: 'day' | 'week' | 'month' = 'day', granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const truncExpr = `DATE_TRUNC('${groupBy}', ${POSTED_DATE_EXPR})`;

        const sql = `
            SELECT
                ${truncExpr}::date AS period,
                ${rCol} AS region,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${rCol} IS NOT NULL AND ${POSTED_DATE_EXPR} IS NOT NULL
            GROUP BY ${truncExpr}, ${rCol}
            ORDER BY period, region
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((r: any) => ({ ...r, region: this.mapRegion(r.region, rSource) }));
    }
    // -------------------------------------------------------------------
    // HFM Product Breakdown
    // -------------------------------------------------------------------

    async getHFMProductBreakdown(filters: MJEFilters, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);

        const sql = `
            SELECT
                hfm_product_revenue_short_name AS hfm_product,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume,
                COUNT(DISTINCT ${QLID_COLUMN})::int AS unique_users,
                COUNT(DISTINCT ${rCol})::int AS unique_regions
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} hfm_product_revenue_short_name IS NOT NULL
            GROUP BY hfm_product_revenue_short_name
            ORDER BY journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // Currency Distribution
    // -------------------------------------------------------------------

    async getCurrencyDistribution(filters: MJEFilters, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                transaction_currency_code AS currency,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} transaction_currency_code IS NOT NULL
            GROUP BY transaction_currency_code
            ORDER BY journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // Department Breakdown (Department Level 4 Name)
    // -------------------------------------------------------------------

    async getDepartmentBreakdown(filters: MJEFilters, limit = 30, granularity: Granularity = 'header', departmentLevel: 3 | 4 | 5 = 4) {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);

        const deptColumn = `department_level_${departmentLevel}_name`;

        const sql = `
            SELECT
                ${deptColumn} AS department,
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume,
                COUNT(DISTINCT ${QLID_COLUMN})::int AS unique_users,
                COUNT(DISTINCT ${rCol})::int AS unique_regions
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${deptColumn} IS NOT NULL
            GROUP BY ${deptColumn}
            ORDER BY journal_count DESC
            LIMIT ${limit}
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // User × Company Trend
    // -------------------------------------------------------------------

    async getUserCompanyTrend(filters: MJEFilters, groupBy: 'day' | 'week' | 'month' = 'week', limit = 10, granularity: Granularity = 'header') {
        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);
        const USER_ID = this.userIdExpr(granularity);
        const truncExpr = `DATE_TRUNC('${groupBy}', gl_posted_date_utc)`;
        const aw = this.andWhere(clause);

        const sql = `
            WITH user_company_rank AS (
                SELECT
                    ${USER_ID} AS user_id,
                    company_name,
                    ${ENTRY_COUNT} AS total_journals
                FROM ${TABLE}
                ${clause}
                ${aw} ${USER_ID} IS NOT NULL AND company_name IS NOT NULL
                GROUP BY ${USER_ID}, company_name
                ORDER BY total_journals DESC
                LIMIT ${limit}
            ),
            trend_agg AS (
                SELECT
                    ${truncExpr}::date AS period,
                    ${USER_ID} AS user_id,
                    m.company_name,
                    ${ENTRY_COUNT} AS journal_count
                FROM ${TABLE} m
                ${clause ? clause + ' AND' : 'WHERE'}
                    ${USER_ID} || '||' || m.company_name IN (SELECT user_id || '||' || company_name FROM user_company_rank)
                    AND gl_posted_date_utc IS NOT NULL
                GROUP BY ${truncExpr}, ${USER_ID}, m.company_name
            )
            SELECT
                ta.period,
                ta.user_id,
                ta.company_name,
                ta.journal_count,
                eh.employee_name,
                eh.employee_type,
                eh.hr_department,
                eh.manager_level_03
            FROM trend_agg ta
            LEFT JOIN employee_hierarchy eh ON UPPER(ta.user_id) = UPPER(eh.quicklook_id)
            ORDER BY ta.period, ta.journal_count DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }
    // -------------------------------------------------------------------
    // Dollar Threshold by Region
    // -------------------------------------------------------------------

    async getDollarThresholdByRegion(
        filters: MJEFilters,
        granularity: Granularity = 'header',
        thresholdColumn: ThresholdColumn = 'net'
    ) {
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const { clause, params } = this.buildWhereClause(filters);
        const aw = this.andWhere(clause);

        // Build the column expression based on threshold column type
        const lineExpr = this.buildThresholdColumnExpr(thresholdColumn, false);
        const headerExpr = this.buildThresholdColumnExpr(thresholdColumn, true);

        // For header/batch level: group by header_identifier or batch_name to get per-entry total, then bucket
        // For line level: bucket each row individually
        let sql: string;
        if (granularity === 'line') {
            sql = `
            WITH line_amounts AS (
                SELECT
                    ${rCol} AS region,
                    ${lineExpr} AS line_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} ${rCol} IS NOT NULL
            )
            SELECT
                region,
                CASE
                    WHEN line_usd_total < 100 THEN 1
                    WHEN line_usd_total < 500 THEN 2
                    WHEN line_usd_total < 1000 THEN 3
                    WHEN line_usd_total < 5000 THEN 4
                    WHEN line_usd_total < 10000 THEN 5
                    WHEN line_usd_total < 50000 THEN 6
                    WHEN line_usd_total < 100000 THEN 7
                    WHEN line_usd_total < 500000 THEN 8
                    WHEN line_usd_total < 1000000 THEN 9
                    WHEN line_usd_total < 2000000 THEN 10
                    WHEN line_usd_total < 5000000 THEN 11
                    WHEN line_usd_total < 10000000 THEN 12
                    WHEN line_usd_total < 15000000 THEN 13
                    ELSE 14
                END AS bucket_id,
                COUNT(*)::int AS journal_count
            FROM line_amounts
            GROUP BY region, bucket_id
            ORDER BY region, bucket_id
            `;
        } else {
            const groupCol = granularity === 'batch' ? 'journal_entry_batch_name' : 'journal_entry_header_identifier';
            sql = `
            WITH entry_totals AS (
                SELECT
                    ${groupCol},
                    ${rCol} AS region,
                    ${headerExpr} AS entry_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} ${groupCol} IS NOT NULL AND ${rCol} IS NOT NULL
                GROUP BY ${groupCol}, ${rCol}
            )
            SELECT
                region,
                CASE
                    WHEN entry_usd_total < 100 THEN 1
                    WHEN entry_usd_total < 500 THEN 2
                    WHEN entry_usd_total < 1000 THEN 3
                    WHEN entry_usd_total < 5000 THEN 4
                    WHEN entry_usd_total < 10000 THEN 5
                    WHEN entry_usd_total < 50000 THEN 6
                    WHEN entry_usd_total < 100000 THEN 7
                    WHEN entry_usd_total < 500000 THEN 8
                    WHEN entry_usd_total < 1000000 THEN 9
                    WHEN entry_usd_total < 2000000 THEN 10
                    WHEN entry_usd_total < 5000000 THEN 11
                    WHEN entry_usd_total < 10000000 THEN 12
                    WHEN entry_usd_total < 15000000 THEN 13
                    ELSE 14
                END AS bucket_id,
                COUNT(*)::int AS journal_count
            FROM entry_totals
            GROUP BY region, bucket_id
            ORDER BY region, bucket_id
            `;
        }

        const BUCKET_LABELS: Record<number, string> = {
            1: 'Under $100',
            2: '$100 - $500',
            3: '$500 - $1,000',
            4: '$1,000 - $5,000',
            5: '$5,000 - $10,000',
            6: '$10,000 - $50,000',
            7: '$50,000 - $100,000',
            8: '$100,000 - $500,000',
            9: '$500,000 - $1,000,000',
            10: '$1,000,000 - $2,000,000',
            11: '$2,000,000 - $5,000,000',
            12: '$5,000,000 - $10,000,000',
            13: '$10,000,000 - $15,000,000',
            14: 'Over $15,000,000',
        };

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((row: any) => ({
            region: this.mapRegion(row.region, rSource),
            dollar_bucket: BUCKET_LABELS[row.bucket_id] || `Bucket ${row.bucket_id}`,
            journal_count: row.journal_count,
        }));
    }
    async getCrossAttributeMatrix(
        filters: MJEFilters,
        dimensions: string[] = ['region', 'entryType'],
        limit = 200,
        granularity: Granularity = 'header'
    ) {
        // Build a runtime dimension map that respects regionSource toggle
        const rSource = filters.regionSource || 'company';
        const runtimeDimensionMap: Record<string, string> = {
            ...DIMENSION_MAP,
            region: this.regionCol(rSource),
        };

        const validDimensions = dimensions.filter(d => runtimeDimensionMap[d]);
        if (validDimensions.length === 0) {
            throw new Error('At least one valid dimension is required. Valid: ' + Object.keys(runtimeDimensionMap).join(', '));
        }

        const { clause, params } = this.buildWhereClause(filters);
        const ENTRY_COUNT = this.entryCountExpr(granularity);

        const selectCols = validDimensions.map(d => `${runtimeDimensionMap[d]} AS ${DIMENSION_ALIAS[d]}`).join(', ');
        const groupByCols = validDimensions.map(d => runtimeDimensionMap[d]).join(', ');
        const notNullConditions = validDimensions.map(d => `${runtimeDimensionMap[d]} IS NOT NULL`).join(' AND ');

        const sql = `
            SELECT
                ${selectCols},
                ${ENTRY_COUNT} AS journal_count,
                ${SUM_USD_ABS} AS usd_volume,
                ${SUM_DEBIT_USD} AS total_debits,
                ${SUM_CREDIT_USD} AS total_credits
            FROM ${TABLE}
            ${clause}
            ${this.andWhere(clause)} ${notNullConditions}
            GROUP BY ${groupByCols}
            ORDER BY journal_count DESC
            LIMIT ${limit}
        `;

        const result = await this.queryCachedFull(sql, params);
        const hasRegionDim = validDimensions.includes('region');
        const data = result.rows.map((row: any) => ({
            ...row,
            ...(hasRegionDim ? { region: this.mapRegion(row.region, rSource) } : {}),
            journal_count: Number(row.journal_count),
            usd_volume: Number(row.usd_volume),
            total_debits: Number(row.total_debits),
            total_credits: Number(row.total_credits),
        }));
        return {
            dimensions: validDimensions,
            data,
            rowCount: result.rowCount,
        };
    }
    // -------------------------------------------------------------------
    // Filter option lists (for dropdowns)
    // -------------------------------------------------------------------

    // ---------------------------------------------------------------------------
    // Filter-options cache
    // getFilterOptions fires multiple parallel full-table DISTINCT scans on 8.4M rows.
    // The dropdown values only change when new data is loaded (≤ once per day),
    // so we cache the result using Redis and refresh it every 60 minutes.
    // Call this.invalidateFilterOptionsCache() after a successful data reload to force
    // the next request to re-query immediately.
    // ---------------------------------------------------------------------------

    /** Force the next this.getFilterOptions() call to re-query (call after a data reload).
     * Also clears the query result cache so all dashboard data is refreshed. */

    async getFilterOptions() {
        const filterCacheKey = this.cache.key('filterOptions', 'all');

        return this.cache.getOrSet(
            filterCacheKey,
            async () => {
                const regionsQuery = `SELECT DISTINCT company_level_1_name AS value FROM ${TABLE} WHERE company_level_1_name IS NOT NULL ORDER BY 1`;
                const entryTypesQuery = `SELECT DISTINCT general_ledger_account_type_name AS value FROM ${TABLE} WHERE general_ledger_account_type_name IS NOT NULL ORDER BY 1`;
                const currenciesQuery = `SELECT DISTINCT transaction_currency_code AS value FROM ${TABLE} WHERE transaction_currency_code IS NOT NULL ORDER BY 1`;
                const accountsQuery = `SELECT DISTINCT natural_account_level_4_name AS value FROM ${TABLE} WHERE natural_account_level_4_name IS NOT NULL ORDER BY 1`;
                const hfmProductsQuery = `SELECT DISTINCT hfm_product_revenue_short_name AS value FROM ${TABLE} WHERE hfm_product_revenue_short_name IS NOT NULL ORDER BY 1`;
                const periodsQuery = `SELECT DISTINCT accounting_period_year_month AS value FROM ${TABLE} WHERE accounting_period_year_month IS NOT NULL ORDER BY 1`;
                const yearsQuery = `SELECT DISTINCT accounting_year AS value FROM ${TABLE} WHERE accounting_year IS NOT NULL ORDER BY 1`;
                const dateRangeQuery = `SELECT MIN(${POSTED_DATE_EXPR})::date AS min_date, MAX(${POSTED_DATE_EXPR})::date AS max_date FROM ${TABLE} WHERE ${POSTED_DATE_EXPR} IS NOT NULL`;
                const departmentsQuery = `SELECT DISTINCT department_level_4_name AS value FROM ${TABLE} WHERE department_level_4_name IS NOT NULL ORDER BY 1`;
                const ledgerNamesQuery = `SELECT DISTINCT ledger_name AS value FROM ${TABLE} WHERE ledger_name IS NOT NULL AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid') ORDER BY 1`;
                const ledgerTypesQuery = `SELECT DISTINCT ledger_type AS value FROM ${TABLE} WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid') ORDER BY 1`;
                const ledgerBasedRegionsQuery = `SELECT DISTINCT ledger_based_region AS value FROM ${TABLE} WHERE ledger_based_region IS NOT NULL AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid') ORDER BY 1`;
                const hrDepartmentsQuery = `
                    WITH distinct_posters AS (
                        SELECT DISTINCT UPPER(${QLID_COLUMN}) AS poster_id_upper
                        FROM ${TABLE}
                        WHERE ${QLID_COLUMN} IS NOT NULL
                    )
                    SELECT DISTINCT eh.hr_department AS value
                    FROM employee_hierarchy eh
                    INNER JOIN distinct_posters dp ON UPPER(eh.quicklook_id) = dp.poster_id_upper
                    WHERE eh.hr_department IS NOT NULL
                    ORDER BY 1`;
                const posterIdsQuery = `
                    WITH distinct_posters AS (
                        SELECT DISTINCT ${QLID_COLUMN} AS poster_id
                        FROM ${TABLE}
                        WHERE ${QLID_COLUMN} IS NOT NULL
                    )
                    SELECT DISTINCT dp.poster_id AS id, COALESCE(eh.employee_name, dp.poster_id) AS name
                    FROM distinct_posters dp
                    LEFT JOIN employee_hierarchy eh ON UPPER(dp.poster_id) = UPPER(eh.quicklook_id)
                    ORDER BY name`;

                // Keep high-cardinality employee joins separate to reduce lockstep pressure on Postgres.
                const [regions, entryTypes, currencies, accounts, hfmProducts, periods, years, dateRange, departments, ledgerNames, ledgerTypes, ledgerBasedRegions] = await Promise.all([
                    this.queryCachedFull(regionsQuery),
                    this.queryCachedFull(entryTypesQuery),
                    this.queryCachedFull(currenciesQuery),
                    this.queryCachedFull(accountsQuery),
                    this.queryCachedFull(hfmProductsQuery),
                    this.queryCachedFull(periodsQuery),
                    this.queryCachedFull(yearsQuery),
                    this.queryCachedFull(dateRangeQuery),
                    this.queryCachedFull(departmentsQuery),
                    this.queryCachedFull(ledgerNamesQuery),
                    this.queryCachedFull(ledgerTypesQuery),
                    this.queryCachedFull(ledgerBasedRegionsQuery),
                ]);

                const [hrDepartments, posterIds] = await Promise.all([
                    this.queryCachedFull(hrDepartmentsQuery),
                    this.queryCachedFull(posterIdsQuery),
                ]);

                return {
                    regions: regions.rows.map(r => this.mapRegionName(r.value)),
                    entryTypes: entryTypes.rows.map(r => r.value),
                    currencies: currencies.rows.map(r => r.value),
                    accounts: accounts.rows.map(r => r.value),
                    hfmProducts: hfmProducts.rows.map(r => r.value),
                    periods: periods.rows.map(r => r.value),
                    years: years.rows.map(r => r.value),
                    dateRange: dateRange.rows[0] || { min_date: null, max_date: null },
                    departments: departments.rows.map(r => r.value),
                    ledgerNames: ledgerNames.rows.map(r => r.value),
                    ledgerTypes: ledgerTypes.rows.map(r => r.value),
                    ledgerBasedRegions: ledgerBasedRegions.rows.map(r => r.value),
                    hrDepartments: hrDepartments.rows.map(r => r.value),
                    posterIds: posterIds.rows.map(r => ({ id: r.id as string, name: r.name as string })),
                };
            },
            CACHE_TTL.FILTER_OPTIONS
        );
    }
    /**
     * Get last refresh timestamp for MJE data.
     * Returns the MAX(load_time) from manual_journal_entries.
     */
    async getLastRefresh(): Promise<{ lastRefresh: string | null }> {
        const query = `SELECT MAX(load_time) AS last_refresh FROM ${TABLE}`;
        const result = await this.queryCachedFull(query);
        const lastRefresh = result.rows[0]?.last_refresh;
        return {
            lastRefresh: lastRefresh ? new Date(lastRefresh).toISOString() : null
        };
    }
    /**
     * Build the 7-bucket CASE expression for company threshold queries.
     * Buckets: Under $500K, $500K-$1M, $1M-$2M, $2M-$5M, $5M-$10M, $10M-$15M, Over $15M
     */
    private buildCompanyBucketCase(amountExpr: string): string {
        return `
            CASE
                WHEN ${amountExpr} < 500000 THEN 1
                WHEN ${amountExpr} < 1000000 THEN 2
                WHEN ${amountExpr} < 2000000 THEN 3
                WHEN ${amountExpr} < 5000000 THEN 4
                WHEN ${amountExpr} < 10000000 THEN 5
                WHEN ${amountExpr} < 15000000 THEN 6
                ELSE 7
            END
        `;
    }
    /**
     * Get company-level summary for the threshold table (one row per company).
     *
     * @param filters - Standard MJE filters
     * @param granularity - 'header' (default) or 'line'
     * @param thresholdColumn - Which USD column to use for bucketing
     */
    async getThresholdByCompany(
        filters: MJEFilters,
        granularity: Granularity = 'header',
    ): Promise<ThresholdCompanySummaryRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const aw = this.andWhere(clause);

        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                company_name,
                company_code,
                ${countExpr} AS total_journals
            FROM ${TABLE}
            ${clause}
            ${aw} company_name IS NOT NULL
            GROUP BY company_name, company_code
            ORDER BY total_journals DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((row: any) => ({
            company_name: row.company_name,
            company_code: row.company_code || '',
            total_journals: row.total_journals,
        }));
    }
    /**
     * Get bucket-level detail for a specific company (called on expand).
     * Returns one row per bucket with entry count and approver distribution
     * (how many headers were approved by 0, 1, 2, ... approvers).
     *
     * @param filters - Standard MJE filters
     * @param company - Company name to filter on
     * @param granularity - 'header' (default) or 'line'
     * @param thresholdColumn - Which USD column to use for bucketing
     */
    async getThresholdCompanyBuckets(
        filters: MJEFilters,
        company: string,
        granularity: Granularity = 'header',
        thresholdColumn: ThresholdColumn = 'net'
    ): Promise<ThresholdCompanyBucketRow[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const aw = this.andWhere(clause);
        const companyParamIdx = params.length + 1;
        params.push(company);

        const headerExpr = this.buildThresholdColumnExpr(thresholdColumn, true);
        const lineExpr = this.buildThresholdColumnExpr(thresholdColumn, false);

        // Single query: bucket each entry, pre-aggregate approvers per batch, then distribute
        let sql: string;
        if (granularity === 'line') {
            sql = `
            WITH line_amounts AS (
                SELECT
                    journal_entry_batch_name,
                    ${lineExpr} AS entry_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} company_name = $${companyParamIdx}
            ),
            bucketed AS (
                SELECT
                    journal_entry_batch_name,
                    ${this.buildCompanyBucketCase('entry_usd_total')} AS bucket_id
                FROM line_amounts
            ),
            batch_approvers AS (
                SELECT batch_name,
                       COUNT(DISTINCT user_id) FILTER (WHERE action = 'APPROVED')::int AS approver_count
                FROM journal_audit_actions
                GROUP BY batch_name
            ),
            batch_approver_counts AS (
                SELECT
                    b.journal_entry_batch_name,
                    b.bucket_id,
                    CASE WHEN ba.batch_name IS NULL THEN -1 ELSE ba.approver_count END AS approver_count
                FROM bucketed b
                LEFT JOIN batch_approvers ba
                  ON b.journal_entry_batch_name = ba.batch_name
            )
            SELECT
                bucket_id,
                approver_count,
                COUNT(*)::int AS header_count
            FROM batch_approver_counts
            GROUP BY bucket_id, approver_count
            ORDER BY bucket_id, approver_count
            `;
        } else if (granularity === 'batch') {
            sql = `
            WITH entry_totals AS (
                SELECT
                    journal_entry_batch_name,
                    ${headerExpr} AS entry_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} company_name = $${companyParamIdx}
                  AND journal_entry_batch_name IS NOT NULL
                GROUP BY journal_entry_batch_name
            ),
            bucketed AS (
                SELECT
                    journal_entry_batch_name,
                    ${this.buildCompanyBucketCase('entry_usd_total')} AS bucket_id
                FROM entry_totals
            ),
            batch_approvers AS (
                SELECT batch_name,
                       COUNT(DISTINCT user_id) FILTER (WHERE action = 'APPROVED')::int AS approver_count
                FROM journal_audit_actions
                GROUP BY batch_name
            ),
            batch_approver_counts AS (
                SELECT
                    b.journal_entry_batch_name,
                    b.bucket_id,
                    CASE WHEN ba.batch_name IS NULL THEN -1 ELSE ba.approver_count END AS approver_count
                FROM bucketed b
                LEFT JOIN batch_approvers ba
                  ON b.journal_entry_batch_name = ba.batch_name
            )
            SELECT
                bucket_id,
                approver_count,
                COUNT(*)::int AS header_count
            FROM batch_approver_counts
            GROUP BY bucket_id, approver_count
            ORDER BY bucket_id, approver_count
            `;
        } else {
            sql = `
            WITH entry_totals AS (
                SELECT
                    journal_entry_header_identifier,
                    journal_entry_batch_name,
                    ${headerExpr} AS entry_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} company_name = $${companyParamIdx}
                  AND journal_entry_header_identifier IS NOT NULL
                GROUP BY journal_entry_header_identifier, journal_entry_batch_name
            ),
            bucketed AS (
                SELECT
                    journal_entry_header_identifier,
                    journal_entry_batch_name,
                    ${this.buildCompanyBucketCase('entry_usd_total')} AS bucket_id
                FROM entry_totals
            ),
            batch_approvers AS (
                SELECT batch_name,
                       COUNT(DISTINCT user_id) FILTER (WHERE action = 'APPROVED')::int AS approver_count
                FROM journal_audit_actions
                GROUP BY batch_name
            ),
            header_approver_counts AS (
                SELECT
                    b.journal_entry_header_identifier,
                    b.bucket_id,
                    CASE WHEN ba.batch_name IS NULL THEN -1 ELSE ba.approver_count END AS approver_count
                FROM bucketed b
                LEFT JOIN batch_approvers ba
                  ON b.journal_entry_batch_name = ba.batch_name
            )
            SELECT
                bucket_id,
                approver_count,
                COUNT(*)::int AS header_count
            FROM header_approver_counts
            GROUP BY bucket_id, approver_count
            ORDER BY bucket_id, approver_count
            `;
        }

        const result = await this.queryCachedFull(sql, params);

        // Group into per-bucket objects with approver distribution
        const bucketMap: Record<number, { journal_count: number; distribution: ApproverDistributionEntry[] }> = {};

        for (const row of result.rows) {
            const bid = row.bucket_id;
            if (!bucketMap[bid]) {
                bucketMap[bid] = { journal_count: 0, distribution: [] };
            }
            bucketMap[bid].journal_count += row.header_count;
            bucketMap[bid].distribution.push({
                approver_count: row.approver_count,
                header_count: row.header_count,
            });
        }

        return Object.entries(bucketMap)
            .map(([bidStr, data]) => {
                const bid = Number(bidStr);
                return {
                    bucket_id: bid,
                    dollar_bucket: COMPANY_BUCKET_LABELS[bid] || `Bucket ${bid}`,
                    journal_count: data.journal_count,
                    approver_distribution: data.distribution,
                };
            })
            .sort((a, b) => a.bucket_id - b.bucket_id);
    }
    /**
     * Get region-level summary for the threshold table (one row per region).
     */
    async getThresholdByRegion(
        filters: MJEFilters,
        granularity: Granularity = 'header',
    ): Promise<ThresholdRegionSummaryRow[]> {
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const { clause, params } = this.buildWhereClause(filters);
        const aw = this.andWhere(clause);

        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                ${rCol} AS region,
                ${countExpr} AS total_journals
            FROM ${TABLE}
            ${clause}
            ${aw} ${rCol} IS NOT NULL
            GROUP BY ${rCol}
            ORDER BY total_journals DESC
        `;

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((row: any) => ({
            region: this.mapRegion(row.region, rSource),
            total_journals: row.total_journals,
        }));
    }
    /**
     * Get bucket-level detail for a specific region (called on expand).
     * Returns one row per bucket with entry count and approver distribution.
     */
    async getThresholdRegionBuckets(
        filters: MJEFilters,
        region: string,
        granularity: Granularity = 'header',
        thresholdColumn: ThresholdColumn = 'net'
    ): Promise<ThresholdCompanyBucketRow[]> {
        const rSource = filters.regionSource || 'company';
        const rCol = this.regionCol(rSource);
        const { clause, params } = this.buildWhereClause(filters);
        const aw = this.andWhere(clause);
        const regionParamIdx = params.length + 1;
        params.push(this.unmapRegion(region, rSource));

        const headerExpr = this.buildThresholdColumnExpr(thresholdColumn, true);
        const lineExpr = this.buildThresholdColumnExpr(thresholdColumn, false);

        let sql: string;
        if (granularity === 'line') {
            sql = `
            WITH line_amounts AS (
                SELECT
                    journal_entry_batch_name,
                    ${lineExpr} AS entry_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} ${rCol} = $${regionParamIdx}
            ),
            bucketed AS (
                SELECT
                    journal_entry_batch_name,
                    ${this.buildCompanyBucketCase('entry_usd_total')} AS bucket_id
                FROM line_amounts
            ),
            batch_approvers AS (
                SELECT batch_name,
                       COUNT(DISTINCT user_id) FILTER (WHERE action = 'APPROVED')::int AS approver_count
                FROM journal_audit_actions
                GROUP BY batch_name
            ),
            batch_approver_counts AS (
                SELECT
                    b.journal_entry_batch_name,
                    b.bucket_id,
                    CASE WHEN ba.batch_name IS NULL THEN -1 ELSE ba.approver_count END AS approver_count
                FROM bucketed b
                LEFT JOIN batch_approvers ba
                  ON b.journal_entry_batch_name = ba.batch_name
            )
            SELECT
                bucket_id,
                approver_count,
                COUNT(*)::int AS header_count
            FROM batch_approver_counts
            GROUP BY bucket_id, approver_count
            ORDER BY bucket_id, approver_count
            `;
        } else if (granularity === 'batch') {
            sql = `
            WITH entry_totals AS (
                SELECT
                    journal_entry_batch_name,
                    ${headerExpr} AS entry_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} ${rCol} = $${regionParamIdx}
                  AND journal_entry_batch_name IS NOT NULL
                GROUP BY journal_entry_batch_name
            ),
            bucketed AS (
                SELECT
                    journal_entry_batch_name,
                    ${this.buildCompanyBucketCase('entry_usd_total')} AS bucket_id
                FROM entry_totals
            ),
            batch_approvers AS (
                SELECT batch_name,
                       COUNT(DISTINCT user_id) FILTER (WHERE action = 'APPROVED')::int AS approver_count
                FROM journal_audit_actions
                GROUP BY batch_name
            ),
            batch_approver_counts AS (
                SELECT
                    b.journal_entry_batch_name,
                    b.bucket_id,
                    CASE WHEN ba.batch_name IS NULL THEN -1 ELSE ba.approver_count END AS approver_count
                FROM bucketed b
                LEFT JOIN batch_approvers ba
                  ON b.journal_entry_batch_name = ba.batch_name
            )
            SELECT
                bucket_id,
                approver_count,
                COUNT(*)::int AS header_count
            FROM batch_approver_counts
            GROUP BY bucket_id, approver_count
            ORDER BY bucket_id, approver_count
            `;
        } else {
            sql = `
            WITH entry_totals AS (
                SELECT
                    journal_entry_header_identifier,
                    journal_entry_batch_name,
                    ${headerExpr} AS entry_usd_total
                FROM ${TABLE}
                ${clause}
                ${aw} ${rCol} = $${regionParamIdx}
                  AND journal_entry_header_identifier IS NOT NULL
                GROUP BY journal_entry_header_identifier, journal_entry_batch_name
            ),
            bucketed AS (
                SELECT
                    journal_entry_header_identifier,
                    journal_entry_batch_name,
                    ${this.buildCompanyBucketCase('entry_usd_total')} AS bucket_id
                FROM entry_totals
            ),
            batch_approvers AS (
                SELECT batch_name,
                       COUNT(DISTINCT user_id) FILTER (WHERE action = 'APPROVED')::int AS approver_count
                FROM journal_audit_actions
                GROUP BY batch_name
            ),
            header_approver_counts AS (
                SELECT
                    b.journal_entry_header_identifier,
                    b.bucket_id,
                    CASE WHEN ba.batch_name IS NULL THEN -1 ELSE ba.approver_count END AS approver_count
                FROM bucketed b
                LEFT JOIN batch_approvers ba
                  ON b.journal_entry_batch_name = ba.batch_name
            )
            SELECT
                bucket_id,
                approver_count,
                COUNT(*)::int AS header_count
            FROM header_approver_counts
            GROUP BY bucket_id, approver_count
            ORDER BY bucket_id, approver_count
            `;
        }

        const result = await this.queryCachedFull(sql, params);

        const bucketMap: Record<number, { journal_count: number; distribution: ApproverDistributionEntry[] }> = {};

        for (const row of result.rows) {
            const bid = row.bucket_id;
            if (!bucketMap[bid]) {
                bucketMap[bid] = { journal_count: 0, distribution: [] };
            }
            bucketMap[bid].journal_count += row.header_count;
            bucketMap[bid].distribution.push({
                approver_count: row.approver_count,
                header_count: row.header_count,
            });
        }

        return Object.entries(bucketMap)
            .map(([bidStr, data]) => {
                const bid = Number(bidStr);
                return {
                    bucket_id: bid,
                    dollar_bucket: COMPANY_BUCKET_LABELS[bid] || `Bucket ${bid}`,
                    journal_count: data.journal_count,
                    approver_distribution: data.distribution,
                };
            })
            .sort((a, b) => a.bucket_id - b.bucket_id);
    }
}

export const mjeRepository = new MJERepository();

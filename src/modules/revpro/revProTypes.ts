/**
 * RevPro-GL Reconciliation Analytics Types
 * Shared type definitions for the RevPro (Zuora RevPro -> Oracle GL) reconciliation
 * analytics module.
 *
 * Source table: revpro_gl_reconciliation (see postgres-init/15-revpro-schema.sql).
 * Region is derived via LEFT JOIN to ledger_region_map (ledger_name = ledger_code).
 * USD amounts are derived via LEFT JOIN to atr_fx_rates (period_year_month + currency),
 * since the source export has no pre-converted USD column.
 */

/**
 * How duplicate RC_IDs are counted in KPI/chart queries. RC_ID is NOT unique in
 * the source export (the same rc_id can legitimately repeat, e.g. reprocessing
 * cycles) — the raw table stores every row as-is with no load-time grouping.
 * This toggle only affects query-time COUNT semantics ('visual level' grouping):
 *   - 'rc_id' (default): COUNT(DISTINCT rc_id) — deduplicated reconciliation-record count.
 *   - 'detail':           COUNT(*) — every raw row counted, matches the file exactly.
 * Amount SUMs are always row-level regardless of this toggle (no dedup rule for amounts).
 */
export type RevProGroupBy = 'detail' | 'rc_id';

export interface RevProFilters {
    period?: string;               // comma-separated period_year_month values (YYYYMM)
    region?: string;                // comma-separated region names (from ledger_region_map)
    status?: string;               // comma-separated status values
    ledger?: string;                // comma-separated ledger_name values
    company?: string;               // comma-separated company values
    outOfBalanceOnly?: string;      // 'true' to restrict to balance_variance <> 0
    groupBy?: RevProGroupBy;         // record-count semantics for KPIs/charts (default: 'rc_id')
}

export interface RevProKPISummary {
    total_records: number;
    total_amount_usd: number;
    out_of_balance_count: number;
    out_of_balance_amount_usd: number;
    distinct_statuses: number;
    unique_regions: number;
    unique_ledgers: number;
    last_refresh: string | null;
}

export interface RevProStatusRow {
    status: string;
    count: number;
}

export interface RevProStatusByRegionRow {
    region: string;
    status: string;
    count: number;
}

export interface RevProTrendRow {
    period_year_month: number;
    period_name: string;
    status: string;
    count: number;
}

export interface RevProAmountByRegionRow {
    region: string;
    amount_usd: number;
    count: number;
}

export interface RevProAmountByStatusRow {
    status: string;
    amount_usd: number;
    count: number;
}

export interface RevProBalanceVarianceRow {
    region: string;
    variance_count: number;
    variance_amount_usd: number;
}

export interface RevProDrilldownRow {
    id: number;
    rc_id: number | null;
    period_name: string;
    period_year_month: number | null;
    status: string | null;
    region: string;
    ledger_name: string | null;
    company: string | null;
    ledger_currency: string | null;
    revpro_accounted_dr: number | null;
    revpro_accounted_cr: number | null;
    gl_accounted_dr: number | null;
    gl_accounted_cr: number | null;
    balance_variance: number | null;
    record_creation_date: string | null;
    reprocessed_date: string | null;
    reprocess_flag: string | null;
    reprocess_cnt: number | null;
}

export interface RevProDrilldownResult {
    rows: RevProDrilldownRow[];
    total: number;
}

export interface RevProFilterOptions {
    regions: string[];
    statuses: string[];
    ledgers: string[];
    companies: string[];
    periods: number[];
}

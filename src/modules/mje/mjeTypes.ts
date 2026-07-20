/**
 * MJE Analytics Types
 * Shared type definitions for the MJE (Manual Journal Entry) analytics module.
 */

export type Granularity = 'header' | 'line' | 'batch';

export type ThresholdColumn = 'net' | 'debit' | 'credit' | 'smart';

export type RegionSource = 'company' | 'ledger';

export interface MJEFilters {
    dateFrom?: string;
    dateTo?: string;
    region?: string;          // comma-separated for multi-select
    entryType?: string;       // comma-separated
    userId?: string;          // comma-separated
    currency?: string;        // comma-separated
    account?: string;         // comma-separated
    hfmProduct?: string;      // comma-separated
    period?: string;          // comma-separated accounting_period_year_month values
    year?: string;            // comma-separated accounting_year values
    ledgerName?: string;      // comma-separated ledger names
    ledgerType?: string;      // comma-separated ledger types (Primary Ledger, Secondary Ledger, ATM Management Ledger, ATM Consol Hybrid)
    department?: string;      // comma-separated department names (level 4)
    hrDepartment?: string;    // comma-separated HR department names (from employee_hierarchy)
    companyName?: string;     // comma-separated company_name(s)
    dollarBucket?: string;    // dollar threshold bucket label (e.g. 'Under $100')
    dollarBucketColumn?: ThresholdColumn; // which column was used for bucketing (for drilldown filtering)
    includeReversals?: string; // 'include' | 'exclude' | 'only' — reversal entry filter mode (default: include)
    ledgerBasedRegion?: string; // comma-separated ledger-based region names (APAC, MEA, CLA, Europe, NAMER) from ledger_region_map
    regionSource?: RegionSource; // toggle between company_level_1_name and ledger_based_region
}

export interface DrilldownRow {
    id: number;
    journal_entry_header_identifier: string;
    journal_entry_header_name: string;       // human-readable header name
    journal_entry_batch_name: string;
    poster_id: string;
    poster_name: string;                      // full employee name from employee_hierarchy
    gl_posted_date_utc: string;
    accounting_period_year_month: number;
    region: string;
    entry_type: string;
    account: string;
    ledger_name: string;
    company: string;
    company_code: string;
    department_code: string;
    natural_account_code: string;
    analysis_code: string;
    industry_code: string;
    geography_code: string;
    intercompany_code: string;
    business_segment_code: string;
    future2_code: string;
    hfm_product_revenue_short_name: string;   // "Category" — HFM Product Revenue Short Name
    currency: string;
    debit_usd: number;
    credit_usd: number;
    net_usd: number;
    description: string;
    line_count?: number;                      // only present in header-level grouping
    approver_count?: number;                  // number of distinct approvers (from journal_audit_actions)
    approver_names?: string;                  // ordered approver names: "FIRST → SECOND → THIRD"
}

export interface DrilldownResult {
    rows: DrilldownRow[];
    hasMore: boolean;
    nextCursor: number | null;
    totalEstimate: number | null;
}

export interface ThresholdCompanySummaryRow {
    company_name: string;
    company_code: string;
    total_journals: number;
}

export interface ApproverDistributionEntry {
    approver_count: number;
    header_count: number;
}

export interface ThresholdCompanyBucketRow {
    bucket_id: number;
    dollar_bucket: string;
    journal_count: number;
    approver_distribution: ApproverDistributionEntry[];
}

export interface ThresholdRegionSummaryRow {
    region: string;
    total_journals: number;
}

export interface MJEReclassBucketClassificationRow {
    seq: number;
    bucket: string;
    header_count: number;
}

export interface MJEReclassBucketClassificationValidation {
    total_headers: number;
    sum_bucket_headers: number;
    delta: number;
}

export interface MJEReclassBucketClassificationResult {
    buckets: MJEReclassBucketClassificationRow[];
    validation: MJEReclassBucketClassificationValidation;
}

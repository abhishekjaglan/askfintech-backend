// ATR Analytics Types
// TypeScript interfaces for Account Reconciliation Dashboard

// =============================================================================
// FILTERS
// =============================================================================

export interface ATRFilters {
  // Period
  period?: string;                    // YYYYMM, comma-separated for multi-select
  
  // Source
  source?: 'NCR' | 'CATM';            // Omit for combined view
  
  // Location & Organization
  region?: string;                    // NCR: APAC, EUROPE, NAMER, CLA, MEA, GLOBAL
  orgUnit?: string;                   // NCR: Accenture, EY, NCR Corporation. CATM: EMEA, Asia Pacific, etc.
  department?: string;                // NCR only: GL, Tax, IRA, FA, AR, AP, Payroll
  
  // Status
  status?: string;                    // Closed, Open, Pending
  statusDetailed?: string;            // With Preparer, With Reviewer Level 1, etc.
  riskRating?: string;                // ATR4 only. NCR: Low, Medium, High. CATM (legacy): Key, Non-Key
  rejectionStatus?: string;           // Rejected, Not Rejected (derived)
  overdueStatus?: string;             // Overdue, On Time (derived)
  
  // Account
  ledger?: string;                    // NCR only
  company?: string;                   // NCR only
  accountId?: string;                 // Exact match or LIKE search
  
  // People
  preparer?: string;
  reviewer1?: string;
  reviewer2?: string;
  
  // ATR4 specific
  accountType?: string;               // Cash & cash equivalents, Accounts Receivable, etc.
  itemType?: string;                  // Balance Explanation, Adjustment to Source System
  impact?: string;                    // Balance Sheet, Income Statement (NCR only)
  reconcilingItemType?: string;       // Required Adjustment, Timing Variance (NCR only)
  
  // Derived filters
  valueThreshold?: string;            // $<10K, $10K-100K, $>100K
  frequency?: string;                 // Monthly, Quarterly A/B/C
  agingBracket?: string;              // 0-30, 31-60, 61-90, 91-180, 180+
  excludeReconcilingItemType?: string; // Comma-separated types to EXCLUDE (e.g. Timing Variance)
  
  // Pagination
  cursor?: number;                    // For keyset pagination (id > cursor)
  limit?: number;                     // Page size, default 1000
}

// =============================================================================
// KPI SUMMARIES
// =============================================================================

export interface ATR2KPISummary {
  closed_count: number;
  open_count: number;
  total_count: number;
  closed_balance_abs: number;
  open_balance_abs: number;
  total_balance_abs: number;
  pct_closed: number;
  last_load_time: string;
}

export interface ATR4KPISummary {
  items_by_status: StatusCount[];
  value_by_status: StatusValue[];
  total_items: number;
  open_items: number;
  total_amount: number;
  avg_days_open: number | null;
}

export interface StatusCount {
  status: string;
  count: number;
}

export interface StatusValue {
  status: string;
  net_amount: number;
  abs_amount: number;
}

export interface HistoricalKPISummary {
  count_recons: number;
  count_recons_pct_change: number;
  count_late_recons: number;
  count_late_recons_pct_change: number;
  avg_days_late: number | null;
  avg_days_late_pct_change: number | null;
}

export interface RecItemsKPISummary {
  count_rec_items: number;
  count_rec_items_pct_change: number;
  abs_value_rec_items: number;
  abs_value_rec_items_pct_change: number;
  count_rejected_recons: number;
  count_rejected_recons_pct_change: number;
}

// =============================================================================
// KEY CALLOUTS TYPES (December 2025 Benchmark)
// =============================================================================

/** Key Callouts summary for current period vs comparison period */
export interface KeyCalloutsData {
  current_period: number;
  comparison_period: number;
  
  // Current period values
  count_recons: number;
  count_late_recons: number;
  avg_days_late: number;
  count_rec_items: number;
  items_aged_60_plus: number;
  
  // % change vs December 2025 benchmark
  count_recons_pct_change: number | null;
  count_late_recons_pct_change: number | null;
  avg_days_late_pct_change: number | null;
  count_rec_items_pct_change: number | null;
  items_aged_60_plus_pct_change: number | null;
  
  // Improvement flags: true when direction of change is favorable (decrease = good for all KPIs)
  count_recons_is_improvement: boolean;
  count_late_recons_is_improvement: boolean;
  avg_days_late_is_improvement: boolean;
  count_rec_items_is_improvement: boolean;
  items_aged_60_plus_is_improvement: boolean;
  
  // December 2025 benchmark values (hardcoded per meeting decision)
  benchmark_period: number;  // 202512
  benchmark_count_rec_items: number;
  benchmark_items_aged_60_plus: number;
  
  // Baseline periods (Nov/Dec 2025) for table column styling
  baseline_periods: number[];
}

/** Historical KPI row for the Key Callouts table */
export interface KeyCalloutsHistoricalRow {
  period_year_month: number;
  count_recons: number;
  count_late_recons: number;
  avg_days_late: number | null;
  count_rec_items: number;
  items_aged_60_plus: number;
}

/** KPI Target Progress data */
export interface KPITargetProgress {
  metric_name: string;
  target: number;
  baseline: number;
  current: number;
  gap: number;
  closed: number;
  progress_pct: number;
}

/** Items by Region and Amount Grouping */
export interface ItemsByRegionAmountRow {
  region: string;
  value_threshold: string;  // '$<10K', '$>10K<100K', '$>100K'
  period_year_month: number;
  item_count: number;
  source: string;  // 'NCR' or 'CATM'
}

/** Aging summary by region with 60+ percentage */
export interface AgingRegionSummaryRow {
  region: string;
  aging_bucket: string;  // '0-30', '31-60', '61-90', '91-180', '180+'
  period_year_month: number;
  item_count: number;
  pct_aged_60_plus: number | null;
  // MoM change: pct_aged_60_plus(previous_period) - pct_aged_60_plus(current_period) per region
  mom_change: number | null;
}

/**
 * Aging Amount Trend Analysis: combines aging-bucket breakdown (getAgingRegionSummary) with
 * the >$100K amount-threshold split (getItemsByRegionAmount), trended by period. No region
 * dimension - this is a single combined view across whatever filters are active.
 */
export interface AgingAmountTrendRow {
  period_year_month: number;
  aging_bucket: string;  // '0-30', '31-60', '61-90', '91-180', '180+'
  total_count: number;
  over_100k_count: number;
}

/**
 * Response for the Account Reconciliation Trend Analysis visual. `currentPeriod` is
 * resolved server-side the same way as every other ATR visual (first value of the
 * `period` filter if present and valid, else the true latest available period) so the
 * highlighted "current period" column always matches the dashboard's period filter
 * instead of always jumping to whatever the newest loaded period happens to be.
 */
export interface AgingAmountTrendResponse {
  currentPeriod: number;
  rows: AgingAmountTrendRow[];
}

export interface KeyCalloutsSnapshotData {
  keyCallouts: KeyCalloutsData;
  historical: KeyCalloutsHistoricalRow[];
  targetProgress: KPITargetProgress[];
  itemsByRegionAmount: ItemsByRegionAmountRow[];
  agingRegionSummary: AgingRegionSummaryRow[];
  agingAmountTrend?: AgingAmountTrendRow[];
}

export interface KeyCalloutsSnapshotSummary {
  snapshot_id: number;
  snapshot_date: string;
  created_at: string;
  current_period: number;
  comparison_period: number;
  title?: string;
  snapshot_type: 'automatic' | 'manual';
  created_by_user_id?: string | null;
  created_by_email?: string | null;
}

export interface KeyCalloutsSnapshotRecord extends KeyCalloutsSnapshotSummary {
  filters: ATRFilters;
  payload: KeyCalloutsSnapshotData;
}

// =============================================================================
// CHART DATA TYPES
// =============================================================================

export interface StatusByDimensionRow {
  dimension: string;                  // org_unit or region
  status_detailed: string;
  count: number;
}

export interface PctClosedRow {
  region: string;
  organizational_unit: string;
  pct_closed: number;
  total_count: number;
  closed_count: number;
}

export interface ReconcilingValueRow {
  region: string;
  organizational_unit: string;
  abs_value: number;
}

export interface OpenQueueRow {
  preparer: string;
  status_detailed: string;
  count: number;
}

export interface RejectionBucketRow {
  bucket: string;                     // 'Once', 'Twice', '3 Times', '5+ Times'
  count: number;
}

export interface AgingCountRow {
  region: string;
  value_threshold: string;            // '$<10K', '$10K-100K', '$>100K'
  aging_bucket: string;               // '0-30 Days', '31-60 Days', '61-90 Days', '91+ Days'
  count: number;
}

export interface AgingAmountRow {
  region: string;
  aging_bucket: string;
  net_amount: number;
  abs_amount: number;
}

export interface TrendDataRow {
  period_year_month: number;
  dimension: string;                  // org_unit, region, or bucket
  count: number;
}

export interface TrendAmountRow {
  period_year_month: number;
  dimension: string;
  net_amount: number;
  abs_amount: number;
}

export interface AgingTrendRow {
  aging_bucket: string;
  period_year_month: number;
  count: number;
}

export interface DaysLateBucketRow {
  period_year_month: number;
  days_late_bucket: string;           // '1', '2', '3', '4', '5-30', '30+'
  count: number;
}

export interface BalanceRow {
  organizational_unit?: string;
  region?: string;
  closed_balance_abs: number;
  open_balance_abs: number;
}

export interface RejectionRow {
  organizational_unit?: string;
  region?: string;
  rejection_count: number;
}

export interface ItemsByDimensionRow {
  dimension_value: string;
  item_count: number;
  total_amount: number;
}

// =============================================================================
// DRILLDOWN TYPES
// =============================================================================

export interface ATR2DrilldownRow {
  id: number;
  year: number;
  month: string;
  status: string;
  status_detailed: string;
  account_id: string;
  region: string | null;
  department: string | null;
  rejection_status: string;
  ledger: string | null;
  name: string | null;
  preparer: string | null;
  reviewer_1: string | null;
  reviewer_2: string | null;
  days_overdue: number | null;
  rejections_count: number | null;
  source_system_balance: number | null;
  source: string;
}

export interface ATR4DrilldownRow {
  id: number;
  year: number;
  month: string;
  status_detailed: string | null;
  account_id: string;
  atleos_region: string | null;
  catm_region: string | null;
  age: number | null;
  name: string | null;
  type: string | null;
  account_type: string | null;
  reconciling_item_type: string | null;
  impact: string | null;
  rec_rejection_status: string;
  amount: number | null;
  dollar_bracket: string;
  short_description: string | null;
  source: string;
}

export interface DrilldownResult<T> {
  rows: T[];
  total: number;
  hasMore: boolean;
  nextCursor: number | null;
}

// =============================================================================
// FILTER OPTIONS
// =============================================================================

export interface ATRFilterOptions {
  periods: number[];                  // Available YYYYMM values
  sources: string[];                  // ['NCR', 'CATM']
  regions: string[];                  // NCR regions
  orgUnits: string[];                 // All organizational units
  departments: string[];              // NCR departments
  statuses: string[];
  statusesDetailed: string[];
  riskRatings: string[];
  ledgers: string[];
  companies: string[];
  preparers: string[];
  reviewers: string[];
  accountTypes: string[];             // ATR4
  itemTypes: string[];                // ATR4
  impacts: string[];                  // ATR4
  reconcilingItemTypes: string[];     // ATR4
  frequencies: string[];
}

// =============================================================================
// API RESPONSE WRAPPERS
// =============================================================================

export interface APIResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

// =============================================================================
// VALUE THRESHOLDS & AGING BUCKETS (CONSTANTS)
// =============================================================================

export const VALUE_THRESHOLDS = ['$<10K', '$10K-100K', '$>100K'] as const;
export type ValueThreshold = typeof VALUE_THRESHOLDS[number];

export const AGING_BUCKETS = ['Current', '1-30 Days', '31-60 Days', '61-90 Days', '91-180 Days', '180+ Days'] as const;
export type AgingBucket = typeof AGING_BUCKETS[number];

export const DAYS_LATE_BUCKETS = ['1', '2', '3', '4', '5-30', '30+'] as const;
export type DaysLateBucket = typeof DAYS_LATE_BUCKETS[number];

export const REJECTION_BUCKETS = ['Once', 'Twice', '3 Times', '5+ Times'] as const;
export type RejectionBucket = typeof REJECTION_BUCKETS[number];

export const STATUS_DETAILED_ORDER = [
  'With Preparer',
  'With Reviewer Level 1',
  'With Reviewer Level 2',
  'Closed',
  'Closed (Auto)'
] as const;

// =============================================================================
// HELPER TYPES
// =============================================================================

export type Granularity = 'summary' | 'detail';

export interface PeriodRange {
  start: number;                      // YYYYMM
  end: number;                        // YYYYMM
}

// For chart data transformation
export interface ChartDataPoint {
  name: string;
  value: number;
  [key: string]: string | number;
}

export interface StackedBarSeries {
  name: string;
  data: number[];
}

export interface StackedBarData {
  categories: string[];
  series: StackedBarSeries[];
}

// ============================================================================
// TABLE REGISTRY — Dashboard-used columns only (for fast, focused SQL generation)
// ============================================================================

import type { TableRegistryEntry } from "../types/types.js";

export const TABLE_REGISTRY: Map<string, TableRegistryEntry> = new Map();

// --- CLOSE TASKS ---
TABLE_REGISTRY.set("close_tasks", {
    name: "close_tasks",
    description:
        "Month-end financial close tasks. Each row is a task (parent or subtask) with status, timing, and assignment info. Used for tracking close progress, identifying overdue items, and measuring on-time completion rates.",
    primaryDimensions: ["status", "module", "close_day", "period", "assignee"],
    columns: [
        { name: "id", dataType: "INTEGER", nullable: false, description: "Unique task identifier" },
        { name: "close_day", dataType: "INTEGER", nullable: true, description: "The close calendar day number (1-15 typically)", sampleValues: ["1", "3", "5", "10"] },
        { name: "name", dataType: "TEXT", nullable: false, description: "Task name/title", sampleValues: ["Post Revenue Entries", "Reconcile AP"] },
        { name: "parent", dataType: "TEXT", nullable: true, description: "Parent task name (NULL = this is a parent task, non-NULL = this is a subtask)", sampleValues: [null, "Revenue Close", "AP Close"] },
        { name: "scheduled_completion_time", dataType: "TIMESTAMP", nullable: true, description: "When the task is due. Compare with actual_completion_time or NOW() to determine late/on-time." },
        { name: "end_date_deviation", dataType: "TEXT", nullable: true, description: "Alternative late indicator. Non-empty string = task was late.", sampleValues: ["", "2 days", "1 day"] },
        { name: "actual_completion_time", dataType: "TIMESTAMP", nullable: true, description: "When the task was actually completed (NULL = not yet completed)" },
        { name: "assignee", dataType: "TEXT", nullable: true, description: "Person assigned to the task" },
        { name: "module", dataType: "TEXT", nullable: true, description: "Business region/module", sampleValues: ["NAMER", "EMEA", "APAC", "Corporate"] },
        { name: "status", dataType: "VARCHAR(20)", nullable: false, description: "Task status: Open (in progress), Closed (completed), Pending (waiting)", sampleValues: ["Open", "Closed", "Pending"] },
        { name: "period", dataType: "TEXT", nullable: true, description: "Accounting period (MM-YYYY format)", sampleValues: ["01-2026", "12-2025", "03-2026"] },
        { name: "load_time", dataType: "TIMESTAMP", nullable: true, description: "When data was loaded into the system" },
    ],
    domainKnowledge: {},
});

// --- MANUAL JOURNAL ENTRIES (NCR Atleos) ---
// Only columns used in dashboard queries (30 of ~100+ total)
TABLE_REGISTRY.set("manual_journal_entries", {
    name: "manual_journal_entries",
    description:
        "NCR Atleos manual journal entry lines (~9M+ rows). Each row is one JE line (debit or credit). CRITICAL: Always filter by ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid'). Used for journal entry counts, dollar thresholds, user activity, and regional breakdowns.",
    primaryDimensions: [
        "accounting_period_year_month", "company_level_1_name", "ledger_based_region",
        "general_ledger_account_type_name", "natural_account_level_4_name",
        "ledger_type", "ledger_name", "poster_id", "is_reversal",
        "transaction_currency_code", "hfm_product_revenue_short_name",
    ],
    columns: [
        // Identifiers
        { name: "id", dataType: "SERIAL", nullable: false, description: "Row primary key (used for keyset pagination)" },
        { name: "journal_entry_header_identifier", dataType: "NUMERIC", nullable: false, description: "Unique ID per journal entry header. COUNT(DISTINCT journal_entry_header_identifier) = entry count." },
        { name: "journal_entry_header_name", dataType: "TEXT", nullable: true, description: "Header name of the journal entry" },
        { name: "journal_entry_batch_name", dataType: "TEXT", nullable: true, description: "Batch name. COUNT(DISTINCT batch_name) = batch count. Contains poster_id pattern." },

        // User Identity
        { name: "journal_entry_created_by_quicklook_id", dataType: "TEXT", nullable: true, description: "Creator QuicklookID (preferred). Use COALESCE(journal_entry_created_by_quicklook_id, poster_id) for user ID." },
        { name: "poster_id", dataType: "TEXT", nullable: true, description: "GENERATED: regex-extracted QuicklookID from batch_name. Fallback user identifier." },

        // Dates & Period
        { name: "gl_posted_date_utc", dataType: "DATE", nullable: true, description: "Posted date (UTC). Use COALESCE(gl_posted_date_utc, general_ledger_posted_date::date) for posted_date." },
        { name: "general_ledger_posted_date", dataType: "TIMESTAMP", nullable: true, description: "GL posted timestamp (fallback for gl_posted_date_utc)" },
        { name: "accounting_period_year_month", dataType: "INTEGER", nullable: true, description: "Period as YYYYMM integer (e.g., 202603). Primary period filter. ⚠️ NO separate 'accounting_period_year' or 'accounting_period_month' columns exist — this single column encodes both. Filter year 2026: BETWEEN 202601 AND 202612. Extract month: accounting_period_year_month % 100.", sampleValues: ["202601", "202603", "202512"] },
        { name: "accounting_year", dataType: "INTEGER", nullable: true, description: "Fiscal year integer (e.g., 2026). Use for year-only filtering. ⚠️ This is NOT 'accounting_period_year' — that column does NOT exist.", sampleValues: ["2025", "2026"] },

        // Region Dimensions (two sources)
        { name: "company_level_1_name", dataType: "TEXT", nullable: true, description: "Region via Oracle hierarchy. Values: 'North America Region', 'Europe Region', 'Asia Pacific Region', 'Middle East and Africa Region', 'CALA Region'", sampleValues: ["North America Region", "Europe Region", "Asia Pacific Region"] },
        { name: "ledger_based_region", dataType: "TEXT", nullable: true, description: "Region from ledger_region_map. Values: 'NAMER', 'Europe', 'APAC', 'MEA', 'CLA'", sampleValues: ["NAMER", "Europe", "APAC", "MEA", "CLA"] },

        // Key Dimensions
        { name: "general_ledger_account_type_name", dataType: "TEXT", nullable: true, description: "GL account type", sampleValues: ["Expense", "Asset", "Liability", "Revenue", "Owners Equity"] },
        { name: "natural_account_level_3_name", dataType: "TEXT", nullable: true, description: "Natural account hierarchy level 3" },
        { name: "natural_account_level_4_name", dataType: "TEXT", nullable: true, description: "Natural account hierarchy level 4 (primary account dimension)" },
        { name: "natural_account_level_5_name", dataType: "TEXT", nullable: true, description: "Natural account hierarchy level 5" },
        { name: "department_level_3_name", dataType: "TEXT", nullable: true, description: "Department hierarchy level 3" },
        { name: "department_level_4_name", dataType: "TEXT", nullable: true, description: "Department hierarchy level 4 (primary department dimension)" },
        { name: "department_level_5_name", dataType: "TEXT", nullable: true, description: "Department hierarchy level 5" },
        { name: "hfm_product_revenue_short_name", dataType: "TEXT", nullable: true, description: "HFM product revenue (key product dimension)" },
        { name: "company_name", dataType: "TEXT", nullable: true, description: "Company/entity name" },
        { name: "company_code", dataType: "TEXT", nullable: true, description: "Company code" },

        // Ledger & Type
        { name: "ledger_name", dataType: "TEXT", nullable: true, description: "Ledger name (e.g., ATMUS-PL-USD)", sampleValues: ["ATMUS-PL-USD", "ATMGB-PL-GBP", "ATM Consol Hybrid"] },
        { name: "ledger_type", dataType: "TEXT", nullable: true, description: "GENERATED: 'Primary Ledger', 'Secondary Ledger', 'ATM Management Ledger', 'ATM Consol Hybrid'. HARD FILTER: WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')", sampleValues: ["Primary Ledger", "ATM Consol Hybrid"] },

        // Currency & Amounts
        { name: "transaction_currency_code", dataType: "TEXT", nullable: true, description: "Currency code. STAT = statistical (exclude from USD sums via CASE, not WHERE).", sampleValues: ["USD", "EUR", "GBP", "STAT"] },
        { name: "journal_entry_debit_amount_usd", dataType: "NUMERIC", nullable: true, description: "Debit in USD" },
        { name: "journal_entry_credit_amount_usd", dataType: "NUMERIC", nullable: true, description: "Credit in USD" },
        { name: "journal_entry_net_amount_usd", dataType: "NUMERIC", nullable: true, description: "Net (Debit - Credit) in USD. Used for dollar threshold buckets." },

        // Flags & Details
        { name: "is_reversal", dataType: "BOOLEAN", nullable: true, description: "GENERATED: true if batch_name starts with 'Reverses'. Default: exclude (WHERE is_reversal = false OR is_reversal IS NULL)." },
        { name: "journal_entry_line_description", dataType: "TEXT", nullable: true, description: "Line description (shown in drilldown)" },
        { name: "load_time", dataType: "TIMESTAMP", nullable: true, description: "ETL load timestamp (MAX for last refresh)" },

        // Chart of Accounts / "FML string" — 7-segment Flexfield code
        { name: "seven_segment_fml", dataType: "TEXT", nullable: true, description: "⚠️ ALWAYS NULL — never populated by ETL, do not use. To build the 7-segment FML/COA string, concatenate the *_code columns below in this order: company_code-department_code-natural_account_code-analysis_code-industry_code-geography_code-intercompany_code." },
        { name: "department_code", dataType: "TEXT", nullable: true, description: "Segment 2 of the 7-segment COA code." },
        { name: "natural_account_code", dataType: "TEXT", nullable: true, description: "Segment 3 of the 7-segment COA code (raw natural account code; natural_account_level_4_name is its business-friendly rollup)." },
        { name: "analysis_code", dataType: "TEXT", nullable: true, description: "Segment 4 of the 7-segment COA code." },
        { name: "industry_code", dataType: "TEXT", nullable: true, description: "Segment 5 of the 7-segment COA code." },
        { name: "geography_code", dataType: "TEXT", nullable: true, description: "Segment 6 of the 7-segment COA code." },
        { name: "intercompany_code", dataType: "TEXT", nullable: true, description: "Segment 7 of the 7-segment COA code." },

        // Raw GL account / approval / source (beyond the pre-rolled-up dashboard dimensions)
        { name: "account_number", dataType: "TEXT", nullable: true, description: "Raw GL account number (~31% populated — not every row has one)." },
        { name: "account_name", dataType: "TEXT", nullable: true, description: "Raw GL account name paired with account_number." },
        { name: "journal_approval_status_name", dataType: "TEXT", nullable: true, description: "Current approval status of the journal (e.g. Approved, Pending). For the full approve/post/reverse audit trail per batch, prefer joining journal_audit_actions instead." },
        { name: "journal_approved_by", dataType: "TEXT", nullable: true, description: "Name/id of the approver for the current approval status." },
        { name: "journal_entry_source_name", dataType: "TEXT", nullable: true, description: "Source system that created the journal entry (e.g. Spreadsheet, Manual, interface name)." },
    ],
    domainKnowledge: {},
});

// --- CATM MANUAL JOURNAL ENTRIES (CardTronics / Oracle ERP) ---
// Only columns used in dashboard queries (20 of ~55 total)
TABLE_REGISTRY.set("catm_manual_journal_entries", {
    name: "catm_manual_journal_entries",
    description:
        "CATM (CardTronics) Oracle ERP manual journal entry lines. Each row is one JE line. Used for CATM journal counts, source/category breakdowns, user activity, and reversal analysis.",
    primaryDimensions: [
        "accounting_period", "je_source", "je_category", "ledger_name",
        "segment1", "poster_id", "is_reversal", "act_type",
    ],
    columns: [
        // Entry Identifiers
        { name: "je_header_id", dataType: "TEXT", nullable: true, description: "Unique journal entry header ID. COUNT(DISTINCT je_header_id) = entry count." },
        { name: "batch_name", dataType: "TEXT", nullable: true, description: "Batch name. COUNT(DISTINCT batch_name) = batch count. Starts with 'reverses' if reversal." },

        // Period & Dates
        { name: "accounting_period", dataType: "INTEGER", nullable: true, description: "GENERATED: YYYYMM integer (period_year * 100 + period_num). Primary period filter.", sampleValues: ["202601", "202603"] },
        { name: "period_name", dataType: "TEXT", nullable: true, description: "Period name (e.g., 'Mar-26')", sampleValues: ["Jan-26", "Feb-26", "Mar-26"] },
        { name: "period_year", dataType: "INTEGER", nullable: true, description: "Period year (e.g., 2026)" },
        { name: "posted_date", dataType: "TIMESTAMP", nullable: true, description: "When entry was posted (used for date range filters)" },

        // Source & Category
        { name: "je_source", dataType: "TEXT", nullable: true, description: "Source system", sampleValues: ["Manual", "Spreadsheet", "Inventory", "Payables"] },
        { name: "je_category", dataType: "TEXT", nullable: true, description: "Entry category", sampleValues: ["Adjustment", "Accrual", "Reclass"] },
        { name: "act_type", dataType: "TEXT", nullable: true, description: "Actual/Budget type", sampleValues: ["A", "E"] },

        // Ledger
        { name: "ledger_name", dataType: "TEXT", nullable: true, description: "Ledger name" },
        { name: "ledger_currency", dataType: "TEXT", nullable: true, description: "Ledger currency code" },

        // Segments
        { name: "segment1", dataType: "TEXT", nullable: true, description: "Segment 1 — Company code", sampleValues: ["1100", "1200", "1150"] },
        { name: "segment3", dataType: "TEXT", nullable: true, description: "Segment 3 — Natural Account" },

        // Amounts
        { name: "accounted_dr", dataType: "NUMERIC", nullable: true, description: "Debit in ledger currency" },
        { name: "accounted_cr", dataType: "NUMERIC", nullable: true, description: "Credit in ledger currency" },
        { name: "net_amount", dataType: "NUMERIC", nullable: true, description: "GENERATED: accounted_dr - accounted_cr" },

        // User
        { name: "created_by", dataType: "TEXT", nullable: true, description: "Creator email (e.g., nn185117@ncratleos.com)" },
        { name: "poster_id", dataType: "TEXT", nullable: true, description: "GENERATED: LOWER(SPLIT_PART(created_by, '@', 1)). JOIN with employee_hierarchy using UPPER(poster_id)." },

        // Flags
        { name: "is_reversal", dataType: "BOOLEAN", nullable: true, description: "GENERATED: true if batch/jrnl name starts with 'reverses'. Default: exclude." },
        { name: "load_time", dataType: "TIMESTAMP", nullable: true, description: "ETL load timestamp" },
    ],
    domainKnowledge: {},
});

// --- ACCOUNT RECONCILIATIONS ATR2 (NCR + CATM) ---
// Only columns used in dashboard queries (21 of ~35 total)
TABLE_REGISTRY.set("account_reconciliations_atr2", {
    name: "account_reconciliations_atr2",
    description:
        "Account reconciliation summaries. One row per account per period. Unified NCR + CATM data. Used for status tracking (Closed/Open/Pending), overdue monitoring, pct_closed KPIs, rejection analysis, and preparer workflows.",
    primaryDimensions: [
        "period_year_month", "source", "status", "risk_rating",
        "region", "department", "organizational_unit", "preparer",
    ],
    columns: [
        { name: "id", dataType: "SERIAL", nullable: false, description: "Row primary key" },
        { name: "source", dataType: "TEXT", nullable: false, description: "Data source: 'NCR' or 'CATM'. Always filter by source.", sampleValues: ["NCR", "CATM"] },
        { name: "period_year_month", dataType: "INTEGER", nullable: true, description: "Normalized YYYYMM integer. Primary period filter.", sampleValues: ["202601", "202602", "202603"] },
        { name: "status", dataType: "TEXT", nullable: true, description: "Reconciliation status", sampleValues: ["Closed", "Open", "Pending"] },
        { name: "status_detailed", dataType: "TEXT", nullable: true, description: "Detailed status (e.g., 'Closed - Late')", sampleValues: ["Closed", "Closed - Late", "Open"] },
        { name: "risk_rating", dataType: "TEXT", nullable: true, description: "'Key' or 'Non-Key'", sampleValues: ["Key", "Non-Key"] },
        { name: "region", dataType: "TEXT", nullable: true, description: "Geographic region (NCR-only)", sampleValues: ["APAC", "EUROPE", "NAMER", "CLA", "MEA"] },
        { name: "organizational_unit", dataType: "TEXT", nullable: true, description: "NCR: entity name. CATM: regional grouping.", sampleValues: ["NCR Corporation", "EMEA", "Asia Pacific"] },
        { name: "department", dataType: "TEXT", nullable: true, description: "Department (NCR-only)", sampleValues: ["GL", "Tax", "IRA", "FA", "AR", "AP"] },
        { name: "ledger", dataType: "TEXT", nullable: true, description: "Ledger code (NCR-only)" },
        { name: "company", dataType: "TEXT", nullable: true, description: "Company code (NCR-only)" },
        { name: "account_id", dataType: "TEXT", nullable: true, description: "Unique account identifier" },
        { name: "name", dataType: "TEXT", nullable: true, description: "Account/reconciliation name" },
        { name: "preparer", dataType: "TEXT", nullable: true, description: "Preparer name" },
        { name: "reviewer_1", dataType: "TEXT", nullable: true, description: "First reviewer name" },
        { name: "reviewer_2", dataType: "TEXT", nullable: true, description: "Second reviewer name" },
        { name: "preparer_frequency", dataType: "TEXT", nullable: true, description: "Reconciliation frequency", sampleValues: ["Monthly", "Quarterly A", "Quarterly B"] },
        { name: "days_overdue", dataType: "INTEGER", nullable: true, description: "Days past deadline (0 = on time, >0 = late)" },
        { name: "rejections_count", dataType: "INTEGER", nullable: true, description: "Times rejected (0 = no rejections)" },
        { name: "source_system_balance_functional", dataType: "DECIMAL(38,6)", nullable: true, description: "Source system balance in functional currency" },
        { name: "load_time", dataType: "TIMESTAMPTZ", nullable: true, description: "Load timestamp" },
    ],
    domainKnowledge: {},
});

// --- RECONCILIATION DETAILS ATR4 (NCR + CATM) ---
// Only columns used in dashboard queries (19 of ~30 total)
TABLE_REGISTRY.set("reconciliation_details_atr4", {
    name: "reconciliation_details_atr4",
    description:
        "Reconciliation line-item details. Multiple rows per account: balance explanations and adjustments. Used for rec-items counting, aging analysis, value tracking, and drill-down. CRITICAL: For rec_items, filter type IN ('Adjustment to Source System', 'Adjustment to Subsystem') AND exclude 'Timing Variance'.",
    primaryDimensions: [
        "period_year_month", "source", "type", "account_type",
        "region", "impact", "reconciling_item_type",
    ],
    columns: [
        { name: "id", dataType: "SERIAL", nullable: false, description: "Row primary key" },
        { name: "source", dataType: "TEXT", nullable: false, description: "'NCR' or 'CATM'. Always filter by source.", sampleValues: ["NCR", "CATM"] },
        { name: "period_year_month", dataType: "INTEGER", nullable: true, description: "Normalized YYYYMM integer. Primary period filter.", sampleValues: ["202601", "202602"] },
        { name: "status", dataType: "TEXT", nullable: true, description: "Reconciliation status", sampleValues: ["Closed", "Open"] },
        { name: "status_detailed", dataType: "TEXT", nullable: true, description: "Detailed status" },
        { name: "region", dataType: "TEXT", nullable: true, description: "Geographic region (NCR-only)", sampleValues: ["APAC", "EUROPE", "NAMER", "CLA", "MEA"] },
        { name: "organizational_unit", dataType: "TEXT", nullable: true, description: "NCR: entity. CATM: regional grouping." },
        { name: "account_id", dataType: "TEXT", nullable: true, description: "Unique account identifier" },
        { name: "account_type", dataType: "TEXT", nullable: true, description: "Account classification", sampleValues: ["Other Assets", "Cash & cash equivalents", "Accounts Receivable", "Accrued Expenses"] },
        { name: "name", dataType: "TEXT", nullable: true, description: "Account/reconciliation name" },
        { name: "type", dataType: "TEXT", nullable: false, description: "Line item type. CRITICAL for rec_items filtering.", sampleValues: ["Balance Explanation", "Adjustment to Source System", "Adjustment to Subsystem"] },
        { name: "reconciling_item_type", dataType: "TEXT", nullable: true, description: "Item classification. EXCLUDE 'Timing Variance' for rec_items.", sampleValues: ["Required Adjustment", "Timing Variance"] },
        { name: "impact", dataType: "TEXT", nullable: true, description: "Financial statement impact (NCR-only)", sampleValues: ["Balance Sheet", "Income Statement"] },
        { name: "rejections_count", dataType: "INTEGER", nullable: true, description: "Preparer rejection count" },
        { name: "age", dataType: "INTEGER", nullable: true, description: "Age in days of reconciling item. Used for aging buckets (0-30, 31-60, 61-90, 91-180, 180+)." },
        { name: "amount_functional", dataType: "DECIMAL(38,6)", nullable: true, description: "Line item amount in functional currency" },
        { name: "amount_reporting", dataType: "DECIMAL(38,6)", nullable: true, description: "Line item amount in reporting currency (NCR-only, typically USD)" },
        { name: "source_system_balance_functional_currency", dataType: "TEXT", nullable: true, description: "Functional balance currency (used for CATM FX conversion)" },
        { name: "short_description", dataType: "TEXT", nullable: true, description: "Brief line item description (drilldown)" },
    ],
    domainKnowledge: {},
});

// ============================================================================
// MJE MATERIALIZED VIEWS — pre-aggregated query targets (backend/postgres-init/13-mje-materialized-views.sql)
// All 13 are already filtered WHERE ledger_type IN ('Primary Ledger','ATM Consol Hybrid')
// AND is_reversal IS NOT TRUE — do NOT re-apply those filters when querying these views.
// Prefer these over manual_journal_entries when the question's grouping matches one
// of these exactly (much faster than scanning the ~9M-row base table).
// ============================================================================

const MV_PREFIX =
    "Pre-aggregated materialized view (already filtered: ledger_type IN ('Primary Ledger','ATM Consol Hybrid') AND is_reversal IS NOT TRUE — do not re-apply those filters). ";

TABLE_REGISTRY.set("mv_mje_kpis_by_period", {
    name: "mv_mje_kpis_by_period",
    description: MV_PREFIX + "One row per period. Use for period-level KPI questions (counts, USD volume, unique dimension counts) instead of aggregating manual_journal_entries.",
    primaryDimensions: ["period"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct journal_entry_batch_name count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Distinct journal_entry_header_identifier count (journal entry count)" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "Row count (JE lines)" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT currency excluded" },
        { name: "total_debits_usd", dataType: "NUMERIC", nullable: true, description: "Sum of debit USD amounts, STAT excluded" },
        { name: "total_credits_usd", dataType: "NUMERIC", nullable: true, description: "Sum of credit USD amounts, STAT excluded" },
        { name: "unique_users", dataType: "INTEGER", nullable: true, description: "Distinct posters (created_by_quicklook_id/poster_id)" },
        { name: "unique_regions", dataType: "INTEGER", nullable: true, description: "Distinct ledger_based_region count" },
        { name: "unique_accounts", dataType: "INTEGER", nullable: true, description: "Distinct natural_account_level_4_name count" },
        { name: "unique_entry_types", dataType: "INTEGER", nullable: true, description: "Distinct general_ledger_account_type_name count" },
        { name: "unique_currencies", dataType: "INTEGER", nullable: true, description: "Distinct transaction_currency_code count" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_region_breakdown", {
    name: "mv_mje_region_breakdown",
    description: MV_PREFIX + "One row per period x region. Use for region-level KPI/comparison questions.",
    primaryDimensions: ["period", "region"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "region", dataType: "TEXT", nullable: true, description: "ledger_based_region", sampleValues: ["NAMER", "Europe", "APAC", "MEA", "CLA"] },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
        { name: "unique_users", dataType: "INTEGER", nullable: true, description: "Distinct poster count" },
        { name: "unique_accounts", dataType: "INTEGER", nullable: true, description: "Distinct natural_account_level_4_name count" },
        { name: "unique_entry_types", dataType: "INTEGER", nullable: true, description: "Distinct entry type count" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_region_entry_type", {
    name: "mv_mje_region_entry_type",
    description: MV_PREFIX + "One row per period x region x entry_type. Use for region+entry-type cross-breakdowns.",
    primaryDimensions: ["period", "region", "entry_type"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "region", dataType: "TEXT", nullable: true, description: "ledger_based_region" },
        { name: "entry_type", dataType: "TEXT", nullable: true, description: "general_ledger_account_type_name", sampleValues: ["Expense", "Asset", "Liability", "Revenue"] },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_entry_type_trends", {
    name: "mv_mje_entry_type_trends",
    description: MV_PREFIX + "One row per week_start x period x entry_type. Use for week-level trend questions.",
    primaryDimensions: ["week_start", "period", "entry_type"],
    columns: [
        { name: "week_start", dataType: "DATE", nullable: false, description: "Monday of the ISO week (DATE_TRUNC('week', posted_date))" },
        { name: "period", dataType: "INTEGER", nullable: true, description: "accounting_period_year_month (YYYYMM)" },
        { name: "entry_type", dataType: "TEXT", nullable: true, description: "general_ledger_account_type_name" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_top_accounts", {
    name: "mv_mje_top_accounts",
    description: MV_PREFIX + "One row per period x account. Use for 'top accounts by volume/count' questions — ORDER BY batch_count/header_count/usd_volume DESC.",
    primaryDimensions: ["period", "account"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "account", dataType: "TEXT", nullable: true, description: "natural_account_level_4_name" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
        { name: "total_debits", dataType: "NUMERIC", nullable: true, description: "Sum of debit USD amounts, STAT excluded" },
        { name: "total_credits", dataType: "NUMERIC", nullable: true, description: "Sum of credit USD amounts, STAT excluded" },
        { name: "unique_users", dataType: "INTEGER", nullable: true, description: "Distinct poster count" },
        { name: "unique_regions", dataType: "INTEGER", nullable: true, description: "Distinct region count" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_dollar_threshold", {
    name: "mv_mje_dollar_threshold",
    description: MV_PREFIX + "One row per period x region x bucket_id. bucket_id 1-14 maps to dollar ranges: 1=Under $100, 2=$100-$500, 3=$500-$1K, 4=$1K-$5K, 5=$5K-$10K, 6=$10K-$50K, 7=$50K-$100K, 8=$100K-$500K, 9=$500K-$1M, 10=$1M-$2M, 11=$2M-$5M, 12=$5M-$10M, 13=$10M-$15M, 14=Over $15M. Bucketing is per-batch ABS(SUM(net USD amount)).",
    primaryDimensions: ["period", "region", "bucket_id"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "region", dataType: "TEXT", nullable: true, description: "ledger_based_region" },
        { name: "bucket_id", dataType: "INTEGER", nullable: false, description: "Dollar threshold bucket, 1-14 (see table description for ranges)", sampleValues: ["1", "7", "14"] },
        { name: "journal_count", dataType: "INTEGER", nullable: true, description: "Number of batches falling in this bucket" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_hfm_products", {
    name: "mv_mje_hfm_products",
    description: MV_PREFIX + "One row per period x hfm_product. Use for product-revenue breakdown questions.",
    primaryDimensions: ["period", "hfm_product"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "hfm_product", dataType: "TEXT", nullable: true, description: "hfm_product_revenue_short_name" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
        { name: "unique_users", dataType: "INTEGER", nullable: true, description: "Distinct poster count" },
        { name: "unique_regions", dataType: "INTEGER", nullable: true, description: "Distinct region count" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_departments", {
    name: "mv_mje_departments",
    description: MV_PREFIX + "One row per period x department. Use for department breakdown questions.",
    primaryDimensions: ["period", "department"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "department", dataType: "TEXT", nullable: true, description: "department_level_4_name" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
        { name: "unique_users", dataType: "INTEGER", nullable: true, description: "Distinct poster count" },
        { name: "unique_regions", dataType: "INTEGER", nullable: true, description: "Distinct region count" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_user_activity", {
    name: "mv_mje_user_activity",
    description: MV_PREFIX + "One row per period x user_id. Use for 'top users/posters' or per-user activity questions — ORDER BY batch_count/header_count DESC.",
    primaryDimensions: ["period", "user_id"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "user_id", dataType: "TEXT", nullable: true, description: "COALESCE(journal_entry_created_by_quicklook_id, poster_id). Join to employee_hierarchy on UPPER(user_id) = quicklook_id for the employee name." },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
        { name: "unique_accounts", dataType: "INTEGER", nullable: true, description: "Distinct account count" },
        { name: "unique_regions", dataType: "INTEGER", nullable: true, description: "Distinct region count" },
        { name: "unique_entry_types", dataType: "INTEGER", nullable: true, description: "Distinct entry type count" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_region_day_heatmap", {
    name: "mv_mje_region_day_heatmap",
    description: MV_PREFIX + "One row per posted_date x period x region. Use for day-of-week / daily-activity heatmap questions.",
    primaryDimensions: ["posted_date", "period", "region"],
    columns: [
        { name: "posted_date", dataType: "DATE", nullable: true, description: "COALESCE(gl_posted_date_utc, general_ledger_posted_date::date)" },
        { name: "period", dataType: "INTEGER", nullable: true, description: "accounting_period_year_month (YYYYMM)" },
        { name: "region", dataType: "TEXT", nullable: true, description: "ledger_based_region" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_cross_matrix", {
    name: "mv_mje_cross_matrix",
    description: MV_PREFIX + "One row per period x region x entry_type x account. Use for multi-dimensional cross-tab / pivot questions spanning all four dimensions at once.",
    primaryDimensions: ["period", "region", "entry_type", "account"],
    columns: [
        { name: "period", dataType: "INTEGER", nullable: false, description: "accounting_period_year_month (YYYYMM)" },
        { name: "region", dataType: "TEXT", nullable: true, description: "ledger_based_region" },
        { name: "entry_type", dataType: "TEXT", nullable: true, description: "general_ledger_account_type_name" },
        { name: "account", dataType: "TEXT", nullable: true, description: "natural_account_level_4_name" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
        { name: "usd_volume", dataType: "NUMERIC", nullable: true, description: "Sum of ABS(net USD amount), STAT excluded" },
        { name: "total_debits", dataType: "NUMERIC", nullable: true, description: "Sum of debit USD amounts, STAT excluded" },
        { name: "total_credits", dataType: "NUMERIC", nullable: true, description: "Sum of credit USD amounts, STAT excluded" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_user_company_trend", {
    name: "mv_mje_user_company_trend",
    description: MV_PREFIX + "One row per week_start x period x user_id x company_name. Use for per-user, per-company weekly trend questions.",
    primaryDimensions: ["week_start", "period", "user_id", "company_name"],
    columns: [
        { name: "week_start", dataType: "DATE", nullable: false, description: "Monday of the ISO week (DATE_TRUNC('week', posted_date))" },
        { name: "period", dataType: "INTEGER", nullable: true, description: "accounting_period_year_month (YYYYMM)" },
        { name: "user_id", dataType: "TEXT", nullable: true, description: "COALESCE(journal_entry_created_by_quicklook_id, poster_id)" },
        { name: "company_name", dataType: "TEXT", nullable: true, description: "company_name" },
        { name: "batch_count", dataType: "INTEGER", nullable: true, description: "Distinct batch count" },
        { name: "header_count", dataType: "INTEGER", nullable: true, description: "Journal entry count" },
        { name: "line_count", dataType: "INTEGER", nullable: true, description: "JE line row count" },
    ],
    domainKnowledge: {},
});

TABLE_REGISTRY.set("mv_mje_filter_options", {
    name: "mv_mje_filter_options",
    description: MV_PREFIX + "EAV-shaped lookup table (NOT a metrics table): one row per (dimension, value) pair listing every distinct value seen for each filterable dimension. Use ONLY to check what values exist for a dimension (e.g. WHERE dimension = 'region'); for frequency-ranked distinct values on any column, prefer the text2sql_get_distinct_values tool instead.",
    primaryDimensions: ["dimension"],
    columns: [
        { name: "dimension", dataType: "TEXT", nullable: false, description: "Which filter dimension this row describes", sampleValues: ["region", "ledger_based_region", "entry_type", "currency", "account", "hfm_product", "period", "year", "department", "ledger_name", "ledger_type", "hr_department", "poster_id"] },
        { name: "value", dataType: "TEXT", nullable: true, description: "One distinct value seen for that dimension" },
        { name: "extra", dataType: "TEXT", nullable: true, description: "Extra context for some dimensions (e.g. employee_name when dimension='poster_id')" },
    ],
    domainKnowledge: {},
});
// ============================================================================
// DOMAIN KNOWLEDGE BY TABLE AND TOPIC
// Comprehensive rules, patterns, and example SQL for each table.
// ============================================================================

export const KNOWLEDGE: Record<string, Record<string, string>> = {
    close_tasks: {
        timing: `## Task Timing Calculations

### Closed Tasks — On Time:
\`\`\`sql
WHERE status = 'Closed'
  AND actual_completion_time <= scheduled_completion_time
\`\`\`

### Closed Tasks — Late:
\`\`\`sql
WHERE status = 'Closed'
  AND actual_completion_time > scheduled_completion_time
\`\`\`

### Open Tasks — Currently Overdue:
\`\`\`sql
WHERE status = 'Open'
  AND scheduled_completion_time IS NOT NULL
  AND NOW() > scheduled_completion_time
\`\`\`

### Alternative using end_date_deviation:
\`\`\`sql
-- Non-empty end_date_deviation means the task was/is late
WHERE end_date_deviation IS NOT NULL AND end_date_deviation <> ''
\`\`\`

### IMPORTANT: Always include scheduled_completion_time IS NOT NULL
Tasks without a schedule cannot be classified as late or on-time.`,

        status: `## Status Definitions

- **Open**: Task is in progress, not yet completed
- **Closed**: Task is completed
- **Pending**: Task is waiting/blocked

### Counting patterns:
\`\`\`sql
-- Count by status
SELECT status, COUNT(*) as task_count FROM close_tasks GROUP BY status

-- Parent tasks only (top-level):
WHERE parent IS NULL

-- Subtasks only:
WHERE parent IS NOT NULL
\`\`\``,

        hierarchy: `## Task Hierarchy

- **Parent tasks**: Rows where \`parent IS NULL\`
- **Subtasks**: Rows where \`parent IS NOT NULL\` (parent column = name of the parent task)

### IMPORTANT: When counting "tasks", clarify whether you mean parent tasks, subtasks, or both.
\`\`\`sql
-- Count parent tasks by module
SELECT module, COUNT(*) FROM close_tasks WHERE parent IS NULL GROUP BY module

-- Count all tasks (parent + sub)
SELECT module, COUNT(*) FROM close_tasks GROUP BY module
\`\`\``,

        date_filtering: `## Date/Period Filtering

Period format is 'MM-YYYY' (e.g., '01-2026' for January 2026).

\`\`\`sql
-- Current period
WHERE period = '01-2026'

-- Multiple periods
WHERE period IN ('01-2026', '02-2026', '03-2026')

-- By close day
WHERE close_day BETWEEN 1 AND 5
\`\`\`

### IMPORTANT: period is TEXT, not a date type. Use exact string matching.`,

        regions: `## Region/Module Values

The \`module\` column contains business region codes:
- NAMER (North America)
- EMEA (Europe, Middle East, Africa)
- APAC (Asia Pacific)
- Corporate
- Other region-specific values

### IMPORTANT: Always use exact values. Call text2sql_get_distinct_values('close_tasks', 'module') if unsure.`,
    },

    // ========================================================================
    // MANUAL JOURNAL ENTRIES (NCR Atleos)
    // ========================================================================
    manual_journal_entries: {
        chart_of_accounts: `## Chart of Accounts / "FML string" — CRITICAL

### seven_segment_fml is ALWAYS NULL
The column literally named \`seven_segment_fml\` is never populated by ETL — 0 of
4.38M rows have a value. NEVER select or filter on it; it will silently return
NULL/no rows, not an error.

### Build the FML/COA string yourself instead
Concatenate the 7 segment code columns in this exact order:
\`\`\`sql
company_code || '-' || department_code || '-' || natural_account_code || '-' ||
analysis_code || '-' || industry_code || '-' || geography_code || '-' || intercompany_code
  AS fml_string
\`\`\`
- \`company_code\` is always populated; the other segment codes may be sparse depending on account type.
- Each \`*_code\` has a paired \`*_name\` column (e.g. \`natural_account_code\`/\`natural_account_name\`... actually the friendly rollups are \`natural_account_level_3/4/5_name\`, \`department_level_3/4/5_name\`) for a human-readable label instead of the raw code.

### Repeat-count-by-period pattern (e.g. "which journal headers repeat across all periods present in 2026")
\`\`\`sql
SELECT journal_entry_header_identifier,
       company_code || '-' || department_code || '-' || natural_account_code || '-' ||
       analysis_code || '-' || industry_code || '-' || geography_code || '-' || intercompany_code AS fml_string,
       COUNT(DISTINCT accounting_period_year_month) AS periods_present
FROM manual_journal_entries
WHERE accounting_year = 2026 AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND (is_reversal = false OR is_reversal IS NULL)
GROUP BY journal_entry_header_identifier, fml_string
ORDER BY periods_present DESC;
\`\`\`
"Repeat over all periods present" means \`periods_present\` equals the count of
distinct \`accounting_period_year_month\` values that actually exist in the data
for 2026 so far — not necessarily 12, since the current year may be in progress.`,

        counting: `## Counting Rules — CRITICAL

### Journal Entry Count (unique journals) — DEFAULT:
\`\`\`sql
COUNT(DISTINCT journal_entry_header_identifier) as journal_count
\`\`\`

### Line Count (individual debit/credit lines):
\`\`\`sql
COUNT(*) as line_count
\`\`\`

### Batch Count (distinct batch names):
\`\`\`sql
COUNT(DISTINCT journal_entry_batch_name) as batch_count
\`\`\`

### USD Volume (total absolute USD net amount, excluding STAT):
\`\`\`sql
COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) as usd_volume
\`\`\`

### CRITICAL:
- "How many journal entries" = COUNT(DISTINCT journal_entry_header_identifier), NOT COUNT(*)
- COUNT(*) gives LINES (10-50x larger than entry count)
- For USD sums: always exclude STAT rows inline with CASE (not WHERE) so counts remain accurate
- For period + count: GROUP BY accounting_period_year_month`,

        ledger_filtering: `## Ledger Type Filter — MANDATORY

### HARD FILTER on virtually ALL MJE dashboard queries:
\`\`\`sql
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
\`\`\`

### Ledger Type Values (GENERATED column from ledger_name):
- **Primary Ledger**: ledger_name contains '-PL-' (e.g., ATMUS-PL-USD)
- **Secondary Ledger**: ledger_name contains '-SL-' (e.g., ATMUS-SL-USD)
- **ATM Management Ledger**: exact match
- **ATM Consol Hybrid**: exact match

### IMPORTANT: Unless user explicitly asks about secondary ledger or all ledger types,
always include: WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')

### Example — KPI with ledger filter:
\`\`\`sql
SELECT
  accounting_period_year_month as period,
  COUNT(DISTINCT journal_entry_header_identifier)::int as header_count
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND accounting_period_year_month = 202603
GROUP BY accounting_period_year_month
\`\`\``,

        amounts: `## Amount Columns & Dollar Threshold Buckets

### Three currency layers:
- **Entered**: Original transaction currency (journal_entry_*_amount_entered)
- **Functional**: Local ledger currency (journal_entry_*_amount_functional)
- **USD**: Converted to USD (journal_entry_*_amount_usd) — use for cross-currency comparison

### STAT Currency Rule:
STAT = statistical entries (non-monetary). Exclude from USD sums but NOT from counts:
\`\`\`sql
-- Correct: inline CASE excludes STAT from sums, keeps all rows for counts
SELECT
  COUNT(DISTINCT journal_entry_header_identifier) as count,
  COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) as usd_volume
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
\`\`\`

### Dollar Threshold by Region — 14 Bucket System:
\`\`\`sql
CASE
  WHEN amt < 100 THEN 'Under $100'
  WHEN amt < 500 THEN '$100 - $500'
  WHEN amt < 1000 THEN '$500 - $1,000'
  WHEN amt < 5000 THEN '$1,000 - $5,000'
  WHEN amt < 10000 THEN '$5,000 - $10,000'
  WHEN amt < 50000 THEN '$10,000 - $50,000'
  WHEN amt < 100000 THEN '$50,000 - $100,000'
  WHEN amt < 500000 THEN '$100,000 - $500,000'
  WHEN amt < 1000000 THEN '$500,000 - $1,000,000'
  WHEN amt < 2000000 THEN '$1,000,000 - $2,000,000'
  WHEN amt < 5000000 THEN '$2,000,000 - $5,000,000'
  WHEN amt < 10000000 THEN '$5,000,000 - $10,000,000'
  WHEN amt < 15000000 THEN '$10,000,000 - $15,000,000'
  ELSE 'Over $15,000,000'
END

-- Where amt = ABS(SUM(journal_entry_net_amount_usd)) per header
\`\`\`

### Dollar Threshold by Company — 7 Bucket System:
\`\`\`sql
CASE
  WHEN amt < 500000 THEN 'Under $500K'
  WHEN amt < 1000000 THEN '$500K - $1M'
  WHEN amt < 2000000 THEN '$1M - $2M'
  WHEN amt < 5000000 THEN '$2M - $5M'
  WHEN amt < 10000000 THEN '$5M - $10M'
  WHEN amt < 15000000 THEN '$10M - $15M'
  ELSE 'Over $15M'
END
\`\`\`

### Threshold Column Types:
- **net**: ABS(journal_entry_net_amount_usd) per header
- **debit**: journal_entry_debit_amount_usd per header
- **credit**: journal_entry_credit_amount_usd per header
- **smart** (default): COALESCE(debit, credit, net) — prefers non-zero debit first`,

        reversals: `## Reversal Handling

### Detection (GENERATED column):
is_reversal = true when journal_entry_batch_name starts with 'Reverses' (case-insensitive)

### Three modes:
- **Exclude** (default for most queries): WHERE (is_reversal = false OR is_reversal IS NULL)
- **Include**: No filter on is_reversal
- **Only reversals**: WHERE is_reversal = true

### IMPORTANT: Default behavior is EXCLUDE reversals unless user specifically asks about them.

### Example:
\`\`\`sql
SELECT accounting_period_year_month,
  COUNT(DISTINCT journal_entry_header_identifier) as count
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND (is_reversal = false OR is_reversal IS NULL)
GROUP BY accounting_period_year_month
\`\`\``,

        date_filtering: `## Date & Period Filtering

### Primary period column: accounting_period_year_month (INTEGER, YYYYMM)

⚠️ COMMON MISTAKE: There is NO column named 'accounting_period_year' or 'accounting_period_month'.
The ONLY period column is 'accounting_period_year_month' (combined YYYYMM integer).
To filter by year: WHERE accounting_period_year_month BETWEEN 202601 AND 202612
To extract month: accounting_period_year_month % 100
To extract year: accounting_period_year_month / 100 (or use 'accounting_year' column)

\`\`\`sql
-- Single period
WHERE accounting_period_year_month = 202603

-- Year range (all months in 2026)
WHERE accounting_period_year_month BETWEEN 202601 AND 202612

-- Multiple periods
WHERE accounting_period_year_month IN (202601, 202602, 202603)

-- Extract month number from period
SELECT accounting_period_year_month % 100 as month_num

-- Get distinct periods for a year (use this instead of trying to get distinct 'months')
SELECT DISTINCT accounting_period_year_month FROM manual_journal_entries
WHERE accounting_period_year_month BETWEEN 202601 AND 202612
ORDER BY accounting_period_year_month
\`\`\`

### Posted Date (for date-based filtering):
\`\`\`sql
-- Use COALESCE for best date:
COALESCE(gl_posted_date_utc, general_ledger_posted_date::date) as posted_date

-- Date range:
WHERE COALESCE(gl_posted_date_utc, general_ledger_posted_date::date) BETWEEN '2026-03-01' AND '2026-03-31'
\`\`\`

### IMPORTANT: accounting_period_year_month is INTEGER (202601), NOT TEXT ('2026-01')`,

        regions: `## Region Dimensions — Two Sources

### Source 1: company_level_1_name (Oracle hierarchy — default)
DB values → Display labels:
- 'North America Region' → 'NAMER'
- 'Europe Region' → 'Europe'
- 'Asia Pacific Region' → 'APAC'
- 'Middle East and Africa Region' → 'MEA'
- 'CALA Region' → 'CLA'

### Source 2: ledger_based_region (from ledger_region_map table)
Direct labels: 'NAMER', 'Europe', 'APAC', 'MEA', 'CLA'

### Which to use:
- Default: company_level_1_name (more complete coverage)
- Alternative: ledger_based_region (simpler values but may have NULLs)

### Example — count by region:
\`\`\`sql
SELECT company_level_1_name as region,
  COUNT(DISTINCT journal_entry_header_identifier) as count
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND accounting_period_year_month = 202603
GROUP BY company_level_1_name
\`\`\``,

        user_activity: `## User/Poster Analysis

### User ID Resolution Chain (priority order):
1. journal_entry_created_by_quicklook_id (explicit QuicklookID, preferred)
2. poster_id (GENERATED: regex-extracted from journal_entry_batch_name)
3. Batch-level audit fallback (journal_audit_actions table)

### Combined expression:
\`\`\`sql
COALESCE(journal_entry_created_by_quicklook_id, poster_id) as user_id
\`\`\`

### User Activity by Period:
\`\`\`sql
SELECT
  COALESCE(journal_entry_created_by_quicklook_id, poster_id) as user_id,
  COUNT(DISTINCT journal_entry_header_identifier) as header_count,
  COUNT(*) as line_count
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND accounting_period_year_month = 202603
GROUP BY COALESCE(journal_entry_created_by_quicklook_id, poster_id)
ORDER BY header_count DESC
\`\`\`

### With Employee Hierarchy (for manager/department info):
\`\`\`sql
SELECT
  COALESCE(m.journal_entry_created_by_quicklook_id, m.poster_id) as user_id,
  eh.full_name,
  eh.manager_level_03 as manager,
  COUNT(DISTINCT m.journal_entry_header_identifier) as count
FROM manual_journal_entries m
LEFT JOIN employee_hierarchy eh
  ON UPPER(COALESCE(m.journal_entry_created_by_quicklook_id, m.poster_id)) = UPPER(eh.quicklook_id)
WHERE m.ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
GROUP BY 1, 2, 3
\`\`\`

### Approver Analysis (from journal_audit_actions table):
\`\`\`sql
-- Count distinct approvers per header
SELECT m.journal_entry_header_identifier,
  COUNT(DISTINCT ja.approver_quicklook_id) as approver_count
FROM manual_journal_entries m
LEFT JOIN journal_audit_actions ja
  ON m.journal_entry_header_identifier = ja.journal_entry_header_identifier
WHERE ja.action_type = 'APPROVE'
GROUP BY m.journal_entry_header_identifier
-- Value -1 means no approver data found
\`\`\``,

        materialized_views: `## Materialized Views (Pre-computed Aggregations)

The database has 13 materialized views that pre-compute common MJE aggregations,
each already filtered WHERE ledger_type IN ('Primary Ledger','ATM Consol Hybrid')
AND is_reversal IS NOT TRUE. Prefer these over the base table whenever the
question's grouping matches one of them exactly — do NOT re-apply the ledger_type
or is_reversal filters when querying a view (already baked in).

Available views (see text2sql_get_schema for exact columns of each):
- mv_mje_kpis_by_period: one row per period (header/line/batch counts, usd_volume, unique_* counts)
- mv_mje_region_breakdown: one row per period x region
- mv_mje_region_entry_type: one row per period x region x entry_type
- mv_mje_entry_type_trends: one row per week_start x period x entry_type
- mv_mje_top_accounts: one row per period x account (for "top accounts" questions)
- mv_mje_dollar_threshold: one row per period x region x bucket_id (14-bucket system)
- mv_mje_hfm_products: one row per period x hfm_product
- mv_mje_departments: one row per period x department
- mv_mje_user_activity: one row per period x user_id (for "top posters" questions)
- mv_mje_region_day_heatmap: one row per posted_date x period x region
- mv_mje_cross_matrix: one row per period x region x entry_type x account
- mv_mje_user_company_trend: one row per week_start x period x user_id x company_name
- mv_mje_filter_options: EAV lookup of distinct values per filter dimension (not a metrics table)

### IMPORTANT: If the question needs a dimension/filter NOT present as a column on
any of these views (e.g. a specific ledger_name), fall back to manual_journal_entries.`,

        relationships: `## Related Tables — MJE (NCR)

### employee_hierarchy (supporting/lookup table)
Join: \`UPPER(poster_id) = employee_hierarchy.quicklook_id\` (or
\`UPPER(COALESCE(journal_entry_created_by_quicklook_id, poster_id)) = UPPER(quicklook_id)\`
for the preferred user-id resolution chain).
Use when the question needs employee_name, manager_level_03, hr_department, or
employee_status/employee_type for a poster — not needed for questions answerable
from manual_journal_entries columns alone.

### journal_audit_actions (supporting/lookup table)
Join: \`journal_audit_actions.batch_name = manual_journal_entries.journal_entry_batch_name\`
Oracle audit trail per batch: action (CREATED/APPROVED/POSTED/REVERSED), user_id,
user_name, action_date. Use for approver-count or who-approved/who-posted
questions, or as a poster_id fallback (filter action='CREATED') when
journal_entry_created_by_quicklook_id/poster_id are both null.

### ledger_region_map (supporting/lookup table)
Join: \`manual_journal_entries.ledger_name = ledger_region_map.ledger_code\`
Usually NOT needed — ledger_based_region already has the region flattened onto
every row. Only join here for a reverse lookup (given a region name, find its
ledger codes) or to see ledger_set_name/ledger_type.`,
    },

    // ========================================================================
    // CATM MANUAL JOURNAL ENTRIES (CardTronics / Oracle ERP)
    // ========================================================================
    catm_manual_journal_entries: {
        counting: `## Counting Rules — CATM

### Header Count (unique journal entries) — DEFAULT:
\`\`\`sql
COUNT(DISTINCT je_header_id)::int as header_count
\`\`\`

### Line Count:
\`\`\`sql
COUNT(*)::int as line_count
\`\`\`

### Batch Count:
\`\`\`sql
COUNT(DISTINCT batch_name)::int as batch_count
\`\`\`

### Example — KPI by period:
\`\`\`sql
SELECT
  accounting_period,
  COUNT(DISTINCT je_header_id)::int as header_count,
  COUNT(*)::int as line_count,
  COUNT(DISTINCT batch_name)::int as batch_count
FROM catm_manual_journal_entries
WHERE accounting_period = 202603
GROUP BY accounting_period
\`\`\``,

        amounts: `## Amount Columns — CATM

### Accounted (ledger currency):
- accounted_dr: Debit in ledger currency
- accounted_cr: Credit in ledger currency

### Entered (transaction currency):
- entered_dr: Debit in original currency
- entered_cr: Credit in original currency

### Net Amount (GENERATED):
net_amount = COALESCE(accounted_dr, 0) - COALESCE(accounted_cr, 0)
Positive = debit, Negative = credit

### Example — Total net amount by source:
\`\`\`sql
SELECT je_source,
  SUM(net_amount) as total_net,
  SUM(COALESCE(accounted_dr, 0)) as total_debit,
  SUM(COALESCE(accounted_cr, 0)) as total_credit
FROM catm_manual_journal_entries
WHERE accounting_period = 202603
GROUP BY je_source
\`\`\``,

        reversals: `## Reversal Handling — CATM

### Detection (GENERATED column):
is_reversal = true when batch_name OR jrnl_name starts with 'reverses' (case-insensitive)

### Default: Exclude reversals
\`\`\`sql
WHERE (is_reversal = false OR is_reversal IS NULL)
\`\`\`

### Example — Non-reversal entries by period:
\`\`\`sql
SELECT accounting_period,
  COUNT(DISTINCT je_header_id)::int as count
FROM catm_manual_journal_entries
WHERE (is_reversal = false OR is_reversal IS NULL)
GROUP BY accounting_period
ORDER BY accounting_period
\`\`\``,

        date_filtering: `## Date & Period Filtering — CATM

### Primary period column: accounting_period (INTEGER, YYYYMM)
GENERATED from: period_year * 100 + period_num

\`\`\`sql
-- Single period
WHERE accounting_period = 202603

-- Year range
WHERE accounting_period BETWEEN 202601 AND 202612

-- Using posted_date for date-based:
WHERE posted_date >= '2026-03-01' AND posted_date < '2026-04-01'
\`\`\`

### IMPORTANT: accounting_period is INTEGER (202603), same format as MJE.`,

        segments: `## Oracle CoA Segments — CATM

### Key segment meanings:
- **segment1**: Company code (e.g., '1100', '1200', '1150')
- **segment2**: Cost Center
- **segment3**: Natural Account (e.g., '100000', '200000')
- **segment4**: Intercompany
- **segment5**: Product
- **segment6**: Project
- **segment7-10**: Future/reserved

### Example — Breakdown by company (segment1):
\`\`\`sql
SELECT segment1 as company,
  COUNT(DISTINCT je_header_id)::int as count
FROM catm_manual_journal_entries
WHERE accounting_period = 202603
GROUP BY segment1
ORDER BY count DESC
\`\`\``,

        user_activity: `## User Analysis — CATM

### poster_id (GENERATED): LOWER(SPLIT_PART(created_by, '@', 1))
Extracts QuicklookID from email (e.g., 'nn185117' from 'nn185117@ncratleos.com')

### Join with employee_hierarchy:
\`\`\`sql
SELECT
  c.poster_id,
  eh.full_name,
  eh.manager_level_03 as manager,
  COUNT(DISTINCT c.je_header_id)::int as count
FROM catm_manual_journal_entries c
LEFT JOIN employee_hierarchy eh
  ON UPPER(c.poster_id) = UPPER(eh.quicklook_id)
WHERE c.accounting_period = 202603
GROUP BY c.poster_id, eh.full_name, eh.manager_level_03
ORDER BY count DESC
\`\`\``,

        sources_and_categories: `## JE Source & Category — CATM

### je_source — Source system:
Common values: Manual, Spreadsheet, Inventory, Payables, Assets, Receivables

### je_category — Category classification:
Common values: Adjustment, Accrual, Reclass, Other

### Example — Distribution by source:
\`\`\`sql
SELECT je_source, je_category,
  COUNT(DISTINCT je_header_id)::int as count
FROM catm_manual_journal_entries
WHERE accounting_period BETWEEN 202601 AND 202612
GROUP BY je_source, je_category
ORDER BY count DESC
\`\`\``,

        relationships: `## Related Tables — CATM MJE

### employee_hierarchy (supporting/lookup table)
Join: \`UPPER(poster_id) = employee_hierarchy.quicklook_id\`
Use when the question needs employee_name, manager_level_03, or hr_department for
a poster — not needed for questions answerable from catm_manual_journal_entries
columns alone.

### journal_audit_actions (supporting/lookup table)
Join: \`journal_audit_actions.batch_name = catm_manual_journal_entries.batch_name\`
Oracle audit trail per batch (action, user_id, action_date); \`source\` column
includes 'CATM FCCS TB' rows for this dataset. Use for approver-count or
who-approved/who-posted questions.`,
    },

    // ========================================================================
    // ACCOUNT RECONCILIATIONS ATR2
    // ========================================================================
    account_reconciliations_atr2: {
        counting: `## Counting Rules — ATR2

### Total reconciliations:
\`\`\`sql
COUNT(*) as total_recons
\`\`\`

### By status:
\`\`\`sql
COUNT(*) FILTER (WHERE status = 'Closed') as closed_count,
COUNT(*) FILTER (WHERE status = 'Open') as open_count,
COUNT(*) FILTER (WHERE status = 'Pending') as pending_count
\`\`\`

### Percent Closed:
\`\`\`sql
ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'Closed') / NULLIF(COUNT(*), 0), 1) as pct_closed
\`\`\`

### Example — KPI summary:
\`\`\`sql
SELECT
  COUNT(*) as total,
  COUNT(*) FILTER (WHERE status = 'Closed') as closed,
  COUNT(*) FILTER (WHERE status = 'Open') as open,
  ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'Closed') / NULLIF(COUNT(*), 0), 1) as pct_closed
FROM account_reconciliations_atr2
WHERE period_year_month = 202603
  AND source = 'NCR'
\`\`\``,

        timing: `## Timing & Overdue — ATR2

### Late reconciliations:
\`\`\`sql
-- Late = days_overdue > 0
COUNT(*) FILTER (WHERE days_overdue > 0) as late_count

-- On-time = days_overdue = 0 (or NULL)
COUNT(*) FILTER (WHERE COALESCE(days_overdue, 0) = 0) as on_time_count
\`\`\`

### Average days late (for late items only):
\`\`\`sql
ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 1) as avg_days_late
\`\`\`

### Days Late Buckets:
\`\`\`sql
CASE
  WHEN days_overdue BETWEEN 1 AND 5 THEN '1-5 Days'
  WHEN days_overdue BETWEEN 6 AND 10 THEN '6-10 Days'
  WHEN days_overdue BETWEEN 11 AND 20 THEN '11-20 Days'
  WHEN days_overdue > 20 THEN '20+ Days'
  ELSE 'On Time'
END as days_late_bucket
\`\`\`

### Example — Late reconciliations by region:
\`\`\`sql
SELECT region,
  COUNT(*) FILTER (WHERE days_overdue > 0) as late_count,
  ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 1) as avg_days_late
FROM account_reconciliations_atr2
WHERE period_year_month = 202603
  AND source = 'NCR'
GROUP BY region
\`\`\``,

        status: `## Status & Status Detailed — ATR2

### Status values: Closed, Open, Pending
### Status Detailed adds late qualifier: 'Closed', 'Closed - Late', 'Open'

### Status breakdown by period:
\`\`\`sql
SELECT period_year_month, status, COUNT(*) as count
FROM account_reconciliations_atr2
WHERE source = 'NCR'
GROUP BY period_year_month, status
ORDER BY period_year_month
\`\`\`

### Trend — pct_closed over time:
\`\`\`sql
SELECT period_year_month,
  ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'Closed') / NULLIF(COUNT(*), 0), 1) as pct_closed
FROM account_reconciliations_atr2
WHERE source = 'NCR'
  AND period_year_month BETWEEN 202501 AND 202612
GROUP BY period_year_month
ORDER BY period_year_month
\`\`\``,

        regions: `## Regions — ATR2

### NCR regions (via 'region' column):
Values: APAC, EUROPE, NAMER, CLA, MEA

### CATM regions (via 'organizational_unit' column):
Values: EMEA, Asia Pacific, North America, Corporate

### IMPORTANT: NCR uses 'region', CATM uses 'organizational_unit'

### Example — Status by region (NCR):
\`\`\`sql
SELECT region, status, COUNT(*) as count
FROM account_reconciliations_atr2
WHERE period_year_month = 202603
  AND source = 'NCR'
GROUP BY region, status
\`\`\`

### Example — Status by org unit (CATM):
\`\`\`sql
SELECT organizational_unit, status, COUNT(*) as count
FROM account_reconciliations_atr2
WHERE period_year_month = 202603
  AND source = 'CATM'
GROUP BY organizational_unit, status
\`\`\``,

        rejections: `## Rejection Analysis — ATR2

### Rejection Buckets:
\`\`\`sql
CASE
  WHEN rejections_count = 0 THEN 'No Rejections'
  WHEN rejections_count = 1 THEN 'Once'
  WHEN rejections_count = 2 THEN 'Twice'
  WHEN rejections_count BETWEEN 3 AND 4 THEN '3-4 Times'
  WHEN rejections_count >= 5 THEN '5+ Times'
END as rejection_bucket
\`\`\`

### Example — Rejection distribution:
\`\`\`sql
SELECT
  CASE
    WHEN rejections_count = 1 THEN 'Once'
    WHEN rejections_count = 2 THEN 'Twice'
    WHEN rejections_count BETWEEN 3 AND 4 THEN '3-4 Times'
    WHEN rejections_count >= 5 THEN '5+ Times'
  END as bucket,
  COUNT(*) as count
FROM account_reconciliations_atr2
WHERE period_year_month = 202603
  AND source = 'NCR'
  AND rejections_count > 0
GROUP BY 1
ORDER BY MIN(rejections_count)
\`\`\``,

        key_callouts: `## Key Callouts & Benchmarks — ATR2

### December 2025 Benchmark (hardcoded reference):
- count_rec_items: 2092 (from ATR4)
- items_aged_60_plus: 68 (from ATR4)

### KPI Targets (improvement goals):
- count_recons: 4431
- count_late_recons: 0
- avg_days_late: 0
- count_rec_items: 1465
- items_aged_60_plus: 0

### Progress = ((benchmark - current) / benchmark) * 100
Improvement means DECREASE in these metrics.

### Historical comparison starts from period 202511.

### Example — KPI target progress:
\`\`\`sql
-- Current period metrics vs targets
SELECT
  COUNT(*) as total_recons,
  COUNT(*) FILTER (WHERE days_overdue > 0) as late_recons,
  ROUND(AVG(days_overdue) FILTER (WHERE days_overdue > 0), 1) as avg_days_late
FROM account_reconciliations_atr2
WHERE period_year_month = 202603
  AND source = 'NCR'
\`\`\``,

        source_filtering: `## Source Filtering — ATR2

### CRITICAL: Always filter by source when comparing NCR vs CATM
\`\`\`sql
-- NCR only
WHERE source = 'NCR'

-- CATM only
WHERE source = 'CATM'

-- Combined (both)
-- No source filter, but be aware column availability differs
\`\`\`

### NCR-only columns (NULL for CATM): region, region_controller, department, ledger, company, account, analysis, intercompany, functional_currency
### CATM uses organizational_unit instead of region.`,

        relationships: `## Related Tables — ATR2

### reconciliation_details_atr4 (sibling fact table, same dataset)
Join: \`atr2.source = atr4.source AND atr2.period_year_month = atr4.period_year_month AND atr2.account_id = atr4.account_id\`
Use when the question needs both reconciliation status (ATR2) and line-item detail
/ aging (ATR4) for the same accounts — e.g. "reconciling items for accounts that
are still open".

### atr_fx_rates (supporting/lookup table)
Join: \`atr_fx_rates.period_year_month = account_reconciliations_atr2.period_year_month AND UPPER(atr_fx_rates.from_currency) = UPPER(source_system_balance_functional_currency) AND UPPER(atr_fx_rates.to_currency) = 'USD'\`
Only needed to convert a CATM row's functional-currency balance to USD; NCR rows
already carry a reporting/USD amount directly.

### atr_key_callout_snapshots (independent, not a join target)
No foreign key to atr2 — queried on its own by snapshot_date/created_by_user_id/
snapshot_type. Use for "what did key callouts look like on/around date X" or
snapshot-history questions, not for per-account drilldown.`,
    },

    // ========================================================================
    // RECONCILIATION DETAILS ATR4
    // ========================================================================
    reconciliation_details_atr4: {
        counting: `## Counting Rules — ATR4

### Reconciling Items Count (standard KPI):
\`\`\`sql
-- CRITICAL: Only adjustments (not balance explanations) and exclude Timing Variance
COUNT(*) FILTER (WHERE
  type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
  AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
) as count_rec_items
\`\`\`

### All line items:
\`\`\`sql
COUNT(*) as total_items
\`\`\`

### By type:
\`\`\`sql
COUNT(*) FILTER (WHERE type = 'Balance Explanation') as balance_explanations,
COUNT(*) FILTER (WHERE type = 'Adjustment to Source System') as adj_source,
COUNT(*) FILTER (WHERE type = 'Adjustment to Subsystem') as adj_subsystem
\`\`\`

### Example — Rec items KPI:
\`\`\`sql
SELECT
  COUNT(*) FILTER (WHERE
    type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
    AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
  ) as count_rec_items
FROM reconciliation_details_atr4
WHERE period_year_month = 202603
  AND source = 'NCR'
\`\`\``,

        aging: `## Aging Analysis — ATR4

### Aging Buckets (based on 'age' column in days):
\`\`\`sql
CASE
  WHEN age IS NULL OR age <= 0 THEN 'Current'
  WHEN age BETWEEN 1 AND 30 THEN '1-30 Days'
  WHEN age BETWEEN 31 AND 60 THEN '31-60 Days'
  WHEN age BETWEEN 61 AND 90 THEN '61-90 Days'
  WHEN age BETWEEN 91 AND 180 THEN '91-180 Days'
  WHEN age > 180 THEN '180+ Days'
END as aging_bucket
\`\`\`

### Items Aged 60+ Days (key callout metric):
\`\`\`sql
COUNT(*) FILTER (WHERE age > 60
  AND type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
  AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
) as items_aged_60_plus
\`\`\`

### Example — Aging distribution:
\`\`\`sql
SELECT
  CASE
    WHEN age IS NULL OR age <= 0 THEN 'Current'
    WHEN age BETWEEN 1 AND 30 THEN '1-30 Days'
    WHEN age BETWEEN 31 AND 60 THEN '31-60 Days'
    WHEN age BETWEEN 61 AND 90 THEN '61-90 Days'
    WHEN age BETWEEN 91 AND 180 THEN '91-180 Days'
    WHEN age > 180 THEN '180+ Days'
  END as bucket,
  COUNT(*) as count,
  SUM(ABS(COALESCE(amount_reporting, amount_functional))) as total_amount
FROM reconciliation_details_atr4
WHERE period_year_month = 202603
  AND source = 'NCR'
  AND type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
  AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
GROUP BY 1
ORDER BY MIN(COALESCE(age, 0))
\`\`\``,

        amounts: `## Amount Analysis — ATR4

### NCR amounts:
- amount_functional: Line item amount in functional currency
- amount_reporting: Line item amount in reporting currency (typically USD)
Use amount_reporting for USD comparisons.

### CATM amounts (require FX conversion):
CATM rows only have amount_functional. Convert to USD using atr_fx_rates table:
\`\`\`sql
-- FX conversion for CATM:
amount_functional * (
  SELECT rate FROM atr_fx_rates
  WHERE from_currency = source_system_balance_functional_currency
    AND to_currency = 'USD'
    AND period_year_month = r.period_year_month
  LIMIT 1
) as amount_usd
\`\`\`

### Value Thresholds (for bucketing by amount):
\`\`\`sql
CASE
  WHEN ABS(COALESCE(amount_reporting, amount_functional)) < 10000 THEN 'Under $10K'
  WHEN ABS(COALESCE(amount_reporting, amount_functional)) < 100000 THEN '$10K - $100K'
  ELSE 'Over $100K'
END as value_bucket
\`\`\`

### Example — Total reconciling value by region:
\`\`\`sql
SELECT region,
  SUM(ABS(COALESCE(amount_reporting, amount_functional))) as total_value,
  COUNT(*) as item_count
FROM reconciliation_details_atr4
WHERE period_year_month = 202603
  AND source = 'NCR'
  AND type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
GROUP BY region
\`\`\``,

        types: `## Line Item Types — ATR4

### Three types:
- **Balance Explanation**: Explains the account balance (informational, not a reconciling item)
- **Adjustment to Source System**: Reconciling adjustment needed in source system
- **Adjustment to Subsystem**: Reconciling adjustment needed in subsystem

### CRITICAL: For "reconciling items" or "rec items" counts, ONLY include adjustments:
\`\`\`sql
WHERE type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
  AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
\`\`\`

### Balance explanations are NOT reconciling items — they just document the balance.`,

        key_callouts: `## Key Callouts — ATR4

### Benchmark (December 2025):
- count_rec_items: 2092
- items_aged_60_plus: 68

### Targets:
- count_rec_items: 1465 (goal: reduce from benchmark)
- items_aged_60_plus: 0 (goal: eliminate)

### Historical trend (starts 202511):
\`\`\`sql
SELECT period_year_month,
  COUNT(*) FILTER (WHERE
    type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
    AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
  ) as count_rec_items,
  COUNT(*) FILTER (WHERE
    age > 60
    AND type IN ('Adjustment to Source System', 'Adjustment to Subsystem')
    AND LOWER(COALESCE(TRIM(reconciling_item_type), '')) <> 'timing variance'
  ) as items_aged_60_plus
FROM reconciliation_details_atr4
WHERE source = 'NCR'
  AND period_year_month >= 202511
GROUP BY period_year_month
ORDER BY period_year_month
\`\`\``,

        source_filtering: `## Source Filtering — ATR4

### Same as ATR2 — always filter by source:
\`\`\`sql
WHERE source = 'NCR'  -- or 'CATM'
\`\`\`

### NCR-only columns: region, department, days_overdue, impact, reconciling_item_type, amount_reporting
### CATM-only columns: unexplained_difference, unexplained_difference_currency
### CATM uses organizational_unit for regional grouping.`,

        relationships: `## Related Tables — ATR4

### account_reconciliations_atr2 (sibling fact table, same dataset)
Join: \`atr4.source = atr2.source AND atr4.period_year_month = atr2.period_year_month AND atr4.account_id = atr2.account_id\`
Use when the question needs both line-item detail/aging (ATR4) and reconciliation
status (ATR2) for the same accounts.

### atr_fx_rates (supporting/lookup table)
Join: \`atr_fx_rates.period_year_month = reconciliation_details_atr4.period_year_month AND UPPER(atr_fx_rates.from_currency) = UPPER(source_system_balance_functional_currency) AND UPPER(atr_fx_rates.to_currency) = 'USD'\`
Only needed to convert a CATM row's functional-currency amount to USD; NCR rows
already carry a reporting/USD amount directly.

### atr_key_callout_snapshots (independent, not a join target)
No foreign key to atr4 — queried on its own by snapshot_date/created_by_user_id/
snapshot_type for historical key-callout trend or audit questions.`,
    },
};
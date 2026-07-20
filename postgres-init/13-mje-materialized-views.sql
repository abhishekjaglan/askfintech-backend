-- ============================================================
-- 13-mje-materialized-views.sql
-- Materialized views for MJE dashboard pre-computation.
--
-- These views cover the dashboard's default filter posture:
--   - ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
--   - is_reversal IS NOT TRUE (exclude reversals)
--   - batch granularity (COUNT DISTINCT journal_entry_batch_name)
--   - ledger-based region (ledger_based_region column)
--
-- Two variants per visual:
--   1. Per-period (one row per period×dimension) — for period-specific cards
--   2. Aggregated across all periods — for "all selected periods" combined view
--
-- Refreshed after each daily MJE data load via:
--   SELECT mje_refresh_materialized_views();
-- ============================================================

-- ─── Base filter expression (reused in all views) ──────────────────────────────
-- WHERE ledger_type IN (...) AND is_reversal IS NOT TRUE

-- ─── 1. Filter Options ─────────────────────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_filter_options AS
SELECT 'region' AS dimension, company_level_1_name AS value, NULL::text AS extra
    FROM manual_journal_entries
    WHERE company_level_1_name IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY company_level_1_name
UNION ALL
SELECT 'ledger_based_region', ledger_based_region, NULL
    FROM manual_journal_entries
    WHERE ledger_based_region IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY ledger_based_region
UNION ALL
SELECT 'entry_type', general_ledger_account_type_name, NULL
    FROM manual_journal_entries
    WHERE general_ledger_account_type_name IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY general_ledger_account_type_name
UNION ALL
SELECT 'currency', transaction_currency_code, NULL
    FROM manual_journal_entries
    WHERE transaction_currency_code IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY transaction_currency_code
UNION ALL
SELECT 'account', natural_account_level_4_name, NULL
    FROM manual_journal_entries
    WHERE natural_account_level_4_name IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY natural_account_level_4_name
UNION ALL
SELECT 'hfm_product', hfm_product_revenue_short_name, NULL
    FROM manual_journal_entries
    WHERE hfm_product_revenue_short_name IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY hfm_product_revenue_short_name
UNION ALL
SELECT 'period', accounting_period_year_month::text, NULL
    FROM manual_journal_entries
    WHERE accounting_period_year_month IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY accounting_period_year_month
UNION ALL
SELECT 'year', accounting_year::text, NULL
    FROM manual_journal_entries
    WHERE accounting_year IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY accounting_year
UNION ALL
SELECT 'department', department_level_4_name, NULL
    FROM manual_journal_entries
    WHERE department_level_4_name IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY department_level_4_name
UNION ALL
SELECT 'ledger_name', ledger_name, NULL
    FROM manual_journal_entries
    WHERE ledger_name IS NOT NULL
      AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY ledger_name
UNION ALL
SELECT 'ledger_type', ledger_type, NULL
    FROM manual_journal_entries
    WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
    GROUP BY ledger_type
UNION ALL
SELECT 'hr_department', eh.hr_department, NULL
    FROM (SELECT DISTINCT UPPER(poster_id) AS pid FROM manual_journal_entries WHERE poster_id IS NOT NULL AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')) dp
    INNER JOIN employee_hierarchy eh ON UPPER(eh.quicklook_id) = dp.pid
    WHERE eh.hr_department IS NOT NULL
    GROUP BY eh.hr_department
UNION ALL
SELECT 'poster_id', dp.poster_id, COALESCE(eh.employee_name, dp.poster_id)
    FROM (SELECT DISTINCT poster_id FROM manual_journal_entries WHERE poster_id IS NOT NULL AND ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')) dp
    LEFT JOIN employee_hierarchy eh ON UPPER(dp.poster_id) = UPPER(eh.quicklook_id)
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_filter_options ON mv_mje_filter_options (dimension, value);


-- ─── 2. KPIs Per Period ────────────────────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_kpis_by_period AS
SELECT
    accounting_period_year_month AS period,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_debit_amount_usd ELSE 0 END), 0) AS total_debits_usd,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_credit_amount_usd ELSE 0 END), 0) AS total_credits_usd,
    COUNT(DISTINCT COALESCE(journal_entry_created_by_quicklook_id, poster_id))::int AS unique_users,
    COUNT(DISTINCT ledger_based_region)::int AS unique_regions,
    COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts,
    COUNT(DISTINCT general_ledger_account_type_name)::int AS unique_entry_types,
    COUNT(DISTINCT transaction_currency_code)::int AS unique_currencies
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
GROUP BY accounting_period_year_month
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_kpis_period ON mv_mje_kpis_by_period (period);


-- ─── 3. Region Breakdown Per Period ────────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_region_breakdown AS
SELECT
    accounting_period_year_month AS period,
    ledger_based_region AS region,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume,
    COUNT(DISTINCT COALESCE(journal_entry_created_by_quicklook_id, poster_id))::int AS unique_users,
    COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts,
    COUNT(DISTINCT general_ledger_account_type_name)::int AS unique_entry_types
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND ledger_based_region IS NOT NULL
GROUP BY accounting_period_year_month, ledger_based_region
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_region_breakdown ON mv_mje_region_breakdown (period, region);


-- ─── 4. Region × Entry Type Per Period ─────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_region_entry_type AS
SELECT
    accounting_period_year_month AS period,
    ledger_based_region AS region,
    general_ledger_account_type_name AS entry_type,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND ledger_based_region IS NOT NULL
  AND general_ledger_account_type_name IS NOT NULL
GROUP BY accounting_period_year_month, ledger_based_region, general_ledger_account_type_name
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_region_entry_type ON mv_mje_region_entry_type (period, region, entry_type);


-- ─── 5. Entry Type Trends (week-level) ────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_entry_type_trends AS
SELECT
    DATE_TRUNC('week', COALESCE(gl_posted_date_utc, general_ledger_posted_date::date))::date AS week_start,
    accounting_period_year_month AS period,
    general_ledger_account_type_name AS entry_type,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND general_ledger_account_type_name IS NOT NULL
  AND COALESCE(gl_posted_date_utc, general_ledger_posted_date::date) IS NOT NULL
GROUP BY week_start, accounting_period_year_month, general_ledger_account_type_name
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_entry_type_trends ON mv_mje_entry_type_trends (week_start, period, entry_type);


-- ─── 6. Top Accounts Per Period ────────────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_top_accounts AS
SELECT
    accounting_period_year_month AS period,
    natural_account_level_4_name AS account,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_debit_amount_usd ELSE 0 END), 0) AS total_debits,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_credit_amount_usd ELSE 0 END), 0) AS total_credits,
    COUNT(DISTINCT COALESCE(journal_entry_created_by_quicklook_id, poster_id))::int AS unique_users,
    COUNT(DISTINCT ledger_based_region)::int AS unique_regions
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND natural_account_level_4_name IS NOT NULL
GROUP BY accounting_period_year_month, natural_account_level_4_name
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_mv_top_accounts_period ON mv_mje_top_accounts (period);
CREATE INDEX IF NOT EXISTS idx_mv_top_accounts_batch ON mv_mje_top_accounts (batch_count DESC);


-- ─── 7. Dollar Threshold by Region Per Period ──────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_dollar_threshold AS
SELECT
    accounting_period_year_month AS period,
    ledger_based_region AS region,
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
FROM (
    SELECT
        accounting_period_year_month,
        ledger_based_region,
        ABS(COALESCE(SUM(journal_entry_net_amount_usd), 0)) AS entry_usd_total
    FROM manual_journal_entries
    WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
      AND is_reversal IS NOT TRUE
      AND journal_entry_batch_name IS NOT NULL
      AND ledger_based_region IS NOT NULL
    GROUP BY accounting_period_year_month, ledger_based_region, journal_entry_batch_name
) sub
GROUP BY accounting_period_year_month, ledger_based_region, bucket_id
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_dollar_threshold ON mv_mje_dollar_threshold (period, region, bucket_id);


-- ─── 8. HFM Product Breakdown Per Period ───────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_hfm_products AS
SELECT
    accounting_period_year_month AS period,
    hfm_product_revenue_short_name AS hfm_product,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume,
    COUNT(DISTINCT poster_id)::int AS unique_users,
    COUNT(DISTINCT ledger_based_region)::int AS unique_regions
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND hfm_product_revenue_short_name IS NOT NULL
GROUP BY accounting_period_year_month, hfm_product_revenue_short_name
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_mv_hfm_products_period ON mv_mje_hfm_products (period);


-- ─── 9. Department Breakdown Per Period ────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_departments AS
SELECT
    accounting_period_year_month AS period,
    department_level_4_name AS department,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume,
    COUNT(DISTINCT poster_id)::int AS unique_users,
    COUNT(DISTINCT ledger_based_region)::int AS unique_regions
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND department_level_4_name IS NOT NULL
GROUP BY accounting_period_year_month, department_level_4_name
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_mv_departments_period ON mv_mje_departments (period);


-- ─── 10. User Activity Per Period ──────────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_user_activity AS
SELECT
    accounting_period_year_month AS period,
    COALESCE(journal_entry_created_by_quicklook_id, poster_id) AS user_id,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume,
    COUNT(DISTINCT natural_account_level_4_name)::int AS unique_accounts,
    COUNT(DISTINCT ledger_based_region)::int AS unique_regions,
    COUNT(DISTINCT general_ledger_account_type_name)::int AS unique_entry_types
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND COALESCE(journal_entry_created_by_quicklook_id, poster_id) IS NOT NULL
GROUP BY accounting_period_year_month, COALESCE(journal_entry_created_by_quicklook_id, poster_id)
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_mv_user_activity_period ON mv_mje_user_activity (period);
CREATE INDEX IF NOT EXISTS idx_mv_user_activity_batch ON mv_mje_user_activity (batch_count DESC);


-- ─── 11. Region × Day Heatmap ──────────────────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_region_day_heatmap AS
SELECT
    COALESCE(gl_posted_date_utc, general_ledger_posted_date::date) AS posted_date,
    accounting_period_year_month AS period,
    ledger_based_region AS region,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND ledger_based_region IS NOT NULL
  AND COALESCE(gl_posted_date_utc, general_ledger_posted_date::date) IS NOT NULL
GROUP BY posted_date, accounting_period_year_month, ledger_based_region
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_mv_heatmap_period ON mv_mje_region_day_heatmap (period);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_heatmap_unique ON mv_mje_region_day_heatmap (posted_date, period, region);


-- ─── 12. Cross-Attribute Matrix (Region × Entry Type × Account × Period) ──────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_cross_matrix AS
SELECT
    accounting_period_year_month AS period,
    ledger_based_region AS region,
    general_ledger_account_type_name AS entry_type,
    natural_account_level_4_name AS account,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN ABS(journal_entry_net_amount_usd) ELSE 0 END), 0) AS usd_volume,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_debit_amount_usd ELSE 0 END), 0) AS total_debits,
    COALESCE(SUM(CASE WHEN transaction_currency_code != 'STAT' THEN journal_entry_credit_amount_usd ELSE 0 END), 0) AS total_credits
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND ledger_based_region IS NOT NULL
  AND general_ledger_account_type_name IS NOT NULL
  AND natural_account_level_4_name IS NOT NULL
GROUP BY accounting_period_year_month, ledger_based_region, general_ledger_account_type_name, natural_account_level_4_name
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_mv_cross_matrix_period ON mv_mje_cross_matrix (period);


-- ─── 13. User × Company Trend (week-level) ────────────────────────────────────
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_mje_user_company_trend AS
SELECT
    DATE_TRUNC('week', COALESCE(gl_posted_date_utc, general_ledger_posted_date::date))::date AS week_start,
    accounting_period_year_month AS period,
    COALESCE(journal_entry_created_by_quicklook_id, poster_id) AS user_id,
    company_name,
    COUNT(DISTINCT journal_entry_batch_name)::int AS batch_count,
    COUNT(DISTINCT journal_entry_header_identifier)::int AS header_count,
    COUNT(*)::int AS line_count
FROM manual_journal_entries
WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')
  AND is_reversal IS NOT TRUE
  AND COALESCE(journal_entry_created_by_quicklook_id, poster_id) IS NOT NULL
  AND company_name IS NOT NULL
  AND COALESCE(gl_posted_date_utc, general_ledger_posted_date::date) IS NOT NULL
GROUP BY week_start, accounting_period_year_month, COALESCE(journal_entry_created_by_quicklook_id, poster_id), company_name
WITH NO DATA;

CREATE INDEX IF NOT EXISTS idx_mv_user_company_period ON mv_mje_user_company_trend (period);


-- ─── Refresh Function ──────────────────────────────────────────────────────────
-- Call after each data load: SELECT mje_refresh_materialized_views();
-- CONCURRENTLY allows reads while refreshing (requires UNIQUE indexes).
CREATE OR REPLACE FUNCTION mje_refresh_materialized_views()
RETURNS void AS $$
BEGIN
    RAISE NOTICE 'Refreshing MJE materialized views...';
    
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_mje_filter_options;
    RAISE NOTICE '  ✓ mv_mje_filter_options';
    
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_mje_kpis_by_period;
    RAISE NOTICE '  ✓ mv_mje_kpis_by_period';
    
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_mje_region_breakdown;
    RAISE NOTICE '  ✓ mv_mje_region_breakdown';
    
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_mje_region_entry_type;
    RAISE NOTICE '  ✓ mv_mje_region_entry_type';
    
    REFRESH MATERIALIZED VIEW mv_mje_entry_type_trends;
    RAISE NOTICE '  ✓ mv_mje_entry_type_trends';
    
    REFRESH MATERIALIZED VIEW mv_mje_top_accounts;
    RAISE NOTICE '  ✓ mv_mje_top_accounts';
    
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_mje_dollar_threshold;
    RAISE NOTICE '  ✓ mv_mje_dollar_threshold';
    
    REFRESH MATERIALIZED VIEW mv_mje_hfm_products;
    RAISE NOTICE '  ✓ mv_mje_hfm_products';
    
    REFRESH MATERIALIZED VIEW mv_mje_departments;
    RAISE NOTICE '  ✓ mv_mje_departments';
    
    REFRESH MATERIALIZED VIEW mv_mje_user_activity;
    RAISE NOTICE '  ✓ mv_mje_user_activity';
    
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_mje_region_day_heatmap;
    RAISE NOTICE '  ✓ mv_mje_region_day_heatmap';
    
    REFRESH MATERIALIZED VIEW mv_mje_cross_matrix;
    RAISE NOTICE '  ✓ mv_mje_cross_matrix';
    
    REFRESH MATERIALIZED VIEW mv_mje_user_company_trend;
    RAISE NOTICE '  ✓ mv_mje_user_company_trend';
    
    RAISE NOTICE 'All MJE materialized views refreshed.';
END;
$$ LANGUAGE plpgsql;


-- ─── Initial population (first run only) ──────────────────────────────────────
-- On first deploy, populate the views so they're ready before the next data load.
-- This will take a few minutes on 8.4M rows but only runs once.
REFRESH MATERIALIZED VIEW mv_mje_filter_options;
REFRESH MATERIALIZED VIEW mv_mje_kpis_by_period;
REFRESH MATERIALIZED VIEW mv_mje_region_breakdown;
REFRESH MATERIALIZED VIEW mv_mje_region_entry_type;
REFRESH MATERIALIZED VIEW mv_mje_entry_type_trends;
REFRESH MATERIALIZED VIEW mv_mje_top_accounts;
REFRESH MATERIALIZED VIEW mv_mje_dollar_threshold;
REFRESH MATERIALIZED VIEW mv_mje_hfm_products;
REFRESH MATERIALIZED VIEW mv_mje_departments;
REFRESH MATERIALIZED VIEW mv_mje_user_activity;
REFRESH MATERIALIZED VIEW mv_mje_region_day_heatmap;
REFRESH MATERIALIZED VIEW mv_mje_cross_matrix;
REFRESH MATERIALIZED VIEW mv_mje_user_company_trend;

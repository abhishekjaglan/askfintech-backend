-- ============================================================
-- add-mje-indexes.sql
-- Run AFTER the MJE data load completes (no table lock needed).
-- CONCURRENTLY allows reads/writes while the index is being built.
-- Each statement must be run outside a transaction block —
-- psql runs them individually by default, so just \i this file.
-- ============================================================

-- 1. Used by every COUNT(DISTINCT journal_entry_header_identifier) query
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_header_identifier ON manual_journal_entries(journal_entry_header_identifier);

-- 2. Used for year-filter WHERE clauses
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_accounting_year ON manual_journal_entries(accounting_year);
-- 3-5. Used by getDepartmentBreakdown (level 3/4/5)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_dept_level_3 ON manual_journal_entries(department_level_3_name);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_dept_level_4 ON manual_journal_entries(department_level_4_name);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_dept_level_5 ON manual_journal_entries(department_level_5_name);

-- 6-7. Indexes for pre-computed stored columns (poster_id and ledger_type)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_poster_id ON manual_journal_entries(poster_id);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_ledger_type ON manual_journal_entries(ledger_type);

-- 8-12. Composite indexes for common query patterns (WHERE + GROUP BY combinations)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_period_region_entrytype ON manual_journal_entries(accounting_period_year_month, geography_level_4_name, general_ledger_account_type_name);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_period_dept ON manual_journal_entries(accounting_period_year_month, department_level_4_name);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_period_account ON manual_journal_entries(accounting_period_year_month, natural_account_level_4_name);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_region_entrytype ON manual_journal_entries(geography_level_4_name, general_ledger_account_type_name);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_ledger_type_period ON manual_journal_entries(ledger_type, accounting_period_year_month);

-- 13-14. BRIN indexes for date columns (tiny index size, excellent for range scans on ordered data)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_gl_posted_date_brin ON manual_journal_entries USING BRIN(gl_posted_date_utc);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_mje_period_brin ON manual_journal_entries USING BRIN(accounting_period_year_month);

-- Refresh planner statistics after all indexes are built
ANALYZE manual_journal_entries;

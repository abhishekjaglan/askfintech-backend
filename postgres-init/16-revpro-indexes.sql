-- ============================================================
-- 16-revpro-indexes.sql
-- Run AFTER the RevPro-GL data load completes.
-- CONCURRENTLY allows reads/writes while the index is being built.
-- Each statement must be run outside a transaction block —
-- psql runs them individually by default, so just \i this file.
-- ============================================================

-- 1. Region derivation join + ledger filter
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_ledger_name ON revpro_gl_reconciliation(ledger_name);

-- 2. Status distribution / status filter
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_status ON revpro_gl_reconciliation(status);

-- 2b. rc_id is not unique (duplicates are expected) but is grouped/COUNT(DISTINCT)'d
--     at query time for the `groupBy=rc_id` view, so it still needs an index.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_rc_id ON revpro_gl_reconciliation(rc_id);

-- 3. Period filter
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_period_year_month ON revpro_gl_reconciliation(period_year_month);

-- 4-5. Composite indexes for common WHERE + GROUP BY patterns
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_period_status ON revpro_gl_reconciliation(period_year_month, status);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_ledger_period ON revpro_gl_reconciliation(ledger_name, period_year_month);

-- 6. BRIN index for date-range scans on the trend chart (tiny index, cheap to maintain, good for large ordered date columns)
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_record_creation_date_brin ON revpro_gl_reconciliation USING BRIN(record_creation_date);

-- Refresh planner statistics after all indexes are built
ANALYZE revpro_gl_reconciliation;

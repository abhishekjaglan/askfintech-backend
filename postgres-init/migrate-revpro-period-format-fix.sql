-- Migration: fix period_year_month to also handle 3-letter month abbreviation
-- period_name values (e.g. 'Dec-25'), not just the 2-digit numeric 'MM-YY'
-- format (e.g. '12-25') the original GENERATED expression assumed.
--
-- Background: the sample CSV used during planning had PERIOD_NAME values like
-- '12-25' (confirmed against misc/data/zoura/...csv), so the original CASE
-- expression only matched '^\d{2}-\d{2}$'. The file actually uploaded to Azure
-- Blob (container "mje", prefix "zoura/") that `revpro:load-data` downloads in
-- prod has PERIOD_NAME values like 'Dec-25' instead -- confirmed directly:
--   rag_analytics=# select period_year_month from revpro_gl_reconciliation; -- all blank
--   rag_analytics=# select period_name from revpro_gl_reconciliation;       -- 'Dec-25', 'Dec-25', ...
-- 'Dec-25' does not match '^\d{2}-\d{2}$', so period_year_month silently
-- generated NULL for every single row after the prod load.
--
-- Since period_year_month is a GENERATED ALWAYS AS ... STORED column, Postgres
-- does not allow altering its generation expression in place -- it must be
-- dropped and re-added. Re-adding a STORED generated column on an already-
-- populated table automatically recomputes and stores the value for every
-- existing row (a full table rewrite), so this does NOT require re-running
-- npm run revpro:load-data / revpro:load-local.
--
-- DROP COLUMN ... CASCADE also drops the 3 indexes that reference this column
-- (idx_revpro_period_year_month, idx_revpro_period_status, idx_revpro_ledger_period)
-- -- they are recreated at the bottom of this file.
--
-- Run as: docker exec -i rag-postgres psql -U rag_user -d rag_analytics -f /path/to/this/file.sql
-- (local) or sudo -u postgres psql -d rag_analytics -f /path/to/this/file.sql (prod).
-- IMPORTANT: after running this, flush Redis (redis-cli FLUSHALL) so the
-- dashboard doesn't keep serving the cached all-NULL-period results for the
-- rest of their 5-hour TTL.

ALTER TABLE revpro_gl_reconciliation DROP COLUMN period_year_month CASCADE;

ALTER TABLE revpro_gl_reconciliation ADD COLUMN period_year_month INTEGER GENERATED ALWAYS AS (
    CASE
        -- Format A: numeric MM-YY, e.g. '12-25' -> 202512
        WHEN period_name ~ '^\d{2}-\d{2}$'
        THEN (2000 + SPLIT_PART(period_name, '-', 2)::int) * 100 + SPLIT_PART(period_name, '-', 1)::int
        -- Format B: 3-letter month abbreviation + YY, e.g. 'Dec-25' -> 202512
        WHEN period_name ~ '^[A-Za-z]{3}-\d{2}$'
        THEN (2000 + SPLIT_PART(period_name, '-', 2)::int) * 100 + (
            CASE UPPER(SPLIT_PART(period_name, '-', 1))
                WHEN 'JAN' THEN 1  WHEN 'FEB' THEN 2  WHEN 'MAR' THEN 3  WHEN 'APR' THEN 4
                WHEN 'MAY' THEN 5  WHEN 'JUN' THEN 6  WHEN 'JUL' THEN 7  WHEN 'AUG' THEN 8
                WHEN 'SEP' THEN 9  WHEN 'OCT' THEN 10 WHEN 'NOV' THEN 11 WHEN 'DEC' THEN 12
            END
        )
        ELSE NULL
    END
) STORED;

-- Recreate the 3 indexes CASCADE-dropped above.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_period_year_month ON revpro_gl_reconciliation(period_year_month);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_period_status ON revpro_gl_reconciliation(period_year_month, status);
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_ledger_period ON revpro_gl_reconciliation(ledger_name, period_year_month);

ANALYZE revpro_gl_reconciliation;

SELECT 'period_year_month regenerated for both MM-YY and Mon-YY period_name formats' AS status;

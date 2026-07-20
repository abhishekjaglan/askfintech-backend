-- Migration: (re)converge revpro_gl_reconciliation to the FINAL shape — a plain
-- synthetic `id BIGSERIAL PRIMARY KEY` with `rc_id` as a non-unique column.
--
-- Background: an earlier iteration of this table tried grouping raw CSV rows by
-- (rc_id, period_name) at LOAD TIME (summing amounts, keeping the most-recent row
-- for everything else, tracking a `source_row_count`). That was reverted per
-- product decision: ingestion must load the source file AS-IS with no
-- transformation/deduplication at load time. RC_ID duplication (confirmed
-- directly against the file — e.g. RC_ID 10004 appears 7+ times with different
-- GROUP_ID/PERIOD_NAME/amounts) is handled at QUERY time instead, via the
-- `groupBy` filter in RevProRepository (COUNT(DISTINCT rc_id) vs COUNT(*)).
--
-- This migration is idempotent and safe to run regardless of which prior shape
-- the table is currently in:
--   (a) the very first version: `rc_id BIGINT PRIMARY KEY` (fails to load any
--       file with duplicate rc_ids), or
--   (b) the abandoned composite-key version: `id BIGSERIAL PRIMARY KEY` +
--       `source_row_count` + `UNIQUE (rc_id, period_name)`.
--
-- Run as: docker exec -i rag-postgres psql -U rag_user -d rag_analytics -f /path/to/this/file.sql
-- or paste into psql directly. Then re-run `npm run revpro:load-local` (or
-- `revpro:load-data`) — the loader TRUNCATEs and reloads from scratch anyway.

-- Wipe any partially-loaded / inconsistent data from earlier attempts. Safe: the
-- loader always does a full TRUNCATE + reload, so this table never holds data
-- that isn't trivially reproducible by re-running the load script.
TRUNCATE TABLE revpro_gl_reconciliation;

-- Drop the composite unique constraint, if present (from the abandoned approach).
ALTER TABLE revpro_gl_reconciliation DROP CONSTRAINT IF EXISTS uq_revpro_rc_id_period;

-- Drop the source_row_count column, if present (from the abandoned approach).
ALTER TABLE revpro_gl_reconciliation DROP COLUMN IF EXISTS source_row_count;

-- Drop whatever the current primary key is (covers both the rc_id-only PK from
-- the very first version, and an id PK from the abandoned version — Postgres
-- always names the PK constraint "{table}_pkey" by default regardless of which
-- column(s) it's on, so this single DROP handles either starting state).
ALTER TABLE revpro_gl_reconciliation DROP CONSTRAINT IF EXISTS revpro_gl_reconciliation_pkey;

-- Ensure the synthetic id column exists (no-op if the abandoned migration already added it).
ALTER TABLE revpro_gl_reconciliation ADD COLUMN IF NOT EXISTS id BIGSERIAL;

-- rc_id is no longer required or unique — duplicates are expected and preserved as-is.
ALTER TABLE revpro_gl_reconciliation ALTER COLUMN rc_id DROP NOT NULL;

-- Make id the primary key.
ALTER TABLE revpro_gl_reconciliation ADD PRIMARY KEY (id);

GRANT USAGE, SELECT ON SEQUENCE revpro_gl_reconciliation_id_seq TO rag_user;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_revpro_rc_id ON revpro_gl_reconciliation(rc_id);

COMMENT ON TABLE revpro_gl_reconciliation IS 'RevPro (Zuora RevPro) to Oracle GL reconciliation status export — one row per raw CSV row, loaded as-is (RC_ID is not unique in the source and duplicates are preserved; use COUNT(DISTINCT rc_id) in analytics queries for a deduplicated view).';
COMMENT ON COLUMN revpro_gl_reconciliation.rc_id IS 'Source system record id — intentionally NOT unique/constrained; the same rc_id can legitimately repeat across rows (e.g. reprocessing cycles). Grouping is applied at query time via the groupBy filter, not at load time.';

SELECT 'revpro_gl_reconciliation reverted to plain autoincrement id + non-unique rc_id' AS status;


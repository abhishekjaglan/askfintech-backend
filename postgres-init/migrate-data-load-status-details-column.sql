-- Migration: Add missing `details` column to data_load_status
--
-- 06-data-load-status.sql already defines `details JSONB DEFAULT '{}'`, but that
-- init script only runs automatically when the Postgres container's data volume
-- is created fresh. Existing/older local dev containers (created before this
-- column was added) are missing it, which breaks dataLoadStatusService.recordJobStart
-- / recordJobSuccess / recordJobFailure for ANY job (not specific to RevPro-GL) with:
--   "column \"details\" of relation \"data_load_status\" does not exist"
--
-- Safe to run on any environment — no-op if the column already exists.
-- Run as: docker exec -i rag-postgres psql -U rag_user -d rag_analytics -f /path/to/this/file.sql
-- or paste into psql directly.

ALTER TABLE data_load_status
    ADD COLUMN IF NOT EXISTS details JSONB DEFAULT '{}';

COMMENT ON COLUMN data_load_status.details IS 'Additional JSON details (source file, period, etc.)';

SELECT 'data_load_status.details column present' AS status;

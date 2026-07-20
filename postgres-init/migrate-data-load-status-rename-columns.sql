-- Migration: rename legacy data_load_status columns to match the current schema
--
-- This dev DB's data_load_status table predates 06-data-load-status.sql and still
-- has the OLD column names (`ended_at`, `rows_processed`) instead of the current
-- ones (`completed_at`, `rows_affected`) that dataLoadStatusService.ts actually
-- queries. This breaks recordJobSuccess/recordJobFailure for ANY job (not specific
-- to RevPro-GL) with e.g.:
--   "column \"completed_at\" of relation \"data_load_status\" does not exist"
--
-- Uses information_schema checks so it's safe to run repeatedly / on environments
-- that already have the new column names (no-op in that case).
-- Run as: docker exec -i rag-postgres psql -U rag_user -d rag_analytics -f /path/to/this/file.sql
-- or paste into psql directly.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'data_load_status' AND column_name = 'ended_at'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'data_load_status' AND column_name = 'completed_at'
    ) THEN
        ALTER TABLE data_load_status RENAME COLUMN ended_at TO completed_at;
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'data_load_status' AND column_name = 'rows_processed'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'data_load_status' AND column_name = 'rows_affected'
    ) THEN
        ALTER TABLE data_load_status RENAME COLUMN rows_processed TO rows_affected;
    END IF;
END $$;

COMMENT ON COLUMN data_load_status.completed_at IS 'When the job completed (success or failure)';
COMMENT ON COLUMN data_load_status.rows_affected IS 'Number of rows processed/inserted/updated';

SELECT 'data_load_status columns renamed to completed_at / rows_affected' AS status;

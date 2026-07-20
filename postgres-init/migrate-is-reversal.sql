-- Migration: Add is_reversal generated column to manual_journal_entries
-- Run on VM:    sudo psql -U postgres -d rag_analytics -f migrate-is-reversal.sql
-- Run on Docker: docker exec -i rag-postgres psql -U rag_user -d rag_analytics -f /docker-entrypoint-initdb.d/migrate-is-reversal.sql
--
-- NOTE: The backend queries filter on is_reversal directly, so this column MUST exist.
-- Run this migration on existing databases before deploying the reversal filter feature.

DO $$
BEGIN
    ALTER TABLE manual_journal_entries
    ADD COLUMN is_reversal BOOLEAN GENERATED ALWAYS AS (
        LOWER(LEFT(journal_entry_batch_name, 8)) = 'reverses'
    ) STORED;
EXCEPTION WHEN duplicate_column THEN
    RAISE NOTICE 'Column is_reversal already exists, skipping.';
END $$;

CREATE INDEX IF NOT EXISTS idx_mje_is_reversal ON manual_journal_entries(is_reversal);

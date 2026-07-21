-- Migration: Make account_id nullable in ATR2 and ATR4 tables
-- This allows rows with empty ACCOUNT_ID from source CSV files to be inserted as NULL
-- instead of being rejected by the NOT NULL constraint.
--
-- Run: sudo -u postgres psql -d rag_analytics < migrate-atr-account-id-nullable.sql

-- ATR2: Drop NOT NULL constraint on account_id
ALTER TABLE account_reconciliations_atr2
    ALTER COLUMN account_id DROP NOT NULL;

-- ATR4: Drop NOT NULL constraint on account_id
ALTER TABLE reconciliation_details_atr4
    ALTER COLUMN account_id DROP NOT NULL;

-- Log
DO $$
BEGIN
    RAISE NOTICE 'account_id made nullable in both ATR2 and ATR4 tables';
END
$$;

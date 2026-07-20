-- ============================================================
-- Add ledger_based_region column to manual_journal_entries
-- Populated from ledger_region_map via ledger_name = ledger_code
-- ============================================================

-- 1. Add the column
ALTER TABLE manual_journal_entries
    ADD COLUMN IF NOT EXISTS ledger_based_region TEXT;

-- 2. Populate from the lookup table
UPDATE manual_journal_entries m
SET ledger_based_region = lrm.region
FROM ledger_region_map lrm
WHERE m.ledger_name = lrm.ledger_code
  AND m.ledger_based_region IS NULL;

-- 3. Set unmatched rows to 'ATM Consol Hybrid' (those not in ledger_region_map)
UPDATE manual_journal_entries
SET ledger_based_region = 'ATM Consol Hybrid'
WHERE ledger_based_region IS NULL;

-- 4. Index for grouped aggregations
CREATE INDEX IF NOT EXISTS idx_mje_ledger_based_region
    ON manual_journal_entries (ledger_based_region)
    WHERE ledger_based_region IS NOT NULL;

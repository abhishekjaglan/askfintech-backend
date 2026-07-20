-- ============================================================
-- Ledger Region Map
-- Maps primary ledger codes to geographic regions.
-- Source: ATM Ledger Sets Prod 0415.csv
-- ============================================================

CREATE TABLE IF NOT EXISTS ledger_region_map (
    id              SERIAL PRIMARY KEY,
    ledger_set_name TEXT NOT NULL,           -- e.g. 'ATM APAC ledger Set'
    ledger_code     TEXT NOT NULL UNIQUE,    -- e.g. 'ATMAU-PL-AUD'  (matches manual_journal_entries.ledger_name)
    ledger_type     TEXT NOT NULL,           -- e.g. 'Primary'
    description     TEXT,                    -- e.g. 'Australia Primary Ledger'
    region          TEXT NOT NULL            -- normalised display name: APAC, MEA, CLA, Europe, NAMER
);

-- Fast lookup when joining to MJE table
CREATE INDEX IF NOT EXISTS idx_ledger_region_map_code ON ledger_region_map (ledger_code);
CREATE INDEX IF NOT EXISTS idx_ledger_region_map_region ON ledger_region_map (region);

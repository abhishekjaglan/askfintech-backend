-- PostgreSQL schema for CATM Manual Journal Entries (MJE) table
-- New file format notes:
--   1) Uses the second LEDGER_ID column from source file (actual per-row ledger id)
--   2) Splits CONCATENATED_SEGMENTS into segment1..segment7

DROP TABLE IF EXISTS catm_manual_journal_entries CASCADE;

CREATE TABLE catm_manual_journal_entries (
    id SERIAL PRIMARY KEY,
    source TEXT,
    period TEXT,
    ledger_id TEXT,
    je_header_id TEXT,
    jrnl_name TEXT,
    jrnl_desc TEXT,
    jrnl_header_curr TEXT,
    ledger_currency TEXT,
    posted_date TIMESTAMP,
    status TEXT,
    je_source TEXT,
    je_category TEXT,
    created_by TEXT,
    h_creation_date TIMESTAMP,
    period_name TEXT,
    period_year INTEGER,
    period_num INTEGER,
    je_line_num INTEGER,
    jrnl_ln_curr TEXT,
    jrnl_line_desc TEXT,
    eff_date TIMESTAMP,
    accounted_dr NUMERIC,
    accounted_cr NUMERIC,
    entered_dr NUMERIC,
    entered_cr NUMERIC,
    je_batch_id TEXT,
    batch_name TEXT,
    segment1 TEXT,
    segment2 TEXT,
    segment3 TEXT,
    segment4 TEXT,
    segment5 TEXT,
    segment6 TEXT,
    segment7 TEXT,
    appr_emp_id TEXT,
    act_type TEXT,
    h_last_updated_date TIMESTAMP,
    h_last_updated_by TEXT,
    foreign_exchange_date TIMESTAMP,
    foreign_exchange_method TEXT,
    accrual_rev_status TEXT,
    accrual_rev_je_header_id TEXT,
    accrual_rev_period_name TEXT,
    time_posted TEXT,
    je_category_name TEXT,
    language TEXT,
    source_lang TEXT,
    user_je_category_name TEXT,
    description TEXT,
    ledger_name TEXT,
    foreign_exchange_rate NUMERIC,
    load_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    -- Pre-computed columns for performance (GENERATED ALWAYS AS STORED)
    accounting_period INTEGER GENERATED ALWAYS AS (
        CASE
            WHEN period_year IS NOT NULL AND period_num IS NOT NULL
            THEN period_year * 100 + period_num
            ELSE NULL
        END
    ) STORED,

    net_amount NUMERIC GENERATED ALWAYS AS (
        COALESCE(accounted_dr, 0) - COALESCE(accounted_cr, 0)
    ) STORED,

    poster_id TEXT GENERATED ALWAYS AS (
        LOWER(SPLIT_PART(created_by, '@', 1))
    ) STORED,

    is_reversal BOOLEAN GENERATED ALWAYS AS (
        LOWER(LEFT(batch_name, 8)) = 'reverses' OR LOWER(LEFT(jrnl_name, 8)) = 'reverses'
    ) STORED
);

-- Ensure rag_user owns table and sequence
ALTER TABLE catm_manual_journal_entries OWNER TO rag_user;
ALTER SEQUENCE catm_manual_journal_entries_id_seq OWNER TO rag_user;

-- Create indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_catm_mje_accounting_period ON catm_manual_journal_entries(accounting_period);
CREATE INDEX IF NOT EXISTS idx_catm_mje_period_year ON catm_manual_journal_entries(period_year);
CREATE INDEX IF NOT EXISTS idx_catm_mje_period_name ON catm_manual_journal_entries(period_name);
CREATE INDEX IF NOT EXISTS idx_catm_mje_ledger_name ON catm_manual_journal_entries(ledger_name);
CREATE INDEX IF NOT EXISTS idx_catm_mje_je_source ON catm_manual_journal_entries(je_source);
CREATE INDEX IF NOT EXISTS idx_catm_mje_je_category ON catm_manual_journal_entries(je_category);
CREATE INDEX IF NOT EXISTS idx_catm_mje_created_by ON catm_manual_journal_entries(created_by);
CREATE INDEX IF NOT EXISTS idx_catm_mje_poster_id ON catm_manual_journal_entries(poster_id);
CREATE INDEX IF NOT EXISTS idx_catm_mje_posted_date ON catm_manual_journal_entries(posted_date);
CREATE INDEX IF NOT EXISTS idx_catm_mje_segment1 ON catm_manual_journal_entries(segment1);
CREATE INDEX IF NOT EXISTS idx_catm_mje_segment3 ON catm_manual_journal_entries(segment3);
CREATE INDEX IF NOT EXISTS idx_catm_mje_act_type ON catm_manual_journal_entries(act_type);
CREATE INDEX IF NOT EXISTS idx_catm_mje_status ON catm_manual_journal_entries(status);

-- Composite indexes for dashboard queries
CREATE INDEX IF NOT EXISTS idx_catm_mje_period_source ON catm_manual_journal_entries(accounting_period, je_source);
CREATE INDEX IF NOT EXISTS idx_catm_mje_period_segment1 ON catm_manual_journal_entries(accounting_period, segment1);
CREATE INDEX IF NOT EXISTS idx_catm_mje_period_poster ON catm_manual_journal_entries(accounting_period, poster_id);

-- Grant permissions
GRANT SELECT, INSERT, UPDATE, DELETE ON catm_manual_journal_entries TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE catm_manual_journal_entries_id_seq TO rag_user;

\echo 'CATM Manual Journal Entries table created successfully'

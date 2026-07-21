-- PostgreSQL schema for Journal Audit Actions table
-- Stores Oracle audit trail data for journal batches (CREATED, APPROVED, POSTED, etc.)
-- Used to track approver counts per batch for the Dollar Threshold by Company feature
--
-- Run this as: sudo -u postgres psql -d rag_analytics < 07-journal-audit-schema.sql
-- Or manually: psql -h 127.0.0.1 -U rag_user -d rag_analytics -f 07-journal-audit-schema.sql

-- Create the journal_audit_actions table
CREATE TABLE IF NOT EXISTS journal_audit_actions (
    id SERIAL PRIMARY KEY,

    -- Ledger & Batch identifiers
    ledger TEXT,                                   -- e.g., "ATM Consol Hybrid", "ATMUS-SL-USD"
    batch_id BIGINT,                               -- Oracle batch ID (e.g., 3706062)
    batch_name TEXT,                               -- Key join field to MJE journal_entry_batch_name

    -- Period (stored as original + derived for filtering)
    period TEXT,                                   -- Original: "'02-26", "'01-26"
    accounting_period INTEGER,                     -- Derived: 202602, 202601 (matches MJE accounting_period_year_month)

    -- Source system
    source TEXT,                                   -- e.g., "Spreadsheet", "Revaluation", "CATM FCCS TB"

    -- Timestamps
    creation_date TIMESTAMP,                       -- When batch was created
    posted_date TIMESTAMP,                         -- When batch was posted to GL
    action_date TIMESTAMP,                         -- When this specific action occurred

    -- Action tracking
    action TEXT,                                   -- CREATED, POSTED, APPROVED, REVERSED, etc.
    user_id TEXT,                                  -- QuicklookID of user who performed action
    user_name TEXT,                                -- Full name: "LAST, FIRST"

    -- Metadata
    load_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- INDEXES
-- ============================================================

-- Primary index for JOIN to MJE table on journal_entry_batch_name
CREATE INDEX IF NOT EXISTS idx_jaa_batch_name ON journal_audit_actions(batch_name);

-- Filter index for approval queries (WHERE action = 'APPROVED')
CREATE INDEX IF NOT EXISTS idx_jaa_action ON journal_audit_actions(action);

-- Composite index for the exact query pattern: JOIN on batch_name + filter on action
-- This is the most critical index for the threshold-by-company query performance
CREATE INDEX IF NOT EXISTS idx_jaa_batch_action ON journal_audit_actions(batch_name, action);

-- Period filtering (align with MJE dashboard filters)
CREATE INDEX IF NOT EXISTS idx_jaa_period ON journal_audit_actions(accounting_period);

-- User lookups (for approver detail queries)
CREATE INDEX IF NOT EXISTS idx_jaa_user_id ON journal_audit_actions(user_id);

-- ============================================================
-- PERMISSIONS
-- ============================================================

-- Write user (rag_user) - full access for data loading
GRANT ALL PRIVILEGES ON journal_audit_actions TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE journal_audit_actions_id_seq TO rag_user;

-- Read-only user (rag_readonly) - SELECT only for app runtime queries
GRANT SELECT ON journal_audit_actions TO rag_readonly;

-- ============================================================
-- DOCUMENTATION
-- ============================================================

COMMENT ON TABLE journal_audit_actions IS 'Oracle audit trail for journal batches. Tracks actions (CREATED, APPROVED, POSTED, REVERSED) with user/timestamp. JOIN to manual_journal_entries on batch_name = journal_entry_batch_name.';

COMMENT ON COLUMN journal_audit_actions.ledger IS 'Ledger name from Oracle (e.g., ATM Consol Hybrid, ATMUS-SL-USD)';
COMMENT ON COLUMN journal_audit_actions.batch_id IS 'Oracle internal batch ID (numeric)';
COMMENT ON COLUMN journal_audit_actions.batch_name IS 'Batch name - JOIN key to manual_journal_entries.journal_entry_batch_name';
COMMENT ON COLUMN journal_audit_actions.period IS 'Original period string from CSV (e.g., ''02-26)';
COMMENT ON COLUMN journal_audit_actions.accounting_period IS 'Derived period as YYYYMM integer (e.g., 202602) for filtering alignment with MJE';
COMMENT ON COLUMN journal_audit_actions.source IS 'Journal source system (Spreadsheet, Revaluation, CATM FCCS TB, etc.)';
COMMENT ON COLUMN journal_audit_actions.creation_date IS 'Timestamp when the batch was originally created';
COMMENT ON COLUMN journal_audit_actions.posted_date IS 'Timestamp when the batch was posted to the General Ledger';
COMMENT ON COLUMN journal_audit_actions.action_date IS 'Timestamp when this specific action occurred';
COMMENT ON COLUMN journal_audit_actions.action IS 'Action type: CREATED, POSTED, APPROVED, SENT_APPROVAL, REVERSED, REJECTED, WITHDRAWN, ORA_AUTO APPROVED, etc.';
COMMENT ON COLUMN journal_audit_actions.user_id IS 'QuicklookID of user who performed the action (e.g., AS251784)';
COMMENT ON COLUMN journal_audit_actions.user_name IS 'Full name of user in "LAST, FIRST" format';
COMMENT ON COLUMN journal_audit_actions.load_time IS 'Timestamp when this row was loaded into PostgreSQL';

-- Log successful initialization
DO $$
BEGIN
    RAISE NOTICE 'journal_audit_actions table initialized successfully';
END
$$;

-- Migration: Add Journal Approval columns to manual_journal_entries
-- Run this on existing databases to add the 4 new approval columns.
-- Safe to run multiple times (idempotent via IF NOT EXISTS).
--
-- Usage:
--   psql -h <host> -U rag_user -d rag_analytics -f migrate-approval-columns.sql
--   Or via SSH: sudo -u postgres psql -d rag_analytics < migrate-approval-columns.sql

-- Add the 4 new journal approval columns
ALTER TABLE manual_journal_entries ADD COLUMN IF NOT EXISTS journal_approval_status_code TEXT;
ALTER TABLE manual_journal_entries ADD COLUMN IF NOT EXISTS journal_approval_status_name TEXT;
ALTER TABLE manual_journal_entries ADD COLUMN IF NOT EXISTS journal_approved_by TEXT;
ALTER TABLE manual_journal_entries ADD COLUMN IF NOT EXISTS accrual_rev_status TEXT;

-- Add column comments
COMMENT ON COLUMN manual_journal_entries.journal_approval_status_code IS 'Journal approval workflow status code';
COMMENT ON COLUMN manual_journal_entries.journal_approval_status_name IS 'Journal approval workflow status name (e.g., Approved, Pending)';
COMMENT ON COLUMN manual_journal_entries.journal_approved_by IS 'User who approved the journal entry';
COMMENT ON COLUMN manual_journal_entries.accrual_rev_status IS 'Accrual reversal status';

-- Log successful migration
DO $$
BEGIN
    RAISE NOTICE 'Migration complete: Added journal approval columns to manual_journal_entries';
END
$$;

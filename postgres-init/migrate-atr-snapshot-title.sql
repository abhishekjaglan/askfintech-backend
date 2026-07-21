-- Migration: add title column to atr_key_callout_snapshots
ALTER TABLE atr_key_callout_snapshots
ADD COLUMN IF NOT EXISTS title TEXT;

COMMENT ON COLUMN atr_key_callout_snapshots.title IS 'Optional user-provided title/label for this snapshot.';

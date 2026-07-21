-- Migration: add snapshot_type column to atr_key_callout_snapshots
-- Differentiates between BD-15 automatic snapshots and manually created ones.

ALTER TABLE atr_key_callout_snapshots
ADD COLUMN IF NOT EXISTS snapshot_type TEXT NOT NULL DEFAULT 'manual';

-- Add check constraint for valid values
DO $$
BEGIN
    ALTER TABLE atr_key_callout_snapshots
    ADD CONSTRAINT chk_snapshot_type
    CHECK (snapshot_type IN ('automatic', 'manual'));
EXCEPTION
    WHEN duplicate_object THEN
        -- Constraint already exists
        NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_atr_key_callout_snapshots_type
    ON atr_key_callout_snapshots(snapshot_type);

COMMENT ON COLUMN atr_key_callout_snapshots.snapshot_type IS 'Type of snapshot: automatic (BD-15 scheduled) or manual (user-initiated).';

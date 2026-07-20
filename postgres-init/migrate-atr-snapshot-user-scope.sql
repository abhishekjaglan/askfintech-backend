-- Migration: scope manual ATR snapshots per user, while keeping automatic snapshots global.
-- Deletes legacy snapshots with no user assignment after user-scope columns are added.

ALTER TABLE atr_key_callout_snapshots
ADD COLUMN IF NOT EXISTS id BIGSERIAL;

ALTER TABLE atr_key_callout_snapshots
ADD COLUMN IF NOT EXISTS snapshot_type TEXT NOT NULL DEFAULT 'manual';

ALTER TABLE atr_key_callout_snapshots
ADD COLUMN IF NOT EXISTS created_by_user_id TEXT;

ALTER TABLE atr_key_callout_snapshots
ADD COLUMN IF NOT EXISTS created_by_email TEXT;

DELETE FROM atr_key_callout_snapshots
WHERE created_by_user_id IS NULL;

DO $$
DECLARE
    seq_name TEXT;
BEGIN
    seq_name := pg_get_serial_sequence('atr_key_callout_snapshots', 'id');
    IF seq_name IS NOT NULL THEN
        EXECUTE format(
            'UPDATE atr_key_callout_snapshots SET id = nextval(%L) WHERE id IS NULL',
            seq_name
        );
    END IF;
END $$;

ALTER TABLE atr_key_callout_snapshots
ALTER COLUMN id SET NOT NULL;

-- Legacy rows without a user owner are deleted (cleaned above).
-- This ensures only properly scoped snapshots remain.

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'atr_key_callout_snapshots_pkey'
          AND conrelid = 'atr_key_callout_snapshots'::regclass
    ) THEN
        ALTER TABLE atr_key_callout_snapshots DROP CONSTRAINT atr_key_callout_snapshots_pkey;
    END IF;
EXCEPTION
    WHEN undefined_table THEN
        NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE atr_key_callout_snapshots
    ADD CONSTRAINT atr_key_callout_snapshots_pkey PRIMARY KEY (id);
EXCEPTION
    WHEN duplicate_object THEN
        NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_atr_key_callout_snapshots_type
    ON atr_key_callout_snapshots(snapshot_type);

CREATE UNIQUE INDEX IF NOT EXISTS uq_atr_key_callout_snapshots_auto_date
    ON atr_key_callout_snapshots(snapshot_date)
    WHERE snapshot_type = 'automatic';

CREATE UNIQUE INDEX IF NOT EXISTS uq_atr_key_callout_snapshots_manual_user_date
    ON atr_key_callout_snapshots(snapshot_date, created_by_user_id)
    WHERE snapshot_type = 'manual';

DO $$
BEGIN
    ALTER TABLE atr_key_callout_snapshots
    ADD CONSTRAINT chk_snapshot_type
    CHECK (snapshot_type IN ('automatic', 'manual'));
EXCEPTION
    WHEN duplicate_object THEN
        NULL;
END $$;

DO $$
BEGIN
    ALTER TABLE atr_key_callout_snapshots
    ADD CONSTRAINT chk_snapshot_manual_requires_user
    CHECK (
      (snapshot_type = 'automatic' AND created_by_user_id IS NULL)
      OR (snapshot_type = 'manual' AND created_by_user_id IS NOT NULL)
    );
EXCEPTION
    WHEN duplicate_object THEN
        NULL;
END $$;

COMMENT ON COLUMN atr_key_callout_snapshots.created_by_user_id IS 'User ID for manual snapshots; null for automatic snapshots.';
COMMENT ON COLUMN atr_key_callout_snapshots.created_by_email IS 'User email for manual snapshots; null for automatic snapshots.';

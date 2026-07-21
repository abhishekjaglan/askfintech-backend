-- ATR FX rates + key callouts snapshot tables

CREATE TABLE IF NOT EXISTS atr_fx_rates (
    id SERIAL PRIMARY KEY,
    period_year_month INTEGER NOT NULL,
    from_currency TEXT NOT NULL,
    to_currency TEXT NOT NULL DEFAULT 'USD',
    rate NUMERIC(20,10) NOT NULL,
    rate_date DATE,
    source_file TEXT,
    loaded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_atr_fx_rates_period_pair
    ON atr_fx_rates(period_year_month, UPPER(from_currency), UPPER(to_currency));

CREATE INDEX IF NOT EXISTS idx_atr_fx_rates_period
    ON atr_fx_rates(period_year_month);

CREATE INDEX IF NOT EXISTS idx_atr_fx_rates_from_to
    ON atr_fx_rates(UPPER(from_currency), UPPER(to_currency));

GRANT ALL PRIVILEGES ON atr_fx_rates TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE atr_fx_rates_id_seq TO rag_user;
GRANT SELECT ON atr_fx_rates TO rag_readonly;

COMMENT ON TABLE atr_fx_rates IS 'FX rates used for ATR CATM functional amount conversion to reporting currency (USD) in key callouts threshold calculations.';
COMMENT ON COLUMN atr_fx_rates.period_year_month IS 'Period in YYYYMM format';
COMMENT ON COLUMN atr_fx_rates.from_currency IS 'Functional/source currency code';
COMMENT ON COLUMN atr_fx_rates.to_currency IS 'Target/reporting currency code (USD by default)';
COMMENT ON COLUMN atr_fx_rates.rate IS 'Conversion factor from from_currency to to_currency';


CREATE TABLE IF NOT EXISTS atr_key_callout_snapshots (
    id BIGSERIAL PRIMARY KEY,
    snapshot_date DATE NOT NULL,
    title TEXT,
    filters JSONB NOT NULL,
    payload JSONB NOT NULL,
    current_period INTEGER NOT NULL,
    comparison_period INTEGER NOT NULL,
    snapshot_type TEXT NOT NULL DEFAULT 'manual',
    created_by_user_id TEXT,
    created_by_email TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_atr_key_callout_snapshots_created_at
    ON atr_key_callout_snapshots(created_at DESC);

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

GRANT ALL PRIVILEGES ON atr_key_callout_snapshots TO rag_user;
GRANT SELECT ON atr_key_callout_snapshots TO rag_readonly;

COMMENT ON TABLE atr_key_callout_snapshots IS 'Stored key-callouts dashboard snapshots: user-scoped manual snapshots and globally visible automatic snapshots.';
COMMENT ON COLUMN atr_key_callout_snapshots.snapshot_date IS 'Business snapshot date selected by user (YYYY-MM-DD).';
COMMENT ON COLUMN atr_key_callout_snapshots.filters IS 'ATR filters used to compute the snapshot payload.';
COMMENT ON COLUMN atr_key_callout_snapshots.payload IS 'JSON payload with key callouts, historical grid, region/amount, aging summary, and account reconciliation trend analysis visuals. JSONB - no schema migration needed when new fields are added to this payload shape.';
COMMENT ON COLUMN atr_key_callout_snapshots.snapshot_type IS 'Type of snapshot: automatic (scheduled) or manual (user-initiated).';
COMMENT ON COLUMN atr_key_callout_snapshots.created_by_user_id IS 'User ID for manual snapshots; null for automatic snapshots.';
COMMENT ON COLUMN atr_key_callout_snapshots.created_by_email IS 'User email for manual snapshots; null for automatic snapshots.';

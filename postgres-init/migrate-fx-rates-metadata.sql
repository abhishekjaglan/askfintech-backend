-- Migration: Add metadata columns to atr_fx_rates
-- Supports the new CSV format with additional fields: Rate Type, Last Updated By, Last Updated Date

-- Add new columns
ALTER TABLE atr_fx_rates
    ADD COLUMN IF NOT EXISTS rate_type TEXT,
    ADD COLUMN IF NOT EXISTS last_updated_by TEXT,
    ADD COLUMN IF NOT EXISTS last_updated_date TIMESTAMP WITH TIME ZONE;

-- Add index on rate_type for potential filtering
CREATE INDEX IF NOT EXISTS idx_atr_fx_rates_rate_type
    ON atr_fx_rates(rate_type) WHERE rate_type IS NOT NULL;

-- Comments for new columns
COMMENT ON COLUMN atr_fx_rates.rate_type IS 'Type of rate (e.g., Accounting, GLOBAL Month End).';
COMMENT ON COLUMN atr_fx_rates.last_updated_by IS 'Name of person who last updated the rate in source system.';
COMMENT ON COLUMN atr_fx_rates.last_updated_date IS 'Timestamp when the rate was last updated in source system.';

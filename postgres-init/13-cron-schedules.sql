-- Cron Job Schedules Table
-- Single source of truth for job scheduling configuration.
-- Job execution tracking is handled by data_load_status table.

CREATE TABLE IF NOT EXISTS cron_schedules (
    job_name TEXT PRIMARY KEY,
    cron_expression TEXT,                                -- NULL for dynamically scheduled jobs (e.g., snapshot)
    timezone TEXT NOT NULL DEFAULT 'America/New_York',
    is_enabled BOOLEAN NOT NULL DEFAULT true,
    description TEXT,
    job_type TEXT NOT NULL DEFAULT 'recurring',          -- 'recurring' or 'one-time'
    next_run_at TIMESTAMP WITH TIME ZONE,                -- For one-time jobs: the scheduled execution time
    metadata JSONB,                                      -- Additional job-specific config
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cron_schedules_enabled
    ON cron_schedules(is_enabled) WHERE is_enabled = true;

CREATE INDEX IF NOT EXISTS idx_cron_schedules_next_run
    ON cron_schedules(next_run_at) WHERE next_run_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cron_schedules_job_type
    ON cron_schedules(job_type);

-- Trigger to auto-update updated_at
CREATE OR REPLACE FUNCTION update_cron_schedules_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_cron_schedules_updated_at ON cron_schedules;
CREATE TRIGGER trg_cron_schedules_updated_at
    BEFORE UPDATE ON cron_schedules
    FOR EACH ROW
    EXECUTE FUNCTION update_cron_schedules_updated_at();

-- Seed default job schedules
INSERT INTO cron_schedules (job_name, cron_expression, timezone, is_enabled, description, job_type)
VALUES 
    ('close_task_data_load', '*/10 * * * *', 'America/New_York', true, 
     'Syncs Close Task data from source systems every 10 minutes during close window.', 'recurring'),
    ('mje_incremental_load', '0 */3 * * *', 'America/New_York', true,
     'MJE incremental load every 3 hours ET.', 'recurring'),
    ('atr_data_load', '0 */3 * * *', 'America/New_York', true,
     'ATR data load every 3 hours ET.', 'recurring'),
    ('atr_snapshot_planner', '1 0 1 * *', 'America/New_York', true,
     'Monthly planner that computes BD15 and schedules the auto-snapshot. Runs 1st of each month at 12:01 AM ET.', 'recurring'),
    ('atr_snapshot', NULL, 'America/New_York', true,
     'Auto-snapshot of ATR Key Callouts on BD15 (15th business day) of each month. Dynamically scheduled by planner.', 'one-time')
ON CONFLICT (job_name) DO NOTHING;

-- Grant permissions
GRANT ALL PRIVILEGES ON cron_schedules TO rag_user;
GRANT SELECT ON cron_schedules TO rag_readonly;

COMMENT ON TABLE cron_schedules IS 'Central registry of job scheduling configuration. Execution tracking is in data_load_status.';
COMMENT ON COLUMN cron_schedules.job_name IS 'Unique identifier for the job (snake_case).';
COMMENT ON COLUMN cron_schedules.cron_expression IS 'Standard cron expression (5 or 6 fields). NULL for dynamically scheduled jobs.';
COMMENT ON COLUMN cron_schedules.timezone IS 'IANA timezone for cron evaluation (default: America/New_York).';
COMMENT ON COLUMN cron_schedules.job_type IS 'recurring = runs on cron schedule, one-time = runs once at next_run_at then disables.';
COMMENT ON COLUMN cron_schedules.next_run_at IS 'For one-time jobs: the scheduled execution time. For recurring: informational.';
COMMENT ON COLUMN cron_schedules.metadata IS 'Job-specific config (e.g., snapshot filters, period settings).';

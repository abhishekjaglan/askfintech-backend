-- Migration: align scheduler config to BD15 snapshots and 3-hour MJE cadence.
-- Safe to run multiple times.
--
-- Run on Docker:
--   docker exec -i rag-postgres psql -U rag_user -d rag_analytics \
--     -f /docker-entrypoint-initdb.d/migrate-cron-schedules-bd15-and-mje-3hour.sql
--
-- Run on VM:
--   psql -h <host> -U rag_user -d rag_analytics \
--     -f migrate-cron-schedules-bd15-and-mje-3hour.sql

BEGIN;

UPDATE cron_schedules
SET cron_expression = '0 */3 * * *',
    timezone = 'America/New_York',
    description = 'MJE incremental load every 3 hours ET.'
WHERE job_name = 'mje_incremental_load';

UPDATE cron_schedules
SET cron_expression = '0 */3 * * *',
    timezone = 'America/New_York',
    description = 'ATR data load every 3 hours ET.'
WHERE job_name = 'atr_data_load';

UPDATE cron_schedules
SET timezone = 'America/New_York',
    description = 'Monthly planner that computes BD15 and schedules the auto-snapshot. Runs 1st of each month at 12:01 AM ET.'
WHERE job_name = 'atr_snapshot_planner';

UPDATE cron_schedules
SET timezone = 'America/New_York',
    description = 'Auto-snapshot of ATR Key Callouts on BD15 (15th business day) of each month. Dynamically scheduled by planner.'
WHERE job_name = 'atr_snapshot';

-- Force planner-owned snapshot schedules to be recalculated with BD15 logic.
-- Scheduler startup will immediately repopulate next_run_at with the correct date.
UPDATE cron_schedules
SET next_run_at = NULL,
    is_enabled = true,
    metadata = (COALESCE(metadata, '{}'::jsonb) - 'period_year_month') || jsonb_build_object(
        'scheduled_by', 'atr_snapshot_planner',
        'rescheduled_reason', 'bd15_cutover',
        'rescheduled_at', NOW()::text
    )
WHERE job_name = 'atr_snapshot'
  AND COALESCE(metadata->>'scheduled_by', 'atr_snapshot_planner') = 'atr_snapshot_planner';

COMMIT;

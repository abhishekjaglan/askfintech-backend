/**
 * Cron Schedule Types
 * Type definitions for the cron_schedules table and related operations.
 * Note: Job execution tracking is handled by data_load_status table.
 */

export type JobType = 'recurring' | 'one-time';

export interface CronSchedule {
    job_name: string;
    cron_expression: string | null;
    timezone: string;
    is_enabled: boolean;
    description: string | null;
    job_type: JobType;
    next_run_at: string | null;
    metadata: Record<string, any> | null;
    created_at: string;
    updated_at: string;
}

export interface CronScheduleUpdate {
    cron_expression?: string | null;
    timezone?: string;
    is_enabled?: boolean;
    description?: string;
    next_run_at?: Date | null;
    metadata?: Record<string, any>;
}

export interface ScheduledJobConfig {
    job_name: string;
    cron_expression: string;
    timezone: string;
    is_enabled: boolean;
}

export interface SnapshotScheduleInfo {
    job_name: string;
    next_run_at: string | null;
    is_enabled: boolean;
    timezone: string;
    period_year_month: number | null;  // The period this snapshot will capture
    scheduled_by: string | null;       // Who scheduled it (planner vs hotfix)
}

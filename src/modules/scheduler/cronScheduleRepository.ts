/**
 * Cron Schedule Repository
 * Handles all DB operations for cron job schedule configuration.
 * Note: Job execution tracking is handled by data_load_status.
 */

import { logger } from '../../shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';
import type {
    CronSchedule,
    CronScheduleUpdate,
    ScheduledJobConfig,
} from './cronScheduleTypes.js';

export class CronScheduleRepository {
    /**
     * Get all enabled job schedules (for SchedulerService startup).
     */
    async getEnabledSchedules(): Promise<ScheduledJobConfig[]> {
        const sql = `
            SELECT job_name, cron_expression, timezone, is_enabled
            FROM cron_schedules
            WHERE is_enabled = true
              AND cron_expression IS NOT NULL
              AND job_type = 'recurring'
            ORDER BY job_name
        `;

        try {
            const result = await PostgresConnection.executeQuery<ScheduledJobConfig>(sql);
            return result.rows;
        } catch (error: any) {
            logger.error('❌ Failed to fetch enabled cron schedules:', error.message);
            return [];
        }
    }

    /**
     * Get a single schedule by job name.
     */
    async getByJobName(jobName: string): Promise<CronSchedule | null> {
        const sql = `
            SELECT job_name, cron_expression, timezone, is_enabled, description,
                   job_type, next_run_at::text, metadata,
                   created_at::text, updated_at::text
            FROM cron_schedules
            WHERE job_name = $1
        `;

        try {
            const result = await PostgresConnection.executeQuery<CronSchedule>(sql, [jobName]);
            return result.rows[0] || null;
        } catch (error: any) {
            logger.error(`❌ Failed to fetch cron schedule for ${jobName}:`, error.message);
            return null;
        }
    }

    /**
     * Get all schedules (for admin/monitoring).
     */
    async getAll(): Promise<CronSchedule[]> {
        const sql = `
            SELECT job_name, cron_expression, timezone, is_enabled, description,
                   job_type, next_run_at::text, metadata,
                   created_at::text, updated_at::text
            FROM cron_schedules
            ORDER BY job_name
        `;

        try {
            const result = await PostgresConnection.executeQuery<CronSchedule>(sql);
            return result.rows;
        } catch (error: any) {
            logger.error('❌ Failed to fetch all cron schedules:', error.message);
            return [];
        }
    }

    /**
     * Update a job schedule configuration.
     */
    async update(jobName: string, updates: CronScheduleUpdate): Promise<boolean> {
        const setClauses: string[] = [];
        const values: any[] = [];
        let paramIndex = 1;

        if (updates.cron_expression !== undefined) {
            setClauses.push(`cron_expression = $${paramIndex++}`);
            values.push(updates.cron_expression);
        }
        if (updates.timezone !== undefined) {
            setClauses.push(`timezone = $${paramIndex++}`);
            values.push(updates.timezone);
        }
        if (updates.is_enabled !== undefined) {
            setClauses.push(`is_enabled = $${paramIndex++}`);
            values.push(updates.is_enabled);
        }
        if (updates.description !== undefined) {
            setClauses.push(`description = $${paramIndex++}`);
            values.push(updates.description);
        }
        if (updates.next_run_at !== undefined) {
            setClauses.push(`next_run_at = $${paramIndex++}`);
            values.push(updates.next_run_at);
        }
        if (updates.metadata !== undefined) {
            setClauses.push(`metadata = $${paramIndex++}`);
            values.push(JSON.stringify(updates.metadata));
        }

        if (setClauses.length === 0) {
            return false;
        }

        values.push(jobName);
        const sql = `
            UPDATE cron_schedules
            SET ${setClauses.join(', ')}
            WHERE job_name = $${paramIndex}
        `;

        try {
            const result = await PostgresWriteConnection.executeQuery(sql, values);
            return (result.rowCount ?? 0) > 0;
        } catch (error: any) {
            logger.error(`❌ Failed to update cron schedule ${jobName}:`, error.message);
            throw error;
        }
    }

    /**
     * Set the next_run_at for a one-time job (e.g., snapshot).
     *
     * @param runAtLocalTimestamp - Local wall-clock timestamp string (YYYY-MM-DD HH:mm:ss)
     * interpreted in the job row's timezone.
     */
    async scheduleOneTimeJob(
        jobName: string,
        runAtLocalTimestamp: string,
        metadata?: Record<string, any>
    ): Promise<boolean> {
        const sql = `
            UPDATE cron_schedules
            SET next_run_at = ($2::timestamp AT TIME ZONE timezone),
                is_enabled = true,
                metadata = CASE
                    WHEN $3::jsonb IS NULL THEN metadata
                    ELSE COALESCE(metadata, '{}'::jsonb) || $3::jsonb
                END
            WHERE job_name = $1
              AND job_type = 'one-time'
        `;

        try {
            const result = await PostgresWriteConnection.executeQuery(sql, [
                jobName,
                runAtLocalTimestamp,
                metadata ? JSON.stringify(metadata) : null,
            ]);
            logger.info(`📅 Scheduled one-time job ${jobName} for ${runAtLocalTimestamp} (job timezone)`);
            return (result.rowCount ?? 0) > 0;
        } catch (error: any) {
            logger.error(`❌ Failed to schedule one-time job ${jobName}:`, error.message);
            return false;
        }
    }

    /**
     * Disable a job after a one-time run completes.
     */
    async markOneTimeComplete(jobName: string): Promise<void> {
        const sql = `
            UPDATE cron_schedules
            SET next_run_at = NULL,
                is_enabled = false
            WHERE job_name = $1 AND job_type = 'one-time'
        `;

        try {
            await PostgresWriteConnection.executeQuery(sql, [jobName]);
        } catch (error: any) {
            logger.error(`❌ Failed to mark one-time job ${jobName} complete:`, error.message);
        }
    }
}

// Singleton instance
export const cronScheduleRepository = new CronScheduleRepository();

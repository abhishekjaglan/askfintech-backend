/**
 * Data Load Status Repository
 * Handles all DB operations for data load job tracking.
 */

import { logger } from '../../shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';
import type { DataLoadStatus } from './dataLoadStatusTypes.js';

export class DataLoadStatusRepository {
    async recordJobStart(
        jobName: string,
        details?: Record<string, any>
    ): Promise<number> {
        const sql = `
            INSERT INTO data_load_status (job_name, status, started_at, details)
            VALUES ($1, 'running', CURRENT_TIMESTAMP, $2)
            RETURNING id
        `;

        try {
            const result = await PostgresWriteConnection.executeQuery(sql, [
                jobName,
                JSON.stringify(details || {}),
            ]);

            const id = result.rows[0]?.id;
            logger.info(`📊 Data load job started: ${jobName} (id: ${id})`);
            return id;
        } catch (error: any) {
            logger.error(`❌ Failed to record job start for ${jobName}:`, error.message);
            throw error;
        }
    }

    async recordJobSuccess(
        jobId: number,
        rowsAffected?: number,
        details?: Record<string, any>
    ): Promise<void> {
        const sql = `
            UPDATE data_load_status
            SET status = 'success',
                completed_at = CURRENT_TIMESTAMP,
                rows_affected = $2,
                details = COALESCE(details, '{}'::jsonb) || $3::jsonb
            WHERE id = $1
        `;

        try {
            await PostgresWriteConnection.executeQuery(sql, [
                jobId,
                rowsAffected ?? null,
                JSON.stringify(details || {}),
            ]);
            logger.info(`✅ Data load job completed successfully: id=${jobId}, rows=${rowsAffected}`);
        } catch (error: any) {
            logger.error(`❌ Failed to record job success for id ${jobId}:`, error.message);
            throw error;
        }
    }

    async recordJobFailure(
        jobId: number,
        errorMessage: string,
        rowsAffected?: number,
        details?: Record<string, any>
    ): Promise<void> {
        const sql = `
            UPDATE data_load_status
            SET status = 'failed',
                completed_at = CURRENT_TIMESTAMP,
                error_message = $2,
                rows_affected = $3,
                details = COALESCE(details, '{}'::jsonb) || $4::jsonb
            WHERE id = $1
        `;

        try {
            await PostgresWriteConnection.executeQuery(sql, [
                jobId,
                errorMessage,
                rowsAffected ?? null,
                JSON.stringify(details || {}),
            ]);
            logger.info(`❌ Data load job failed: id=${jobId}, error=${errorMessage.substring(0, 100)}`);
        } catch (error: any) {
            logger.error(`❌ Failed to record job failure for id ${jobId}:`, error.message);
            throw error;
        }
    }

    async getLatestStatus(jobName: string): Promise<DataLoadStatus | null> {
        const sql = `
            SELECT id, job_name, status, 
                   started_at::text, completed_at::text,
                   error_message, rows_affected, details
            FROM data_load_status
            WHERE job_name = $1
            ORDER BY id DESC
            LIMIT 1
        `;

        try {
            const result = await PostgresConnection.executeQuery(sql, [jobName]);
            return result.rows[0] || null;
        } catch (error: any) {
            logger.error(`❌ Failed to get latest status for ${jobName}:`, error.message);
            return null;
        }
    }

    async getAllLatestStatuses(): Promise<DataLoadStatus[]> {
        const sql = `
            SELECT DISTINCT ON (job_name)
                id, job_name, status,
                started_at::text, completed_at::text,
                error_message, rows_affected, details
            FROM data_load_status
            ORDER BY job_name, id DESC
        `;

        try {
            const result = await PostgresConnection.executeQuery(sql);
            return result.rows;
        } catch (error: any) {
            logger.error('❌ Failed to get all latest statuses:', error.message);
            return [];
        }
    }

    async getJobHistory(jobName: string, limit: number = 10): Promise<DataLoadStatus[]> {
        const sql = `
            SELECT id, job_name, status,
                   started_at::text, completed_at::text,
                   error_message, rows_affected, details
            FROM data_load_status
            WHERE job_name = $1
            ORDER BY id DESC
            LIMIT $2
        `;

        try {
            const result = await PostgresConnection.executeQuery(sql, [jobName, limit]);
            return result.rows;
        } catch (error: any) {
            logger.error(`❌ Failed to get job history for ${jobName}:`, error.message);
            return [];
        }
    }

    async hasRecentFailure(jobName: string, hoursAgo: number = 24): Promise<boolean> {
        const sql = `
            SELECT EXISTS (
                SELECT 1 FROM data_load_status
                WHERE job_name = $1
                  AND status = 'failed'
                  AND started_at > CURRENT_TIMESTAMP - INTERVAL '${hoursAgo} hours'
            ) AS has_failure
        `;

        try {
            const result = await PostgresConnection.executeQuery(sql, [jobName]);
            return result.rows[0]?.has_failure ?? false;
        } catch (error: any) {
            logger.error(`❌ Failed to check recent failure for ${jobName}:`, error.message);
            return false;
        }
    }

    async cleanupOldRecords(keepPerJob: number = 100): Promise<number> {
        const sql = `
            DELETE FROM data_load_status
            WHERE id NOT IN (
                SELECT id FROM (
                    SELECT id, ROW_NUMBER() OVER (PARTITION BY job_name ORDER BY id DESC) as rn
                    FROM data_load_status
                ) ranked
                WHERE rn <= $1
            )
        `;

        try {
            const result = await PostgresConnection.executeQuery(sql, [keepPerJob]);
            const deleted = result.rowCount ?? 0;
            if (deleted > 0) {
                logger.info(`🧹 Cleaned up ${deleted} old data load status records`);
            }
            return deleted;
        } catch (error: any) {
            logger.error('❌ Failed to cleanup old records:', error.message);
            return 0;
        }
    }
}

export const dataLoadStatusRepository = new DataLoadStatusRepository();

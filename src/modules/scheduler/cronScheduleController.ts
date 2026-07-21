/**
 * Cron Schedule Controller
 * HTTP request handlers for cron schedule endpoints.
 */

import type { Request, Response } from 'express';
import { cronScheduleService, CronScheduleService } from './cronScheduleService.js';
import { logger } from '../../shared/utils/logger.js';

export class CronScheduleController {
    constructor(private readonly service: CronScheduleService = cronScheduleService) {}

    /**
     * GET /api/scheduler/jobs
     * List all cron job schedules.
     */
    async listJobs(req: Request, res: Response): Promise<void> {
        try {
            const schedules = await this.service.getAllSchedules();
            res.json({
                success: true,
                data: schedules,
            });
        } catch (error: any) {
            logger.error('❌ Failed to list cron jobs:', error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch cron job schedules',
            });
        }
    }

    /**
     * GET /api/scheduler/jobs/:jobName
     * Get a specific job schedule.
     */
    async getJob(req: Request, res: Response): Promise<void> {
        try {
            const { jobName } = req.params;
            
            if (!jobName) {
                res.status(400).json({
                    success: false,
                    error: 'Job name is required',
                });
                return;
            }
            
            const schedule = await this.service.getSchedule(jobName);

            if (!schedule) {
                res.status(404).json({
                    success: false,
                    error: `Job '${jobName}' not found`,
                });
                return;
            }

            res.json({
                success: true,
                data: schedule,
            });
        } catch (error: any) {
            logger.error(`❌ Failed to get job ${req.params.jobName}:`, error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch job schedule',
            });
        }
    }

    /**
     * PATCH /api/scheduler/jobs/:jobName
     * Update a job schedule (e.g., enable/disable, change cron expression).
     */
    async updateJob(req: Request, res: Response): Promise<void> {
        try {
            const { jobName } = req.params;
            const updates = req.body;

            if (!jobName) {
                res.status(400).json({
                    success: false,
                    error: 'Job name is required',
                });
                return;
            }

            // Validate allowed update fields
            const allowedFields = ['cron_expression', 'timezone', 'is_enabled', 'description'];
            const invalidFields = Object.keys(updates).filter(k => !allowedFields.includes(k));
            
            if (invalidFields.length > 0) {
                res.status(400).json({
                    success: false,
                    error: `Invalid fields: ${invalidFields.join(', ')}`,
                });
                return;
            }

            const updated = await this.service.updateSchedule(jobName, updates);

            if (!updated) {
                res.status(404).json({
                    success: false,
                    error: `Job '${jobName}' not found`,
                });
                return;
            }

            res.json({
                success: true,
                message: `Job '${jobName}' updated successfully`,
            });
        } catch (error: any) {
            logger.error(`❌ Failed to update job ${req.params.jobName}:`, error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to update job schedule',
            });
        }
    }

    /**
     * GET /api/scheduler/snapshot-schedule
     * Get the ATR auto-snapshot schedule info.
     */
    async getSnapshotSchedule(req: Request, res: Response): Promise<void> {
        try {
            const info = await this.service.getSnapshotScheduleInfo();

            if (!info) {
                res.status(404).json({
                    success: false,
                    error: 'Snapshot schedule not configured',
                });
                return;
            }

            res.json({
                success: true,
                data: info,
            });
        } catch (error: any) {
            logger.error('❌ Failed to get snapshot schedule:', error.message);
            res.status(500).json({
                success: false,
                error: 'Failed to fetch snapshot schedule',
            });
        }
    }
}

// Singleton instance
export const cronScheduleController = new CronScheduleController();

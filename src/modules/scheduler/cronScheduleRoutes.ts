/**
 * Cron Schedule Routes
 * API endpoints for cron job schedule management.
 * All routes require authentication + admin:manage_schedules permission.
 */

import { cronScheduleController } from './cronScheduleController.js';
import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';

export const cronScheduleRouter = createFeatureRouter('admin', 'manage_schedules');

/**
 * GET /api/scheduler/jobs
 * List all cron job schedules.
 */
cronScheduleRouter.get('/jobs', cronScheduleController.listJobs.bind(cronScheduleController));

/**
 * GET /api/scheduler/jobs/:jobName
 * Get a specific job schedule by name.
 */
cronScheduleRouter.get('/jobs/:jobName', cronScheduleController.getJob.bind(cronScheduleController));

/**
 * PATCH /api/scheduler/jobs/:jobName
 * Update a job schedule (cron expression, timezone, enabled status).
 */
cronScheduleRouter.patch('/jobs/:jobName', cronScheduleController.updateJob.bind(cronScheduleController));

/**
 * GET /api/scheduler/snapshot-schedule
 * Get the ATR auto-snapshot schedule info.
 */
cronScheduleRouter.get('/snapshot-schedule', cronScheduleController.getSnapshotSchedule.bind(cronScheduleController));

// export default cronScheduleRouter;

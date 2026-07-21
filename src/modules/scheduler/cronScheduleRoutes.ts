/**
 * Cron Schedule Routes
 * API endpoints for cron job schedule management.
 * All routes require authentication + admin:manage_schedules permission.
 */

import { cronScheduleController } from './cronScheduleController.js';
import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';

const router = createFeatureRouter('admin', 'manage_schedules');

/**
 * GET /api/scheduler/jobs
 * List all cron job schedules.
 */
router.get('/jobs', cronScheduleController.listJobs.bind(cronScheduleController));

/**
 * GET /api/scheduler/jobs/:jobName
 * Get a specific job schedule by name.
 */
router.get('/jobs/:jobName', cronScheduleController.getJob.bind(cronScheduleController));

/**
 * PATCH /api/scheduler/jobs/:jobName
 * Update a job schedule (cron expression, timezone, enabled status).
 */
router.patch('/jobs/:jobName', cronScheduleController.updateJob.bind(cronScheduleController));

/**
 * GET /api/scheduler/snapshot-schedule
 * Get the ATR auto-snapshot schedule info.
 */
router.get('/snapshot-schedule', cronScheduleController.getSnapshotSchedule.bind(cronScheduleController));

export default router;

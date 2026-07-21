/**
 * Data Load Status Routes
 * 
 * API endpoints for querying data load job statuses.
 */

import { Router } from 'express';
import { dataLoadStatusController } from './dataLoadStatusController.js';

const router = Router();

// GET /api/data-load-status - Get latest status for all jobs
router.get('/', dataLoadStatusController.getAllStatuses.bind(dataLoadStatusController));

// GET /api/data-load-status/:jobName - Get latest status for a specific job
router.get('/:jobName', dataLoadStatusController.getJobStatus.bind(dataLoadStatusController));

// GET /api/data-load-status/:jobName/history - Get recent history for a job
router.get('/:jobName/history', dataLoadStatusController.getJobHistory.bind(dataLoadStatusController));

// GET /api/data-load-status/:jobName/has-failure - Check for recent failure
router.get('/:jobName/has-failure', dataLoadStatusController.hasRecentFailure.bind(dataLoadStatusController));

export default router;

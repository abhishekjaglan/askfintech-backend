/**
 * Data Load Status Routes
 * 
 * API endpoints for querying data load job statuses.
 */

import { Router } from 'express';
import { dataLoadStatusController } from './dataLoadStatusController.js';

export const dataLoadStatusRouter = Router();

// GET /api/data-load-status - Get latest status for all jobs
dataLoadStatusRouter.get('/', dataLoadStatusController.getAllStatuses.bind(dataLoadStatusController));

// GET /api/data-load-status/:jobName - Get latest status for a specific job
dataLoadStatusRouter.get('/:jobName', dataLoadStatusController.getJobStatus.bind(dataLoadStatusController));

// GET /api/data-load-status/:jobName/history - Get recent history for a job
dataLoadStatusRouter.get('/:jobName/history', dataLoadStatusController.getJobHistory.bind(dataLoadStatusController));

// GET /api/data-load-status/:jobName/has-failure - Check for recent failure
dataLoadStatusRouter.get('/:jobName/has-failure', dataLoadStatusController.hasRecentFailure.bind(dataLoadStatusController));


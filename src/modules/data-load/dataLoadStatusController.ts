/**
 * Data Load Status Controller
 * 
 * HTTP endpoints for querying data load job statuses.
 * Used by dashboards to display load status banners.
 */

import type { Request, Response } from 'express';
import { dataLoadStatusService } from './dataLoadStatusService.js';
import { JobName } from './dataLoadStatusTypes.js';
import { logger } from '../../shared/utils/logger.js';

/**
 * Controller class for data load status endpoints
 */
export class DataLoadStatusController {
    private readonly dataLoadStatus = dataLoadStatusService;

    /**
     * Get the latest status for all data load jobs
     * GET /api/data-load-status
     */
    public async getAllStatuses(req: Request, res: Response): Promise<void> {
        try {
            const statuses = await this.dataLoadStatus.getAllLatestStatuses();
            res.json({ statuses });
        } catch (error: any) {
            logger.error('Error fetching all data load statuses:', error);
            res.status(500).json({ error: 'Failed to fetch data load statuses' });
        }
    }

    /**
     * Get the latest status for a specific job
     * GET /api/data-load-status/:jobName
     */
    public async getJobStatus(req: Request, res: Response): Promise<void> {
        try {
            const { jobName } = req.params;
            
            if (!jobName) {
                res.status(400).json({ error: 'Job name is required' });
                return;
            }

            const status = await this.dataLoadStatus.getLatestStatus(jobName.toUpperCase());
            
            if (!status) {
                res.json({ status: null, message: 'No status records found for this job' });
                return;
            }

            res.json({ status });
        } catch (error: any) {
            logger.error('Error fetching job status:', error);
            res.status(500).json({ error: 'Failed to fetch job status' });
        }
    }

    /**
     * Get recent load history for a job
     * GET /api/data-load-status/:jobName/history
     */
    public async getJobHistory(req: Request, res: Response): Promise<void> {
        try {
            const { jobName } = req.params;
            const limit = parseInt(req.query.limit as string) || 10;
            
            if (!jobName) {
                res.status(400).json({ error: 'Job name is required' });
                return;
            }

            const history = await this.dataLoadStatus.getJobHistory(
                jobName.toUpperCase(),
                Math.min(limit, 50) // Cap at 50
            );

            res.json({ history });
        } catch (error: any) {
            logger.error('Error fetching job history:', error);
            res.status(500).json({ error: 'Failed to fetch job history' });
        }
    }

    /**
     * Check if there's a recent failure for a job
     * GET /api/data-load-status/:jobName/has-failure
     */
    public async hasRecentFailure(req: Request, res: Response): Promise<void> {
        try {
            const { jobName } = req.params;
            const hours = parseInt(req.query.hours as string) || 24;
            
            if (!jobName) {
                res.status(400).json({ error: 'Job name is required' });
                return;
            }

            const hasFailure = await this.dataLoadStatus.hasRecentFailure(
                jobName.toUpperCase(),
                Math.min(hours, 168) // Cap at 7 days
            );

            res.json({ hasFailure });
        } catch (error: any) {
            logger.error('Error checking recent failure:', error);
            res.status(500).json({ error: 'Failed to check recent failure' });
        }
    }
}

// Singleton instance
export const dataLoadStatusController = new DataLoadStatusController();

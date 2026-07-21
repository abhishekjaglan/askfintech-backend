/**
 * RevPro-GL Analytics Controller
 * Handles HTTP requests for the RevPro-GL reconciliation analytics dashboard endpoints.
 */

import type { Request, Response } from 'express';
import { revProAnalyticsService } from './revProAnalyticsService.js';
import type { RevProFilters, RevProGroupBy } from './revProTypes.js';
import { logger } from '../../shared/utils/logger.js';

export class RevProAnalyticsController {
    private readonly revProAnalytics = revProAnalyticsService;

    private parseFilters(query: Record<string, any>): RevProFilters {
        const filters: RevProFilters = {};

        const setIfString = (key: keyof Omit<RevProFilters, 'groupBy'>, value: any) => {
            if (typeof value === 'string' && value.length > 0) {
                filters[key] = value;
            }
        };

        setIfString('period', query.period);
        setIfString('region', query.region);
        setIfString('status', query.status);
        setIfString('ledger', query.ledger);
        setIfString('company', query.company);
        setIfString('outOfBalanceOnly', query.outOfBalanceOnly);

        const groupBy = query.groupBy;
        if (groupBy === 'detail' || groupBy === 'rc_id') {
            filters.groupBy = groupBy as RevProGroupBy;
        }

        return filters;
    }

    public async getFilterOptions(req: Request, res: Response): Promise<void> {
        try {
            const data = await this.revProAnalytics.getFilterOptions();
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getFilterOptions error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getKPIs(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.revProAnalytics.getKPIs(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getKPIs error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getStatusDistribution(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.revProAnalytics.getStatusDistribution(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getStatusDistribution error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getStatusByRegion(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.revProAnalytics.getStatusByRegion(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getStatusByRegion error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getStatusTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.revProAnalytics.getStatusTrends(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getStatusTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getAmountByRegion(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.revProAnalytics.getAmountByRegion(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getAmountByRegion error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getAmountByStatus(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.revProAnalytics.getAmountByStatus(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getAmountByStatus error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getBalanceVarianceByRegion(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.revProAnalytics.getBalanceVarianceByRegion(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getBalanceVarianceByRegion error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getDrilldownData(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const offset = Math.max(parseInt(req.query.offset as string, 10) || 0, 0);
            const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 100, 1), 50000);
            const data = await this.revProAnalytics.getDrilldownData(filters, offset, limit);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[RevPro Analytics] getDrilldownData error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }
}

export const revProAnalyticsController = new RevProAnalyticsController();

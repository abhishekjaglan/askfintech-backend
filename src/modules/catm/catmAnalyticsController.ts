/**
 * CATM Analytics Controller
 * Handles HTTP requests for the CATM Oracle ERP analytics dashboard endpoints.
 */

import type { Request, Response } from 'express';
import { catmAnalyticsService } from './catmAnalyticsService.js';
import type { CATMFilters, Granularity } from './catmTypes.js';
import { logger } from '../../shared/utils/logger.js';

/**
 * CATM Analytics Controller class
 * Handles all CATM analytics dashboard HTTP endpoints.
 */
export class CATMAnalyticsController {
    private readonly catmAnalytics = catmAnalyticsService;

    // -------------------------------------------------------------------
    // Endpoint handlers
    // -------------------------------------------------------------------

    public async getFilterOptions(req: Request, res: Response): Promise<void> {
        try {
            const data = await this.catmAnalytics.getFilterOptions();
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getFilterOptions error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getKPIs(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const [summary, byPeriod] = await Promise.all([
                this.catmAnalytics.getKPIs(filters, granularity),
                this.catmAnalytics.getKPIsByPeriod(filters, granularity),
            ]);
            res.json({ success: true, data: { summary, byPeriod } });
        } catch (error: any) {
            logger.error(`[CATM] getKPIs error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getSourceBreakdown(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.catmAnalytics.getSourceBreakdown(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getSourceBreakdown error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getSegmentBreakdown(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const segmentNumberStr = req.query.segmentNumber as string;
            const segmentNumber = segmentNumberStr === '3' ? 3 : 1;
            const data = await this.catmAnalytics.getSegmentBreakdown(filters, segmentNumber as 1 | 3, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getSegmentBreakdown error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getUserActivity(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const parsedLimit = parseInt(req.query.limit as string);
            const limit = isNaN(parsedLimit) ? 20 : Math.min(parsedLimit, 500);
            const data = await this.catmAnalytics.getUserActivity(filters, limit, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getUserActivity error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getAccountTypes(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.catmAnalytics.getAccountTypes(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getAccountTypes error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getLedgerBreakdown(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.catmAnalytics.getLedgerBreakdown(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getLedgerBreakdown error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getLastRefresh(req: Request, res: Response): Promise<void> {
        try {
            const lastRefresh = await this.catmAnalytics.getLastRefresh();
            res.json({ success: true, data: { lastRefresh } });
        } catch (error: any) {
            logger.error(`[CATM] getLastRefresh error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getUserTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const parsedLimit = parseInt(req.query.limit as string);
            const limit = isNaN(parsedLimit) ? 10 : Math.min(parsedLimit, 20);
            const data = await this.catmAnalytics.getUserTrends(filters, limit, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getUserTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getHRDepartmentBreakdown(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.catmAnalytics.getHRDepartmentBreakdown(filters, 30, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getHRDepartmentBreakdown error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getEntryTypeTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.catmAnalytics.getEntryTypeTrends(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getEntryTypeTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getLedgerTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.catmAnalytics.getLedgerTrends(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[CATM] getLedgerTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * Parse common CATM filters from query params.
     * Multi-select values are passed as pipe-separated strings.
     */
    private parseFilters(query: Record<string, any>): CATMFilters {
        const filters: CATMFilters = {};
        if (query.dateFrom) filters.dateFrom = query.dateFrom as string;
        if (query.dateTo) filters.dateTo = query.dateTo as string;
        if (query.ledgerName) filters.ledgerName = query.ledgerName as string;
        if (query.ledgerCurrency) filters.ledgerCurrency = query.ledgerCurrency as string;
        if (query.jeSource) filters.jeSource = query.jeSource as string;
        if (query.jeCategory) filters.jeCategory = query.jeCategory as string;
        if (query.segment1) filters.segment1 = query.segment1 as string;
        if (query.segment3) filters.segment3 = query.segment3 as string;
        if (query.actType) filters.actType = query.actType as string;
        if (query.createdBy) filters.createdBy = query.createdBy as string;
        if (query.period) filters.period = query.period as string;
        if (query.periodName) filters.periodName = query.periodName as string;
        if (query.periodYear) filters.periodYear = query.periodYear as string;
        if (query.includeReversals) filters.includeReversals = query.includeReversals as string;
        return filters;
    }

    /**
     * Parse granularity param — "line", "batch", or "header" (default)
     */
    private parseGranularity(val: any): Granularity {
        if (val === 'line') return 'line';
        if (val === 'batch') return 'batch';
        return 'header';
    }    
}

// Singleton instance
export const catmAnalyticsController = new CATMAnalyticsController();

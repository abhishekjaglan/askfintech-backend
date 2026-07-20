/**
 * MJE Analytics Controller
 * Handles HTTP requests for the MJE analytics dashboard endpoints.
 */

import type { Request, Response } from 'express';
import { mjeAnalyticsService } from './mjeAnalyticsService.js';
import type { MJEFilters, Granularity, ThresholdColumn } from './mjeTypes.js';
import { logger } from '../../shared/utils/logger.js';

/**
 * Parse threshold column param for dollar bucket calculations.
 * Valid values: 'net', 'debit', 'credit', 'smart' (default: 'net')
 */
function parseThresholdColumn(val: any): ThresholdColumn {
    if (val === 'debit' || val === 'credit' || val === 'smart') return val;
    return 'net';
}

/** Largest page size selectable via the normal pagination page-size dropdown. */
const MAX_DRILLDOWN_PAGE_SIZE = 10000;

/**
 * Hard ceiling for the "Load All" drilldown option. Protects the DB/Node
 * process from unbounded fetches on very large (e.g. unfiltered) result sets.
 * If a filtered result set exceeds this, the response's `hasMore` will still
 * be true so the frontend can warn the user that the data was truncated.
 */
const MAX_DRILLDOWN_LOAD_ALL = 50000;

/**
 * MJE Analytics Controller Class
 * Handles HTTP requests for the MJE analytics dashboard endpoints.
 */
export class MJEAnalyticsController {
    private readonly mjeAnalytics = mjeAnalyticsService;

    /**
     * Parse common MJE filters from query params.
     * Multi-select values are passed as comma-separated strings.
     */
    private parseFilters(query: Record<string, any>): MJEFilters {
        const filters: MJEFilters = {};
        if (query.dateFrom) filters.dateFrom = query.dateFrom as string;
        if (query.dateTo) filters.dateTo = query.dateTo as string;
        if (query.region) filters.region = query.region as string;
        if (query.entryType) filters.entryType = query.entryType as string;
        if (query.userId) filters.userId = query.userId as string;
        if (query.currency) filters.currency = query.currency as string;
        if (query.account) filters.account = query.account as string;
        if (query.hfmProduct) filters.hfmProduct = query.hfmProduct as string;
        if (query.period) filters.period = query.period as string;
        if (query.year) filters.year = query.year as string;
        if (query.ledgerName) filters.ledgerName = query.ledgerName as string;
        if (query.ledgerType) filters.ledgerType = query.ledgerType as string;
        if (query.department) filters.department = query.department as string;
        if (query.hrDepartment) filters.hrDepartment = query.hrDepartment as string;
        if (query.companyName) filters.companyName = query.companyName as string;
        if (query.dollarBucket) filters.dollarBucket = query.dollarBucket as string;
        if (query.dollarBucketColumn) filters.dollarBucketColumn = parseThresholdColumn(query.dollarBucketColumn);
        if (query.includeReversals) filters.includeReversals = query.includeReversals as string;
        if (query.ledgerBasedRegion) filters.ledgerBasedRegion = query.ledgerBasedRegion as string;
        if (query.regionSource === 'ledger' || query.regionSource === 'company') filters.regionSource = query.regionSource;
        return filters;
    }

    /**
     * Validate groupBy param
     */
    private parseGroupBy(val: any): 'day' | 'week' | 'month' {
        if (val === 'day' || val === 'week' || val === 'month') return val;
        return 'week';
    }

    /**
     * Parse granularity param — "line" or "header" (default)
     */
    private parseGranularity(val: any): Granularity {
        if (val === 'line') return 'line';
        if (val === 'batch') return 'batch';
        return 'header';
    }

    /**
     * Parse a dimension level param (e.g., accountLevel, departmentLevel).
     * Returns the parsed integer if it's in the allowed set, otherwise the default.
     */
    private parseDimensionLevel(val: any, allowed: number[], defaultVal: number): number {
        const parsed = parseInt(val as string, 10);
        return allowed.includes(parsed) ? parsed : defaultVal;
    }

    // -------------------------------------------------------------------
    // Endpoint handlers
    // -------------------------------------------------------------------

    public async getKPIs(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const [kpis, byPeriod] = await Promise.all([
                this.mjeAnalytics.getKPIs(filters, granularity),
                this.mjeAnalytics.getKPIsByPeriod(filters, granularity),
            ]);
            res.json({ success: true, data: { summary: kpis, byPeriod } });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getKPIs error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getTopAccounts(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
            const metric = (req.query.metric === 'volume' ? 'volume' : 'count') as 'count' | 'volume';
            const granularity = this.parseGranularity(req.query.granularity);
            const accountLevel = this.parseDimensionLevel(req.query.accountLevel, [3, 4, 5], 4) as 3 | 4 | 5;
            const data = await this.mjeAnalytics.getTopAccounts(filters, limit, metric, granularity, accountLevel);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getTopAccounts error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getAccountTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const groupBy = this.parseGroupBy(req.query.groupBy);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getAccountTrends(filters, groupBy, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getAccountTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getRegionBreakdown(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const comparisonPeriods = parseInt(req.query.comparisonPeriods as string) || 3;
            const [breakdown, byEntryType, byPeriod] = await Promise.all([
                this.mjeAnalytics.getRegionBreakdown(filters, granularity),
                this.mjeAnalytics.getRegionByEntryType(filters, granularity),
                this.mjeAnalytics.getRegionByPeriodComparison(filters, granularity, comparisonPeriods),
            ]);
            res.json({ success: true, data: { breakdown, byEntryType, byPeriod } });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getRegionBreakdown error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getMJEReclassBucketClassification(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const data = await this.mjeAnalytics.getMJEReclassBucketClassification(filters);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getMJEReclassBucketClassification error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getUserActivity(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            // limit=0 means "no limit"; use nullish coalescing to preserve 0
            const parsedLimit = parseInt(req.query.limit as string);
            const limit = isNaN(parsedLimit) ? 20 : Math.min(parsedLimit, 500);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getUserActivity(filters, limit, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getUserActivity error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getUserTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const groupBy = this.parseGroupBy(req.query.groupBy);
            const limit = Math.min(parseInt(req.query.limit as string) || 10, 30);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getUserTrends(filters, groupBy, limit, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getUserTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getHRDepartmentBreakdown(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const limit = Math.min(parseInt(req.query.limit as string) || 30, 500);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getHRDepartmentBreakdown(filters, limit, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getHRDepartmentBreakdown error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getDrilldownData(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const drilldownField = req.query.drilldownField as string | undefined;
            const drilldownValue = req.query.drilldownValue as string | undefined;
            const cursorStr = req.query.cursor as string | undefined;
            const cursor = cursorStr ? parseInt(cursorStr, 10) : null;
            // "Load All" requests get a much higher ceiling than normal paged requests.
            const loadAll = req.query.loadAll === 'true';
            const requestedLimit = parseInt(req.query.limit as string) || 1000;
            const limit = Math.min(requestedLimit, loadAll ? MAX_DRILLDOWN_LOAD_ALL : MAX_DRILLDOWN_PAGE_SIZE);
            const granularity = this.parseGranularity(req.query.granularity);
            
            const result = await this.mjeAnalytics.getDrilldownData(
                filters,
                drilldownField,
                drilldownValue,
                cursor,
                limit,
                granularity
            );
            res.json({ success: true, ...result });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getDrilldownData error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getEntryTypeTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const groupBy = this.parseGroupBy(req.query.groupBy);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getEntryTypeTrends(filters, groupBy, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getEntryTypeTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getRegionDayTrends(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const groupBy = this.parseGroupBy(req.query.groupBy) || 'day';
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getRegionDayTrends(filters, groupBy, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getRegionDayTrends error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getHFMProducts(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getHFMProductBreakdown(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getHFMProducts error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getCurrencyDistribution(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getCurrencyDistribution(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getCurrencyDistribution error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getMatrix(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const dimensionsParam = (req.query.dimensions as string) || 'region,entryType';
            const dimensions = dimensionsParam.split(',').map(d => d.trim()).filter(Boolean);
            const limit = Math.min(parseInt(req.query.limit as string) || 200, 500);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getCrossAttributeMatrix(filters, dimensions, limit, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getMatrix error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getFilterOptions(_req: Request, res: Response): Promise<void> {
        try {
            const data = await this.mjeAnalytics.getFilterOptions();
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getFilterOptions error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getDepartmentBreakdown(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const limit = Math.min(parseInt(req.query.limit as string) || 30, 100);
            const granularity = this.parseGranularity(req.query.granularity);
            const departmentLevel = this.parseDimensionLevel(req.query.departmentLevel, [3, 4, 5], 5) as 3 | 4 | 5;
            const data = await this.mjeAnalytics.getDepartmentBreakdown(filters, limit, granularity, departmentLevel);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getDepartmentBreakdown error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getUserCompanyTrend(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const groupBy = this.parseGroupBy(req.query.groupBy);
            const limit = Math.min(parseInt(req.query.limit as string) || 10, 30);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getUserCompanyTrend(filters, groupBy, limit, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getUserCompanyTrend error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getDollarThresholdByRegion(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const thresholdColumn = parseThresholdColumn(req.query.thresholdColumn);
            const data = await this.mjeAnalytics.getDollarThresholdByRegion(filters, granularity, thresholdColumn);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getDollarThresholdByRegion error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getLastRefresh(_req: Request, res: Response): Promise<void> {
        try {
            const data = await this.mjeAnalytics.getLastRefresh();
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getLastRefresh error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getThresholdByCompany(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getThresholdByCompany(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getThresholdByCompany error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getThresholdCompanyBuckets(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const thresholdColumn = parseThresholdColumn(req.query.thresholdColumn);
            const company = req.query.company as string;

            if (!company) {
                res.status(400).json({ success: false, message: 'company parameter is required' });
                return;
            }

            const data = await this.mjeAnalytics.getThresholdCompanyBuckets(
                filters,
                company,
                granularity,
                thresholdColumn
            );
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getThresholdCompanyBuckets error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getThresholdByRegion(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const data = await this.mjeAnalytics.getThresholdByRegion(filters, granularity);
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getThresholdByRegion error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    public async getThresholdRegionBuckets(req: Request, res: Response): Promise<void> {
        try {
            const filters = this.parseFilters(req.query);
            const granularity = this.parseGranularity(req.query.granularity);
            const thresholdColumn = parseThresholdColumn(req.query.thresholdColumn);
            const region = req.query.region as string;

            if (!region) {
                res.status(400).json({ success: false, message: 'region parameter is required' });
                return;
            }

            const data = await this.mjeAnalytics.getThresholdRegionBuckets(
                filters,
                region,
                granularity,
                thresholdColumn
            );
            res.json({ success: true, data });
        } catch (error: any) {
            logger.error(`[MJE Analytics] getThresholdRegionBuckets error: ${error.message}`);
            res.status(500).json({ success: false, message: error.message });
        }
    }
}

// Singleton export
export const mjeAnalyticsController = new MJEAnalyticsController();

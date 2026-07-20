/**
 * MJE Analytics Service
 * Thin facade over MJERepository for MJE analytics dashboard.
 *
 * All SQL logic lives in MJERepository. This service delegates to the repository
 * and provides the public API for controllers/routes.
 *
 * MATVIEW FAST PATH:
 * When filters match the dashboard default posture (exclude reversals, ledger region,
 * period-only filter), queries are served from pre-computed materialized views via
 * MJEMatviewRepository — turning 240s queries into <100ms reads. Ad-hoc filter
 * combos and drill-downs still hit the raw table via MJERepository.
 */

import { mjeRepository, MJERepository } from './mjeRepository.js';
import { mjeMatviewRepository, MJEMatviewRepository } from './mjeMatviewRepository.js';
import { logger } from '../../shared/utils/logger.js';
import type {
    Granularity,
    ThresholdColumn,
    RegionSource,
    MJEFilters,
    DrilldownRow,
    DrilldownResult,
    MJEReclassBucketClassificationResult,
    ThresholdCompanySummaryRow,
    ApproverDistributionEntry,
    ThresholdCompanyBucketRow,
    ThresholdRegionSummaryRow,
} from './mjeTypes.js';

/**
 * MJEAnalyticsService - Delegates to matview repo (fast path) or raw repo (fallback).
 * Singleton exported as `mjeAnalyticsService`.
 */
export class MJEAnalyticsService {
    constructor(
        private readonly repo: MJERepository = mjeRepository,
        private readonly matview: MJEMatviewRepository = mjeMatviewRepository,
    ) {}

    /**
     * Try the matview fast path; if it fails (e.g. not populated), disable
     * the fast path and fall back to the raw table transparently.
     */
    private async tryMatview<T>(matviewFn: () => Promise<T>, fallbackFn: () => Promise<T>): Promise<T> {
        try {
            return await matviewFn();
        } catch (err: any) {
            if (err?.message?.includes('has not been populated')) {
                logger.warn('[MJE] Matview not populated — disabling fast path, falling back to raw table');
                this.matview.markUnpopulated();
            } else {
                logger.warn(`[MJE] Matview query failed, falling back: ${err.message}`);
            }
            return fallbackFn();
        }
    }

    public async invalidateCache(): Promise<void> {
        await this.repo.invalidateCache();
        logger.info('[MJE] Query result cache cleared');
    }

    public async invalidateFilterOptionsCache(): Promise<void> {
        await this.repo.invalidateCache();
        logger.info('[MJE] Filter options cache cleared');
    }

    public async getKPIs(filters: MJEFilters, granularity: Granularity = 'header') {
        if (this.matview.canServe(filters)) {
            return this.tryMatview(
                () => this.matview.getKPIs(filters, granularity),
                () => this.repo.getKPIs(filters, granularity),
            );
        }
        return this.repo.getKPIs(filters, granularity);
    }

    public async getKPIsByPeriod(filters: MJEFilters, granularity: Granularity = 'header') {
        if (this.matview.canServe(filters)) {
            return this.tryMatview(
                () => this.matview.getKPIsByPeriod(filters, granularity),
                () => this.repo.getKPIsByPeriod(filters, granularity),
            );
        }
        return this.repo.getKPIsByPeriod(filters, granularity);
    }

    public async getTopAccounts(
        filters: MJEFilters,
        limit = 20,
        metric: 'count' | 'volume' = 'count',
        granularity: Granularity = 'header',
        accountLevel: 3 | 4 | 5 = 4
    ) {
        if (this.matview.canServe(filters) && accountLevel === 4) {
            return this.tryMatview(
                () => this.matview.getTopAccounts(filters, limit, metric, granularity),
                () => this.repo.getTopAccounts(filters, limit, metric, granularity, accountLevel),
            );
        }
        return this.repo.getTopAccounts(filters, limit, metric, granularity, accountLevel);
    }

    public async getAccountTrends(
        filters: MJEFilters,
        groupBy: 'day' | 'week' | 'month' = 'week',
        granularity: Granularity = 'header'
    ) {
        return this.repo.getAccountTrends(filters, groupBy, granularity);
    }

    public async getRegionBreakdown(filters: MJEFilters, granularity: Granularity = 'header') {
        if (this.matview.canServe(filters)) {
            return this.tryMatview(
                () => this.matview.getRegionBreakdown(filters, granularity),
                () => this.repo.getRegionBreakdown(filters, granularity),
            );
        }
        return this.repo.getRegionBreakdown(filters, granularity);
    }

    public async getMJEReclassBucketClassification(filters: MJEFilters): Promise<MJEReclassBucketClassificationResult> {
        return this.repo.getMJEReclassBucketClassification(filters);
    }

    public async getRegionByEntryType(filters: MJEFilters, granularity: Granularity = 'header') {
        if (this.matview.canServe(filters)) {
            return this.tryMatview(
                () => this.matview.getRegionByEntryType(filters, granularity),
                () => this.repo.getRegionByEntryType(filters, granularity),
            );
        }
        return this.repo.getRegionByEntryType(filters, granularity);
    }

    public async getRegionByPeriodComparison(
        filters: MJEFilters,
        granularity: Granularity = 'header',
        comparisonPeriods: number = 3
    ) {
        return this.repo.getRegionByPeriodComparison(filters, granularity, comparisonPeriods);
    }

    public async getUserActivity(filters: MJEFilters, limit = 0, granularity: Granularity = 'header') {
        if (this.matview.canServe(filters)) {
            return this.tryMatview(
                () => this.matview.getUserActivity(filters, limit, granularity),
                () => this.repo.getUserActivity(filters, limit, granularity),
            );
        }
        return this.repo.getUserActivity(filters, limit, granularity);
    }

    public async getUserTrends(
        filters: MJEFilters,
        groupBy: 'day' | 'week' | 'month' = 'week',
        limit = 10,
        granularity: Granularity = 'header'
    ) {
        return this.repo.getUserTrends(filters, groupBy, limit, granularity);
    }

    public async getHRDepartmentBreakdown(filters: MJEFilters, limit = 30, granularity: Granularity = 'header') {
        return this.repo.getHRDepartmentBreakdown(filters, limit, granularity);
    }

    public async getDrilldownData(
        filters: MJEFilters,
        drilldownField?: string,
        drilldownValue?: string,
        cursor?: number | null,
        limit = 1000,
        granularity: Granularity = 'header'
    ): Promise<DrilldownResult> {
        return this.repo.getDrilldownData(filters, drilldownField, drilldownValue, cursor, limit, granularity);
    }

    public async getEntryTypeTrends(
        filters: MJEFilters,
        groupBy: 'day' | 'week' | 'month' = 'week',
        granularity: Granularity = 'header'
    ) {
        if (this.matview.canServe(filters) && groupBy === 'week') {
            return this.tryMatview(
                () => this.matview.getEntryTypeTrends(filters, granularity),
                () => this.repo.getEntryTypeTrends(filters, groupBy, granularity),
            );
        }
        return this.repo.getEntryTypeTrends(filters, groupBy, granularity);
    }

    public async getRegionDayTrends(
        filters: MJEFilters,
        groupBy: 'day' | 'week' | 'month' = 'day',
        granularity: Granularity = 'header'
    ) {
        if (this.matview.canServe(filters) && groupBy === 'day') {
            return this.tryMatview(
                () => this.matview.getRegionDayTrends(filters, granularity),
                () => this.repo.getRegionDayTrends(filters, groupBy, granularity),
            );
        }
        return this.repo.getRegionDayTrends(filters, groupBy, granularity);
    }

    public async getHFMProductBreakdown(filters: MJEFilters, granularity: Granularity = 'header') {
        if (this.matview.canServe(filters)) {
            return this.tryMatview(
                () => this.matview.getHFMProductBreakdown(filters, granularity),
                () => this.repo.getHFMProductBreakdown(filters, granularity),
            );
        }
        return this.repo.getHFMProductBreakdown(filters, granularity);
    }

    public async getCurrencyDistribution(filters: MJEFilters, granularity: Granularity = 'header') {
        return this.repo.getCurrencyDistribution(filters, granularity);
    }

    public async getDepartmentBreakdown(
        filters: MJEFilters,
        limit = 30,
        granularity: Granularity = 'header',
        departmentLevel: 3 | 4 | 5 = 4
    ) {
        if (this.matview.canServe(filters) && departmentLevel === 4) {
            return this.tryMatview(
                () => this.matview.getDepartmentBreakdown(filters, limit, granularity),
                () => this.repo.getDepartmentBreakdown(filters, limit, granularity, departmentLevel),
            );
        }
        return this.repo.getDepartmentBreakdown(filters, limit, granularity, departmentLevel);
    }

    public async getUserCompanyTrend(
        filters: MJEFilters,
        groupBy: 'day' | 'week' | 'month' = 'week',
        limit = 10,
        granularity: Granularity = 'header'
    ) {
        if (this.matview.canServe(filters) && groupBy === 'week') {
            return this.tryMatview(
                () => this.matview.getUserCompanyTrend(filters, limit, granularity),
                () => this.repo.getUserCompanyTrend(filters, groupBy, limit, granularity),
            );
        }
        return this.repo.getUserCompanyTrend(filters, groupBy, limit, granularity);
    }

    public async getDollarThresholdByRegion(
        filters: MJEFilters,
        granularity: Granularity = 'header',
        thresholdColumn: ThresholdColumn = 'net'
    ) {
        // Matview only stores net threshold with batch granularity
        if (this.matview.canServe(filters) && thresholdColumn === 'net' && granularity === 'batch') {
            return this.tryMatview(
                () => this.matview.getDollarThresholdByRegion(filters),
                () => this.repo.getDollarThresholdByRegion(filters, granularity, thresholdColumn),
            );
        }
        return this.repo.getDollarThresholdByRegion(filters, granularity, thresholdColumn);
    }

    public async getCrossAttributeMatrix(
        filters: MJEFilters,
        dimensions: string[] = ['region', 'entryType'],
        limit = 200,
        granularity: Granularity = 'header'
    ) {
        // Matview covers the default dimensions [region, entryType, account, period]
        const defaultDims = ['region', 'entryType', 'account', 'period'];
        const isDefaultDims = dimensions.length <= defaultDims.length &&
            dimensions.every(d => defaultDims.includes(d));
        if (this.matview.canServe(filters) && isDefaultDims) {
            return this.tryMatview(
                () => this.matview.getCrossAttributeMatrix(filters, limit, granularity),
                () => this.repo.getCrossAttributeMatrix(filters, dimensions, limit, granularity),
            );
        }
        return this.repo.getCrossAttributeMatrix(filters, dimensions, limit, granularity);
    }

    public async getFilterOptions() {
        // Always try matview first — it's pre-computed and instant
        try {
            return await this.matview.getFilterOptions();
        } catch (err: any) {
            if (err?.message?.includes('has not been populated')) {
                this.matview.markUnpopulated();
            }
            // Fallback to raw table if matview doesn't exist or isn't populated
            return this.repo.getFilterOptions();
        }
    }

    public async getLastRefresh(): Promise<{ lastRefresh: string | null }> {
        return this.repo.getLastRefresh();
    }

    public async getThresholdByCompany(
        filters: MJEFilters,
        granularity: Granularity = 'header'
    ): Promise<ThresholdCompanySummaryRow[]> {
        return this.repo.getThresholdByCompany(filters, granularity);
    }

    public async getThresholdCompanyBuckets(
        filters: MJEFilters,
        company: string,
        granularity: Granularity = 'header',
        thresholdColumn: ThresholdColumn = 'net'
    ): Promise<ThresholdCompanyBucketRow[]> {
        return this.repo.getThresholdCompanyBuckets(filters, company, granularity, thresholdColumn);
    }

    public async getThresholdByRegion(
        filters: MJEFilters,
        granularity: Granularity = 'header'
    ) {
        return this.repo.getThresholdByRegion(filters, granularity);
    }

    public async getThresholdRegionBuckets(
        filters: MJEFilters,
        region: string,
        granularity: Granularity = 'header',
        thresholdColumn: ThresholdColumn = 'net'
    ) {
        return this.repo.getThresholdRegionBuckets(filters, region, granularity, thresholdColumn);
    }
}

// Singleton instance
export const mjeAnalyticsService = new MJEAnalyticsService();

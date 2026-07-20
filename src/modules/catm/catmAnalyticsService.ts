/**
 * CATM Analytics Service
 * Thin facade over CATMRepository for CATM Oracle ERP manual journal entries dashboard.
 *
 * All SQL logic lives in CATMRepository. This service delegates to the repository
 * and provides the public API for controllers/routes.
 */

import { cATMRepository, CATMRepository } from './catmRepository.js';
import { logger } from '../../shared/utils/logger.js';
import type { Granularity, CATMFilters } from './catmTypes.js';

/**
 * CATMAnalyticsService - Thin delegate to CATMRepository.
 * Singleton exported as `catmAnalyticsService`.
 */
export class CATMAnalyticsService {
    constructor(private readonly repo: CATMRepository = cATMRepository) {}

    public async invalidateCache(): Promise<void> {
        await this.repo.invalidateCache();
        logger.info('[CATM] Query result cache cleared');
    }

    public async getFilterOptions() {
        return this.repo.getFilterOptions();
    }

    public async getKPIs(filters: CATMFilters, granularity: Granularity = 'header') {
        return this.repo.getKPIs(filters, granularity);
    }

    public async getKPIsByPeriod(filters: CATMFilters, granularity: Granularity = 'header') {
        return this.repo.getKPIsByPeriod(filters, granularity);
    }

    public async getSourceBreakdown(filters: CATMFilters, granularity: Granularity = 'header') {
        return this.repo.getSourceBreakdown(filters, granularity);
    }

    public async getSegmentBreakdown(filters: CATMFilters, segmentNumber: 1 | 3 = 1, granularity: Granularity = 'header') {
        return this.repo.getSegmentBreakdown(filters, segmentNumber, granularity);
    }

    public async getUserActivity(filters: CATMFilters, limit: number = 50, granularity: Granularity = 'header') {
        return this.repo.getUserActivity(filters, limit, granularity);
    }

    public async getAccountTypes(filters: CATMFilters, granularity: Granularity = 'header') {
        return this.repo.getAccountTypes(filters, granularity);
    }

    public async getLedgerBreakdown(filters: CATMFilters, granularity: Granularity = 'header') {
        return this.repo.getLedgerBreakdown(filters, granularity);
    }

    public async getUserTrends(filters: CATMFilters, limit = 10, granularity: Granularity = 'header') {
        return this.repo.getUserTrends(filters, limit, granularity);
    }

    public async getHRDepartmentBreakdown(filters: CATMFilters, limit = 30, granularity: Granularity = 'header') {
        return this.repo.getHRDepartmentBreakdown(filters, limit, granularity);
    }

    public async getEntryTypeTrends(filters: CATMFilters, granularity: Granularity = 'header') {
        return this.repo.getEntryTypeTrends(filters, granularity);
    }

    public async getLedgerTrends(filters: CATMFilters, granularity: Granularity = 'header') {
        return this.repo.getLedgerTrends(filters, granularity);
    }

    public async getLastRefresh(): Promise<string | null> {
        return this.repo.getLastRefresh();
    }
}

// Singleton instance
export const catmAnalyticsService = new CATMAnalyticsService();

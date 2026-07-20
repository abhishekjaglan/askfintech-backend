/**
 * RevPro-GL Analytics Service
 * Thin facade over RevProRepository for the RevPro-GL reconciliation analytics dashboard.
 *
 * All SQL logic lives in RevProRepository. This service delegates to the repository
 * and provides the public API for controllers/routes (mirrors ATRAnalyticsService).
 */

import { revProRepository, RevProRepository } from './revProRepository.js';
import type {
    RevProFilters,
    RevProKPISummary,
    RevProStatusRow,
    RevProStatusByRegionRow,
    RevProTrendRow,
    RevProAmountByRegionRow,
    RevProAmountByStatusRow,
    RevProBalanceVarianceRow,
    RevProDrilldownResult,
    RevProFilterOptions,
} from './revProTypes.js';

/**
 * RevProAnalyticsService - Thin delegate to RevProRepository.
 * Singleton exported as `revProAnalyticsService`.
 */
export class RevProAnalyticsService {
    constructor(private readonly repo: RevProRepository = revProRepository) {}

    public async invalidateRevProQueryCache(): Promise<void> {
        await this.repo.invalidateRevProQueryCache();
    }

    public async getFilterOptions(): Promise<RevProFilterOptions> {
        return this.repo.getFilterOptions();
    }

    public async getKPIs(filters: RevProFilters): Promise<RevProKPISummary> {
        return this.repo.getKPIs(filters);
    }

    public async getStatusDistribution(filters: RevProFilters): Promise<RevProStatusRow[]> {
        return this.repo.getStatusDistribution(filters);
    }

    public async getStatusByRegion(filters: RevProFilters): Promise<RevProStatusByRegionRow[]> {
        return this.repo.getStatusByRegion(filters);
    }

    public async getStatusTrends(filters: RevProFilters): Promise<RevProTrendRow[]> {
        return this.repo.getStatusTrends(filters);
    }

    public async getAmountByRegion(filters: RevProFilters): Promise<RevProAmountByRegionRow[]> {
        return this.repo.getAmountByRegion(filters);
    }

    public async getAmountByStatus(filters: RevProFilters): Promise<RevProAmountByStatusRow[]> {
        return this.repo.getAmountByStatus(filters);
    }

    public async getBalanceVarianceByRegion(filters: RevProFilters): Promise<RevProBalanceVarianceRow[]> {
        return this.repo.getBalanceVarianceByRegion(filters);
    }

    public async getDrilldownData(filters: RevProFilters, offset: number, limit: number): Promise<RevProDrilldownResult> {
        return this.repo.getDrilldownData(filters, offset, limit);
    }
}

export const revProAnalyticsService = new RevProAnalyticsService();

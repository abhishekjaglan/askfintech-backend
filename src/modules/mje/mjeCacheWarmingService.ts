/**
 * MJE Cache Warming Service
 * Pre-populates the cache with frequently used MJE dashboard queries at startup.
 * This eliminates the "cold cache" problem where the first dashboard load
 * after server restart hits Postgres with ~12 heavy queries simultaneously.
 * 
 * OOP singleton pattern — use `mjeCacheWarmingService.warmCache()` at startup.
 */

import { logger } from '../../shared/utils/logger.js';
import { mjeAnalyticsService } from './mjeAnalyticsService.js';

/**
 * MjeCacheWarmingService - OOP wrapper for MJE cache warming.
 * Singleton exported as `mjeCacheWarmingService`.
 */
export class MjeCacheWarmingService {
    private readonly logger = logger;
    private readonly mjeAnalytics = mjeAnalyticsService;

    private async runTask(name: string, task: () => Promise<unknown>): Promise<void> {
        try {
            await task();
            this.logger.info(`[Cache Warming] ✓ ${name}`);
        } catch (err: any) {
            this.logger.warn(`[Cache Warming] ✗ ${name}: ${err.message}`);
        }
    }

    /**
    * Warm the MJE analytics cache using the dashboard's default filter posture.
    * Runs in small batches to avoid overwhelming Postgres during startup.
     * 
     * This method is fire-and-forget — it doesn't block server startup.
     * Errors are logged but do not propagate.
     */
    public async warmCache(): Promise<void> {
        const startTime = Date.now();
        this.logger.info('[Cache Warming] Starting MJE cache warm-up...');

        try {
            const defaultGranularity = 'batch' as const;
            const warmFilters: Record<string, string> = {
                includeReversals: 'exclude',
                regionSource: 'ledger',
            };

            // Warm and reuse filter options first, then align warm-up to last 6 periods.
            try {
                const filterOptions = await this.mjeAnalytics.getFilterOptions();
                const latestPeriods = (filterOptions?.periods ?? [])
                    .map(Number)
                    .filter((p: number) => !Number.isNaN(p))
                    .sort((a: number, b: number) => b - a)
                    .slice(0, 6)
                    .map(String);

                if (latestPeriods.length > 0) {
                    warmFilters.period = latestPeriods.join('|');
                }
                this.logger.info('[Cache Warming] ✓ Filter Options');
            } catch (err: any) {
                this.logger.warn(`[Cache Warming] ✗ Filter Options: ${err.message}`);
            }

            const tasks: Array<() => Promise<void>> = [
                () => this.runTask('KPIs', () => this.mjeAnalytics.getKPIs(warmFilters, defaultGranularity)),
                () => this.runTask('KPIs by Period', () => this.mjeAnalytics.getKPIsByPeriod(warmFilters, defaultGranularity)),
                () => this.runTask('Region Breakdown', () => this.mjeAnalytics.getRegionBreakdown(warmFilters, defaultGranularity)),
                () => this.runTask('Region by Entry Type', () => this.mjeAnalytics.getRegionByEntryType(warmFilters, defaultGranularity)),
                () => this.runTask('Entry Type Trends', () => this.mjeAnalytics.getEntryTypeTrends(warmFilters, 'week', defaultGranularity)),
                () => this.runTask('Top Accounts', () => this.mjeAnalytics.getTopAccounts(warmFilters, 20, 'count', defaultGranularity, 4)),
                () => this.runTask('User Activity', () => this.mjeAnalytics.getUserActivity(warmFilters, 20, defaultGranularity)),
                () => this.runTask('User Company Trend', () => this.mjeAnalytics.getUserCompanyTrend(warmFilters, 'week', 10, defaultGranularity)),
                () => this.runTask('HFM Products', () => this.mjeAnalytics.getHFMProductBreakdown(warmFilters, defaultGranularity)),
                () => this.runTask('Department Breakdown', () => this.mjeAnalytics.getDepartmentBreakdown(warmFilters, 30, defaultGranularity, 4)),
                () => this.runTask('Dollar Threshold', () => this.mjeAnalytics.getDollarThresholdByRegion(warmFilters, defaultGranularity)),
                () => this.runTask('Cross-Attribute Matrix', () => this.mjeAnalytics.getCrossAttributeMatrix(warmFilters, ['region', 'entryType', 'account', 'period'], 200, defaultGranularity)),
            ];

            const batchSize = 3;
            for (let i = 0; i < tasks.length; i += batchSize) {
                await Promise.all(tasks.slice(i, i + batchSize).map(task => task()));
            }

            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            this.logger.info(`[Cache Warming] ✅ MJE cache warm-up complete in ${elapsed}s`);

        } catch (error: any) {
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            this.logger.warn(`[Cache Warming] ⚠️ Cache warm-up completed with errors after ${elapsed}s: ${error.message}`);
        }
    }
}

// Singleton instance
export const mjeCacheWarmingService = new MjeCacheWarmingService();

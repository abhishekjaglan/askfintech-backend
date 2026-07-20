/**
 * ATR Snapshot Scheduler Job
 * 
 * This module contains two jobs:
 * 1. SnapshotPlannerJob - Runs on the 1st of each month to compute and schedule BD15
 * 2. SnapshotExecutorJob - Runs at 12:01 AM ET on BD16 to create the actual snapshot
 */

import { logger } from '../../shared/utils/logger.js';
import { cronScheduleService } from '../../modules/scheduler/cronScheduleService.js';
import { atrAnalyticsService } from '../../modules/atr/atrAnalyticsService.js';
import { businessDayService } from '../../shared/utils/businessDayUtils.js';
import { getDatePartsInTimeZone } from '../../shared/utils/timeZoneUtils.js';

const AUTOMATIC_SNAPSHOT_COMPARE_PERIOD = 202512;
const SNAPSHOT_TIMEZONE = 'America/New_York';

/**
 * Snapshot Planner Job
 * 
 * Runs on the 1st of each month at 12:01 AM EST.
 * Computes the BD16 date for the current month and schedules the snapshot job.
 */
export class SnapshotPlannerJob {
    private readonly logger = logger;

    async execute(): Promise<void> {
        this.logger.info('═══════════════════════════════════════════════════════════');
        this.logger.info('    📅 ATR Snapshot Planner Job Started');
        this.logger.info('═══════════════════════════════════════════════════════════');

        try {
            const now = new Date();
            const nowInSnapshotTz = getDatePartsInTimeZone(now, SNAPSHOT_TIMEZONE);
            const year = nowInSnapshotTz.year;
            const month = nowInSnapshotTz.month; // 1-indexed

            this.logger.info(`📊 Computing BD16 for ${year}-${String(month).padStart(2, '0')}...`);

            const snapshotDate = await cronScheduleService.scheduleMonthlySnapshot(year, month);

            if (snapshotDate) {
                const dateLabel = `${snapshotDate.getFullYear()}-${String(snapshotDate.getMonth() + 1).padStart(2, '0')}-${String(snapshotDate.getDate()).padStart(2, '0')}`;
                this.logger.info(`✅ Snapshot scheduled for ${dateLabel}`);
            } else {
                this.logger.warn(`⚠️ Failed to schedule snapshot for ${year}-${month}`);
            }

        } catch (error: any) {
            this.logger.error('❌ Snapshot Planner Job failed:', error.message);
            throw error;
        }

        this.logger.info('═══════════════════════════════════════════════════════════');
        this.logger.info('    📅 ATR Snapshot Planner Job Completed');
        this.logger.info('═══════════════════════════════════════════════════════════\n');
    }
}

/**
 * Default ATR filters for auto-snapshots.
 * Uses standard settings for consistent monthly snapshots.
 */
function getDefaultSnapshotFilters(currentPeriod: number) {
    return {
        // No source filter = include both NCR and CATM data
        period: String(currentPeriod),
    };
}

/**
 * Generate title for automatic snapshot.
 * Format: "BD-16 Auto Snapshot - Apr 2026"
 */
function generateAutoSnapshotTitle(periodYearMonth: number): string {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const year = Math.floor(periodYearMonth / 100);
    const month = periodYearMonth % 100;
    const monthLabel = monthNames[month - 1] ?? String(month).padStart(2, '0');
    if (!monthNames[month - 1]) {
        logger.warn(`⚠️ Invalid period month received for snapshot title: ${periodYearMonth}`);
    }
    const resolvedYear = Number.isFinite(year) ? year : new Date().getFullYear();
    return `BD-16 Auto Snapshot - ${monthLabel} ${resolvedYear}`;
}

/**
 * Snapshot Executor Job
 * 
 * Runs at 12:01 AM ET on BD16.
 * Creates the ATR Key Callouts snapshot using default filters.
 */
export class SnapshotExecutorJob {
    private readonly logger = logger;

    async execute(): Promise<void> {
        this.logger.info('═══════════════════════════════════════════════════════════');
        this.logger.info('    📸 ATR Snapshot Executor Job Started');
        this.logger.info('═══════════════════════════════════════════════════════════');

        try {
            const now = new Date();
            const fallbackPeriod = businessDayService.getPeriodFromDate(now);
            const historical = await atrAnalyticsService.getKeyCalloutsHistorical({});
            const latestHistoricalPeriod = historical[historical.length - 1]?.period_year_month;
            const currentPeriod = latestHistoricalPeriod ?? fallbackPeriod;
            const comparisonPeriod = AUTOMATIC_SNAPSHOT_COMPARE_PERIOD;
            const snapshotDate = now.toISOString().slice(0, 10); // YYYY-MM-DD

            if (!latestHistoricalPeriod) {
                this.logger.warn(`⚠️ No historical periods found; falling back to calendar period ${fallbackPeriod}`);
            }

            this.logger.info(`📊 Creating automatic snapshot for period ${currentPeriod} vs ${comparisonPeriod}`);
            this.logger.info(`📅 Snapshot date: ${snapshotDate}`);

            const filters = getDefaultSnapshotFilters(currentPeriod);
            const title = generateAutoSnapshotTitle(currentPeriod);

            // Call the ATR analytics service to create the snapshot
            // Pass 'automatic' as snapshot type to differentiate from manual snapshots
            const result = await atrAnalyticsService.createKeyCalloutsSnapshot(
                filters,
                snapshotDate,
                String(comparisonPeriod),
                title,
                'automatic',
            );

            if (result) {
                this.logger.info(`✅ Automatic snapshot created successfully for ${snapshotDate}`);
                this.logger.info(`📝 Title: ${title}`);
                await cronScheduleService.markOneTimeJobComplete('atr_snapshot');
            } else {
                throw new Error('Snapshot creation returned no result');
            }

        } catch (error: any) {
            this.logger.error('❌ Snapshot Executor Job failed:', error.message);
            throw error;
        }

        this.logger.info('═══════════════════════════════════════════════════════════');
        this.logger.info('    📸 ATR Snapshot Executor Job Completed');
        this.logger.info('═══════════════════════════════════════════════════════════\n');
    }
}

// Singleton instances
export const snapshotPlannerJob = new SnapshotPlannerJob();
export const snapshotExecutorJob = new SnapshotExecutorJob();

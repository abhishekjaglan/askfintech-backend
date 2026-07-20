/**
 * Cron Schedule Service
 * Business logic for managing cron job schedule configuration.
 * Note: Job execution tracking is handled by data_load_status.
 */

import { logger } from '../../shared/utils/logger.js';
import { cronScheduleRepository, CronScheduleRepository } from './cronScheduleRepository.js';
import { businessDayService } from '../../shared/utils/businessDayUtils.js';
import { getDatePartsInTimeZone, zonedDateTimeToUtcDate } from '../../shared/utils/timeZoneUtils.js';
import type {
    CronSchedule,
    CronScheduleUpdate,
    ScheduledJobConfig,
    SnapshotScheduleInfo,
} from './cronScheduleTypes.js';

const SNAPSHOT_TIMEZONE = 'America/New_York';

export class CronScheduleService {
    constructor(private readonly repository: CronScheduleRepository = cronScheduleRepository) {}

    private formatSnapshotRunAtForSql(year: number, month: number, day: number): string {
        const monthPadded = String(month).padStart(2, '0');
        const dayPadded = String(day).padStart(2, '0');
        return `${year}-${monthPadded}-${dayPadded} 00:01:00`;
    }

    private getSnapshotRunAtUtc(snapshotDate: Date, timezone: string): Date {
        return zonedDateTimeToUtcDate(
            snapshotDate.getFullYear(),
            snapshotDate.getMonth() + 1,
            snapshotDate.getDate(),
            0,
            1,
            0,
            timezone,
        );
    }

    private getNextSnapshotTarget(
        timezone: string,
        referenceDate: Date = new Date(),
    ): { date: Date; businessDate: Date; period: number; runAt: Date } | null {
        const nowParts = getDatePartsInTimeZone(referenceDate, timezone);
        const currentYear = nowParts.year;
        const currentMonth = nowParts.month;
        const currentPeriod = currentYear * 100 + currentMonth;

        const currentMonthSnapshot = businessDayService.getSnapshotDate(currentYear, currentMonth);
        if (currentMonthSnapshot) {
            const currentRunAt = this.getSnapshotRunAtUtc(currentMonthSnapshot, timezone);
            if (currentRunAt > referenceDate) {
                return {
                    date: currentMonthSnapshot,
                    businessDate: currentMonthSnapshot,
                    period: currentPeriod,
                    runAt: currentRunAt,
                };
            }
        }

        const nextPeriod = businessDayService.getNextPeriod(currentPeriod);
        const nextYear = Math.floor(nextPeriod / 100);
        const nextMonth = nextPeriod % 100;
        const nextMonthSnapshot = businessDayService.getSnapshotDate(nextYear, nextMonth);
        if (!nextMonthSnapshot) {
            return null;
        }

        return {
            date: nextMonthSnapshot,
            businessDate: nextMonthSnapshot,
            period: nextPeriod,
            runAt: this.getSnapshotRunAtUtc(nextMonthSnapshot, timezone),
        };
    }

    public computeNextSnapshotRunAt(
        timezone: string = SNAPSHOT_TIMEZONE,
        referenceDate: Date = new Date(),
    ): Date | null {
        return this.getNextSnapshotTarget(timezone, referenceDate)?.runAt ?? null;
    }

    /**
    * Returns the BD16 snapshot date for the next scheduled snapshot.
    * The job runs at 12:01 AM ET on this business day.
     */
    public computeNextSnapshotBusinessDate(
        timezone: string = SNAPSHOT_TIMEZONE,
        referenceDate: Date = new Date(),
    ): string | null {
        const target = this.getNextSnapshotTarget(timezone, referenceDate);
        if (!target) return null;
        const bd = target.businessDate;
        return `${bd.getFullYear()}-${String(bd.getMonth() + 1).padStart(2, '0')}-${String(bd.getDate()).padStart(2, '0')}`;
    }

    private formatDateLabel(date: Date): string {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    private isExpectedSnapshotSchedule(runAt: Date, expectedDate: Date, timezone: string): boolean {
        const scheduledParts = getDatePartsInTimeZone(runAt, timezone);
        return (
            scheduledParts.year === expectedDate.getFullYear() &&
            scheduledParts.month === expectedDate.getMonth() + 1 &&
            scheduledParts.day === expectedDate.getDate() &&
            scheduledParts.hour === 0 &&
            scheduledParts.minute === 1
        );
    }

    /**
     * Get all enabled recurring job schedules for SchedulerService startup.
     */
    async getEnabledSchedules(): Promise<ScheduledJobConfig[]> {
        return this.repository.getEnabledSchedules();
    }

    /**
     * Get a specific schedule by job name.
     */
    async getSchedule(jobName: string): Promise<CronSchedule | null> {
        return this.repository.getByJobName(jobName);
    }

    /**
     * Get all schedules (for monitoring/admin).
     */
    async getAllSchedules(): Promise<CronSchedule[]> {
        return this.repository.getAll();
    }

    /**
     * Update a job schedule.
     */
    async updateSchedule(jobName: string, updates: CronScheduleUpdate): Promise<boolean> {
        return this.repository.update(jobName, updates);
    }

    /**
    * Schedule the monthly snapshot for the given month.
     * Called by the snapshot planner job on the 1st of each month.
     * 
     * @param year - Full year (e.g., 2026)
     * @param month - Month (1-12)
     * @returns The scheduled date, or null if scheduling failed
     */
    async scheduleMonthlySnapshot(year: number, month: number): Promise<Date | null> {
        // Defensive guard: if a caller asks for a later period while the current period's
        // snapshot is still pending, clamp to the computed next target.
        const requestedPeriod = year * 100 + month;
        const computedTarget = this.getNextSnapshotTarget(SNAPSHOT_TIMEZONE);
        if (computedTarget && requestedPeriod > computedTarget.period) {
            logger.warn(
                `⚠️ [scheduleMonthlySnapshot] Requested period ${requestedPeriod} is ahead of computed next period ` +
                `${computedTarget.period}. Using computed period to prevent premature rollover.`
            );
            year = Math.floor(computedTarget.period / 100);
            month = computedTarget.period % 100;
        }

        const snapshotBusinessDate = businessDayService.getSnapshotDate(year, month);
        
        if (!snapshotBusinessDate) {
            logger.warn(`⚠️ Cannot schedule snapshot: Month ${year}-${month} does not have 16 business days`);
            return null;
        }

        // Persist as 12:01 AM in job timezone (America/New_York), independent of VM timezone.
        const runAtLocalTimestamp = this.formatSnapshotRunAtForSql(
            snapshotBusinessDate.getFullYear(),
            snapshotBusinessDate.getMonth() + 1,
            snapshotBusinessDate.getDate(),
        );

        const period = year * 100 + month;

        logger.info(
            `📅 [scheduleMonthlySnapshot] Writing period=${period} runAt="${runAtLocalTimestamp}" (${SNAPSHOT_TIMEZONE})`
        );
        
        const success = await this.repository.scheduleOneTimeJob('atr_snapshot', runAtLocalTimestamp, {
            period_year_month: period,
            scheduled_by: 'atr_snapshot_planner',
            scheduled_at: new Date().toISOString(),
        });

        if (success) {
            logger.info(
                `📅 Scheduled ATR snapshot for BD16 ${this.formatDateLabel(snapshotBusinessDate)} ` +
                `(executes ${this.formatDateLabel(snapshotBusinessDate)} 12:01 AM ${SNAPSHOT_TIMEZONE}; ` +
                `BD16 of ${year}-${String(month).padStart(2, '0')})`
            );
            return snapshotBusinessDate;
        }

        // rowCount was 0 — likely job_type mismatch or missing row. Log loudly.
        logger.error(
            `❌ [scheduleMonthlySnapshot] DB update returned 0 rows for atr_snapshot. ` +
            `Verify cron_schedules row has job_type='one-time'. Period ${period} NOT scheduled.`
        );
        return null;
    }

    /**
     * Get the snapshot schedule info (for API/frontend display).
     */
    async getSnapshotScheduleInfo(): Promise<SnapshotScheduleInfo | null> {
        const schedule = await this.repository.getByJobName('atr_snapshot');
        
        if (!schedule) {
            return null;
        }

        // Extract period from metadata if available
        const metadata = schedule.metadata || {};
        const period = metadata.period_year_month ?? null;

        return {
            job_name: schedule.job_name,
            next_run_at: schedule.next_run_at,
            is_enabled: schedule.is_enabled,
            timezone: schedule.timezone || SNAPSHOT_TIMEZONE,
            period_year_month: period,
            scheduled_by: (metadata.scheduled_by as string) ?? null,
        };
    }

    /**
     * Check if the current month's snapshot is already scheduled.
     * If not, schedule it (called on SchedulerService startup).
     */
    async ensureCurrentMonthSnapshotScheduled(): Promise<void> {
        const schedule = await this.repository.getByJobName('atr_snapshot');
        
        if (!schedule) {
            logger.warn('⚠️ atr_snapshot job not found in cron_schedules table');
            return;
        }

        const scheduleTimezone = schedule.timezone || SNAPSHOT_TIMEZONE;
        const now = new Date();

        const nextSnapshot = this.getNextSnapshotTarget(scheduleTimezone);
        if (!nextSnapshot) {
            logger.warn('⚠️ [ensureScheduled] Could not compute next snapshot target — no BD16 found');
            return;
        }

        const { date, period, runAt } = nextSnapshot;
        const year = Math.floor(period / 100);
        const month = period % 100;

        logger.info(
            `🔍 [ensureScheduled] Computed target: period=${period} ` +
            `executionDate=${this.formatDateLabel(date)} runAt=${runAt.toISOString()}`
        );
        logger.info(
            `🔍 [ensureScheduled] DB state: next_run_at=${schedule.next_run_at ?? 'null'} ` +
            `is_enabled=${schedule.is_enabled} metadata_period=${schedule.metadata?.period_year_month ?? 'none'}`
        );

        if (schedule.next_run_at) {
            const scheduledDate = new Date(schedule.next_run_at);
            const metadataPeriod = Number(schedule.metadata?.period_year_month ?? NaN);
            const scheduledBy = schedule.metadata?.scheduled_by as string | undefined;
            const isFuture = scheduledDate > now;
            const isExpectedPeriod = Number.isFinite(metadataPeriod) && metadataPeriod === period;
            const isExpectedRunAt = this.isExpectedSnapshotSchedule(scheduledDate, date, scheduleTimezone);
            const isManualOverride = !!scheduledBy && scheduledBy !== 'atr_snapshot_planner';

            logger.info(
                `🔍 [ensureScheduled] isFuture=${isFuture} isExpectedPeriod=${isExpectedPeriod} ` +
                `isExpectedRunAt=${isExpectedRunAt} is_enabled=${schedule.is_enabled} ` +
                `scheduledBy=${scheduledBy ?? 'unknown'} isManualOverride=${isManualOverride}`
            );

            // Respect manual/hotfix overrides — do not overwrite if the schedule is still in the future
            if (isManualOverride && isFuture && schedule.is_enabled) {
                logger.info(
                    `🛡️ [ensureScheduled] Manual override detected (scheduled_by="${scheduledBy}", ` +
                    `period=${metadataPeriod}, runs ${scheduledDate.toDateString()}). Preserving.`
                );
                return;
            }

            if (isFuture && isExpectedPeriod && isExpectedRunAt && schedule.is_enabled) {
                logger.info(`📅 ATR snapshot already correctly scheduled for ${scheduledDate.toDateString()} (period ${period})`);
                return;
            }

            if (!isExpectedPeriod) {
                logger.warn(
                    `⚠️ [ensureScheduled] Stale period detected (DB=${metadataPeriod}, expected=${period}). ` +
                    `Rescheduling to ${this.formatDateLabel(date)} midnight ${scheduleTimezone}.`
                );
            } else if (!isExpectedRunAt) {
                logger.warn(
                    `⚠️ [ensureScheduled] Run-at timestamp mismatch (DB=${schedule.next_run_at}, expected ${this.formatDateLabel(date)} 12:01 AM). ` +
                    `Rescheduling.`
                );
            } else if (!isFuture) {
                logger.warn(`⚠️ [ensureScheduled] Scheduled date is in the past (${scheduledDate.toDateString()}). Rescheduling.`);
            } else if (!schedule.is_enabled) {
                logger.warn(`⚠️ [ensureScheduled] Schedule is disabled. Re-enabling for period ${period}.`);
            }
        } else {
            logger.info(`📅 [ensureScheduled] No next_run_at in DB. Scheduling for period ${period}.`);
        }

        const result = await this.scheduleMonthlySnapshot(year, month);
        if (result) {
            // Verify the DB was actually updated correctly.
            const verify = await this.repository.getByJobName('atr_snapshot');
            if (verify?.next_run_at) {
                logger.info(`✅ [ensureScheduled] Verified DB next_run_at=${verify.next_run_at} period=${verify.metadata?.period_year_month}`);
            } else {
                logger.error(`❌ [ensureScheduled] DB verification failed — next_run_at is still null after write for period ${period}`);
            }
        }
    }

    /**
     * Mark a one-time job as complete (disables it after run).
     */
    async markOneTimeJobComplete(jobName: string): Promise<void> {
        await this.repository.markOneTimeComplete(jobName);
    }
}

// Singleton instance
export const cronScheduleService = new CronScheduleService();

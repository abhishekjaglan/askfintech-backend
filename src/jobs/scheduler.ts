import { configDotenv } from 'dotenv';
import cron, { type ScheduledTask } from 'node-cron';
import { CloseTaskDataSyncJob } from './close-task/CloseTaskDataSyncJob.js';
import { MjeIncrementalLoadJob } from './mje/MjeIncrementalLoadJob.js';
import { ATRDataLoadJob } from './atr/ATRDataLoadJob.js';
import { SnapshotPlannerJob, SnapshotExecutorJob } from './atr/SnapshotSchedulerJob.js';
import { cronScheduleService } from '../modules/scheduler/cronScheduleService.js';
import { logger } from '../shared/utils/logger.js';
import { config } from '../shared/utils/config.js';
import { getDatePartsInTimeZone } from '../shared/utils/timeZoneUtils.js';

// Load environment variables
configDotenv();

const SNAPSHOT_TIMEZONE = 'America/New_York';

/**
 * SchedulerService - OOP wrapper for cron job management.
 * 
 * On startup, reads schedules from DB (cron_schedules table) with env var fallback.
 * Also handles one-time scheduled jobs like the ATR snapshot.
 * 
 * Singleton exported as `schedulerService`.
 */
export class SchedulerService {
    private readonly logger = logger;
    private readonly config = config;

    private closeTaskCronTask: ScheduledTask | null = null;
    private mjeIncrementalCronTask: ScheduledTask | null = null;
    private atrDataLoadCronTask: ScheduledTask | null = null;
    private snapshotPlannerCronTask: ScheduledTask | null = null;
    private snapshotExecutorTask: ScheduledTask | null = null;

    // Job instances (reused across executions)
    private readonly closeTaskJob = new CloseTaskDataSyncJob();
    private readonly mjeJob = new MjeIncrementalLoadJob();
    private readonly atrJob = new ATRDataLoadJob();
    private readonly snapshotPlannerJob = new SnapshotPlannerJob();
    private readonly snapshotExecutorJob = new SnapshotExecutorJob();

    /**
     * Start all scheduled jobs.
     * Reads schedules from DB first, falls back to env vars if DB unavailable.
     */
    public async start(): Promise<void> {
        this.logger.info('═══════════════════════════════════════════════════════════');
        this.logger.info('        🤖 RAG Backend Scheduled Jobs Service               ');
        this.logger.info('═══════════════════════════════════════════════════════════');
        this.logger.info(`   Started: ${new Date().toLocaleString()}`);
        this.logger.info('═══════════════════════════════════════════════════════════\n');
        
        try {
            // Try to load schedules from DB
            const dbSchedules = await this.loadSchedulesFromDB();
            
            // Schedule recurring jobs
            await this.scheduleRecurringJobs(dbSchedules);
            
            // Schedule the snapshot planner (1st of each month)
            await this.scheduleSnapshotPlanner(dbSchedules);
            
            // Check for pending one-time snapshot
            await this.schedulePendingSnapshot();
            
            this.logger.info('💡 Jobs are now running.\n');
            
        } catch (error: any) {
            this.logger.error('❌ Failed to start jobs:', error.message);
            throw error;
        }
    }

    /**
     * Load schedules from DB, return empty map if DB unavailable.
     */
    private async loadSchedulesFromDB(): Promise<Map<string, { cron: string; timezone: string }>> {
        const scheduleMap = new Map<string, { cron: string; timezone: string }>();
        
        try {
            const schedules = await cronScheduleService.getEnabledSchedules();
            for (const s of schedules) {
                if (s.cron_expression) {
                    scheduleMap.set(s.job_name, {
                        cron: s.cron_expression,
                        timezone: s.timezone,
                    });
                }
            }
            this.logger.info(`📊 Loaded ${scheduleMap.size} schedules from database`);
        } catch (error: any) {
            this.logger.warn(`⚠️ Could not load schedules from DB, using env vars: ${error.message}`);
        }
        
        return scheduleMap;
    }

    /**
     * Schedule the core recurring jobs (Close Task, MJE, ATR).
     */
    private async scheduleRecurringJobs(
        dbSchedules: Map<string, { cron: string; timezone: string }>
    ): Promise<void> {
        // Close Task Data Sync
        const closeTaskSchedule = dbSchedules.get('close_task_data_load')?.cron 
            || this.config.cron_schedule_close_task_data_load;
        const closeTaskTz = dbSchedules.get('close_task_data_load')?.timezone || 'America/New_York';
        
        this.closeTaskCronTask = cron.schedule(closeTaskSchedule, async () => {
            await this.closeTaskJob.execute();
        }, { timezone: closeTaskTz });
        this.logger.info(`✅ Close Task Data Sync job scheduled: ${closeTaskSchedule} (${closeTaskTz})`);

        // MJE Incremental Load
        const mjeSchedule = dbSchedules.get('mje_incremental_load')?.cron 
            || this.config.cron_schedule_mje_incremental_load;
        const mjeTz = dbSchedules.get('mje_incremental_load')?.timezone || 'America/New_York';
        
        this.mjeIncrementalCronTask = cron.schedule(mjeSchedule, async () => {
            await this.mjeJob.execute();
        }, { timezone: mjeTz });
        this.logger.info(`✅ MJE Incremental Load job scheduled: ${mjeSchedule} (${mjeTz})`);

        // ATR Data Load
        const atrSchedule = dbSchedules.get('atr_data_load')?.cron 
            || this.config.cron_schedule_atr_data_load;
        const atrTz = dbSchedules.get('atr_data_load')?.timezone || 'America/New_York';
        
        this.atrDataLoadCronTask = cron.schedule(atrSchedule, async () => {
            await this.atrJob.execute();
        }, { timezone: atrTz });
        this.logger.info(`✅ ATR Data Load job scheduled: ${atrSchedule} (${atrTz})`);
    }

    /**
     * Schedule the snapshot planner job (runs 1st of each month).
     */
    private async scheduleSnapshotPlanner(
        dbSchedules: Map<string, { cron: string; timezone: string }>
    ): Promise<void> {
        const plannerSchedule = dbSchedules.get('atr_snapshot_planner')?.cron || '1 0 1 * *';
        const plannerTz = dbSchedules.get('atr_snapshot_planner')?.timezone || 'America/New_York';
        
        this.snapshotPlannerCronTask = cron.schedule(plannerSchedule, async () => {
            await this.snapshotPlannerJob.execute();
            // Reload and apply the new one-time snapshot date in-memory immediately.
            await this.schedulePendingSnapshot();
        }, { timezone: plannerTz });
        this.logger.info(`✅ Snapshot Planner job scheduled: ${plannerSchedule} (${plannerTz})`);
    }

    /**
     * Check if there's a pending one-time snapshot and schedule it.
     * Called on startup and after planner execution to keep runtime schedule in sync with DB.
     */
    private async schedulePendingSnapshot(): Promise<void> {
        try {
            // Self-heal stale or timezone-shifted DB schedules before loading into memory.
            await cronScheduleService.ensureCurrentMonthSnapshotScheduled();
            const snapshotInfo = await cronScheduleService.getSnapshotScheduleInfo();

            if (!snapshotInfo || !snapshotInfo.next_run_at || !snapshotInfo.is_enabled) {
                this.logger.info('📸 No pending snapshot to schedule');
                return;
            }

            const nextRun = new Date(snapshotInfo.next_run_at);
            if (Number.isNaN(nextRun.getTime())) {
                this.logger.warn(`⚠️ Invalid atr_snapshot next_run_at value: ${snapshotInfo.next_run_at}`);
                return;
            }

            const now = new Date();

            if (nextRun <= now) {
                // Scheduled time has passed, run immediately
                this.logger.info(`📸 Pending snapshot from ${nextRun.toDateString()} - executing now`);
                await this.snapshotExecutorJob.execute();
            } else {
                // Schedule for the future
                this.scheduleOneTimeSnapshot(nextRun);
            }
        } catch (error: any) {
            this.logger.warn(`⚠️ Could not check pending snapshot: ${error.message}`);
        }
    }

    /**
     * Schedule a one-time snapshot execution at a specific date/time.
     * Uses setTimeout for precise one-time execution (avoids cron's yearly repeat issue).
     */
    public scheduleOneTimeSnapshot(runAt: Date): void {
        // Cancel any existing scheduled snapshot
        if (this.snapshotExecutorTask) {
            this.snapshotExecutorTask.stop();
            this.snapshotExecutorTask = null;
        }

        const now = new Date();
        const delayMs = runAt.getTime() - now.getTime();

        if (delayMs <= 0) {
            this.logger.warn(`📸 Snapshot date ${runAt.toDateString()} is in the past — skipping`);
            return;
        }

        // Use timezone-aware wall-clock parts so DB timestamptz and in-memory cron stay aligned.
        const scheduledParts = getDatePartsInTimeZone(runAt, SNAPSHOT_TIMEZONE);
        const cronExpr = `${scheduledParts.minute} ${scheduledParts.hour} ${scheduledParts.day} ${scheduledParts.month} *`;

        this.snapshotExecutorTask = cron.schedule(cronExpr, async () => {
            // Verify we're in the correct year to avoid yearly re-fires
            const fireDate = new Date();
            const fireParts = getDatePartsInTimeZone(fireDate, SNAPSHOT_TIMEZONE);
            if (fireParts.year !== scheduledParts.year) {
                this.logger.warn(
                    `📸 Snapshot cron fired in wrong year (${fireParts.year} vs expected ${scheduledParts.year}) — ignoring`
                );
                return;
            }
            await this.snapshotExecutorJob.execute();
            // Stop this task after execution (one-time)
            if (this.snapshotExecutorTask) {
                this.snapshotExecutorTask.stop();
                this.snapshotExecutorTask = null;
            }
        }, { timezone: SNAPSHOT_TIMEZONE });

        const dateLabel = `${scheduledParts.year}-${String(scheduledParts.month).padStart(2, '0')}-${String(scheduledParts.day).padStart(2, '0')}`;
        const timeLabel = `${String(scheduledParts.hour).padStart(2, '0')}:${String(scheduledParts.minute).padStart(2, '0')}`;
        this.logger.info(`📸 Snapshot scheduled for ${dateLabel} at ${timeLabel} (${SNAPSHOT_TIMEZONE}) [${cronExpr}]`);
    }

    /**
     * Stop all scheduled jobs gracefully
     */
    public stop(): void {
        this.logger.info('🛑 Shutting down scheduled jobs...');
        
        if (this.closeTaskCronTask) {
            this.closeTaskCronTask.stop();
            this.logger.info('✅ Close Task cron job stopped');
        }
        if (this.mjeIncrementalCronTask) {
            this.mjeIncrementalCronTask.stop();
            this.logger.info('✅ MJE Incremental cron job stopped');
        }
        if (this.atrDataLoadCronTask) {
            this.atrDataLoadCronTask.stop();
            this.logger.info('✅ ATR Data Load cron job stopped');
        }
        if (this.snapshotPlannerCronTask) {
            this.snapshotPlannerCronTask.stop();
            this.logger.info('✅ Snapshot Planner cron job stopped');
        }
        if (this.snapshotExecutorTask) {
            this.snapshotExecutorTask.stop();
            this.logger.info('✅ Snapshot Executor task stopped');
        }
        
        this.logger.info('✅ Jobs shutdown complete');
    }
}

// Singleton instance
export const schedulerService = new SchedulerService();

// Handle graceful shutdown
process.on('SIGINT', () => {
    logger.info('⚠️  SIGINT received, shutting down jobs...');
    schedulerService.stop();
    process.exit(0);
});

process.on('SIGTERM', () => {
    logger.info('⚠️  SIGTERM received, shutting down jobs...');
    schedulerService.stop();
    process.exit(0);
});

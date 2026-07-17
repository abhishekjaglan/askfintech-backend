import { configDotenv } from 'dotenv';
import cron from 'node-cron';
import { CloseTaskDataSyncJob } from './close-task/CloseTaskDataSyncJob.js';
import { logger } from '../utils/logger.js';
import { config } from '../utils/config.js';

// Load environment variables
configDotenv();

const CRON_SCHEDULE_CLOSE_TASK = config.cron_schedule_close_task_data_load; 
let cronTask: cron.ScheduledTask | null = null;

export function startJobs(): void {
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info('        🤖 RAG Backend Scheduled Jobs Service               ');
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info(`   Started: ${new Date().toLocaleString()}`);
    logger.info('═══════════════════════════════════════════════════════════\n');
    
    try {
        const syncJob = new CloseTaskDataSyncJob();
        
        cronTask = cron.schedule(CRON_SCHEDULE_CLOSE_TASK, async () => {
            await syncJob.execute();
        });
        
        logger.info(`✅ Close Task Data Sync job scheduled: ${CRON_SCHEDULE_CLOSE_TASK}`);
        logger.info('💡 Job is now running.\n');
        
    } catch (error: any) {
        logger.error('❌ Failed to start jobs:', error.message);
        throw error;
    }
}

export function stopJobs(): void {
    logger.info('🛑 Shutting down scheduled jobs...');
    
    if (cronTask) {
        cronTask.stop();
        logger.info('✅ Cron job stopped');
    }
    
    logger.info('✅ Jobs shutdown complete');
}

// Handle graceful shutdown
process.on('SIGINT', () => {
    logger.info('⚠️  SIGINT received, shutting down jobs...');
    stopJobs();
    process.exit(0);
});

process.on('SIGTERM', () => {
    logger.info('⚠️  SIGTERM received, shutting down jobs...');
    stopJobs();
    process.exit(0);
});

process.on('SIGTERM', () => {
    logger.info('⚠️  SIGTERM received, shutting down jobs...');
    stopJobs();
    process.exit(0);
});

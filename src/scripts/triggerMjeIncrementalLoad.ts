/**
 * Adhoc MJE Incremental Load Trigger
 *
 * Manually triggers the same logic as the scheduled MJE Incremental Load cron job.
 * Useful for testing/forcing a refresh without waiting for the cron schedule.
 *
 * Usage:
 *   npm run mje:trigger-incremental-load
 *
 * This will:
 * 1. Verify the PostgreSQL write connection
 * 2. Run MjeIncrementalLoadJob.execute() exactly as the scheduler would
 * 3. Download adle/mje_incremental.csv, replace the latest period's rows, refresh materialized views
 */

import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';
import { PostgresWriteConnection } from '../shared/database/postgres.js';
import { MjeIncrementalLoadJob } from '../jobs/mje/MjeIncrementalLoadJob.js';

async function main() {
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info('    🧪 ADHOC: Triggering MJE Incremental Load');
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info(`📍 Environment: ${config.env}`);
    logger.info(`📦 Database: ${config.postgres_db}`);
    logger.info(`🔗 Host: ${config.postgres_host}:${config.postgres_port}`);
    logger.info('');

    try {
        // Ensure PG write pool is initialized (job performs DELETE + INSERT)
        await PostgresWriteConnection.testConnection();
        logger.info('✅ PostgreSQL write connection verified');

        // Execute the job exactly as the scheduler would
        const job = new MjeIncrementalLoadJob();
        await job.execute();

        logger.info('');
        logger.info('✅ Adhoc MJE incremental load trigger completed');
    } catch (error: any) {
        logger.error(`❌ Adhoc MJE incremental load trigger failed: ${error.message}`);
        logger.error(error.stack);
        process.exit(1);
    }

    // Allow pg pool to drain
    setTimeout(() => process.exit(0), 1000);
}

main();

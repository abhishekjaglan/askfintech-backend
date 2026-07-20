/**
 * Adhoc ATR Automatic Snapshot Trigger
 * 
 * Manually triggers the same logic as the scheduled BD15 auto-snapshot.
 * Useful for testing the automatic snapshot flow without waiting for the cron.
 * 
 * Usage:
 *   npx tsx src/scripts/triggerAutoSnapshot.ts
 * 
 * This will:
 * 1. Initialize the PostgreSQL connection
 * 2. Run the SnapshotExecutorJob exactly as the scheduler would
 * 3. Create an automatic snapshot for the latest available period vs December 2025 baseline
 * 4. Mark the schedule as complete
 */

import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';
import { PostgresConnection } from '../shared/database/postgres.js';
import { snapshotExecutorJob } from '../jobs/atr/SnapshotSchedulerJob.js';

async function main() {
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info('    🧪 ADHOC: Triggering ATR Automatic Snapshot');
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info(`📍 Environment: ${config.env}`);
    logger.info(`📦 Database: ${config.postgres_db}`);
    logger.info(`🔗 Host: ${config.postgres_host}:${config.postgres_port}`);
    logger.info('');

    try {
        // Ensure PG pool is initialized
        await PostgresConnection.testConnection();
        logger.info('✅ PostgreSQL connection verified');

        // Execute the snapshot
        await snapshotExecutorJob.execute();

        logger.info('');
        logger.info('✅ Adhoc snapshot trigger completed successfully!');
    } catch (error: any) {
        logger.error(`❌ Adhoc snapshot trigger failed: ${error.message}`);
        logger.error(error.stack);
        process.exit(1);
    }

    // Allow pg pool to drain
    setTimeout(() => process.exit(0), 1000);
}

main();

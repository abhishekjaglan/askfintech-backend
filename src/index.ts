import { createApp } from './app.js';
import { config } from './shared/utils/config.js';
import { logger } from './shared/utils/logger.js';
import { db } from './shared/database/db.js';
import { mcpClient } from './modules/rag/mcpClient.js';
import { schedulerService } from './jobs/scheduler.js';
import { cacheService } from './shared/cache/cacheService.js';
import { mjeCacheWarmingService } from './modules/mje/mjeCacheWarmingService.js';

// Disable TLS certificate validation for corporate proxies
// process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const app = createApp();

const startServer = async () => {
    try {
        await db.connect();

        // Initialize Redis cache
        await cacheService.init();
        
        // Start scheduled jobs
        await schedulerService.start();

        app.listen(config.port, () => {
            logger.info(`Server running on port ${config.port} in ${config.env} mode`);
        });

        // Warm MJE cache in background (fire-and-forget, don't block startup)
        mjeCacheWarmingService.warmCache().catch(err => {
            logger.warn(`[Startup] Cache warming failed: ${err.message}`);
        });

        // MCP client will be initialized lazily when first MCP request is made
        logger.info('Server started successfully. MCP client will connect on first use.');
    } catch (error:any) {
        logger.error('Error starting server:', error);
        process.exit(1);
    }
}

process.on('SIGINT', async () => {
  schedulerService.stop();
    await cacheService.close();
    await mcpClient.cleanup();
    process.exit(0);
});
process.on('SIGTERM', async () => {
  schedulerService.stop();
    await cacheService.close();
    await mcpClient.cleanup();
    process.exit(0);
});


startServer();
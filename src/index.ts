import { createApp } from './app.js';
import { config } from './shared/utils/config.js';
import { logger } from './shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from './shared/database/postgres.js';
import { mcpClient } from './modules/rag/mcpClient.js';
import { schedulerService } from './jobs/scheduler.js';
import { cacheService } from './shared/cache/cacheService.js';
import { mjeCacheWarmingService } from './modules/mje/mjeCacheWarmingService.js';
import { pinHostnameToIp } from './shared/utils/localDnsOverride.js';

// Disable TLS certificate validation for corporate proxies
// process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// Local-dev-only: pin AI Search's hostname to its private endpoint IP when
// AZURE_AI_SEARCH_FAI_DNS_OVERRIDE_IP is set (unset in ACA — no-op there).
if (config.azure_ai_search_fai_dns_override_ip && config.azure_ai_search_fai_endpoint) {
    const aiSearchHostname = new URL(config.azure_ai_search_fai_endpoint).hostname;
    pinHostnameToIp(aiSearchHostname, config.azure_ai_search_fai_dns_override_ip);
    logger.info(`[Startup] Pinned ${aiSearchHostname} -> ${config.azure_ai_search_fai_dns_override_ip} (local DNS override)`);
}

const app = createApp();

const startServer = async () => {
    try {
        const postgresReadConnected = await PostgresConnection.testConnection();
        if (!postgresReadConnected) {
            throw new Error('Failed to connect to PostgreSQL Read');
        }

        const postgresWriteConnected = await PostgresWriteConnection.testConnection();
        if (!postgresWriteConnected) {
            throw new Error('Failed to connect to PostgreSQL Write');
        }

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
    await PostgresConnection.close();
    await PostgresWriteConnection.close();
    process.exit(0);
});
process.on('SIGTERM', async () => {
  schedulerService.stop();
    await cacheService.close();
    await mcpClient.cleanup();
    await PostgresConnection.close();
    await PostgresWriteConnection.close();
    process.exit(0);
});


startServer();
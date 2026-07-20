/**
 * MJE Materialized View Service
 *
 * Centralized refresh service for all MJE materialized views.
 * Used by loader scripts and scheduled jobs to keep dashboard reads fast.
 */

import { PostgresWriteConnection } from '../../shared/database/postgres.js';
import { logger } from '../../shared/utils/logger.js';
import { mjeMatviewRepository } from './mjeMatviewRepository.js';

const MATVIEW_NAMES = [
    'mv_mje_filter_options',
    'mv_mje_kpis_by_period',
    'mv_mje_region_breakdown',
    'mv_mje_region_entry_type',
    'mv_mje_entry_type_trends',
    'mv_mje_top_accounts',
    'mv_mje_dollar_threshold',
    'mv_mje_hfm_products',
    'mv_mje_departments',
    'mv_mje_user_activity',
    'mv_mje_region_day_heatmap',
    'mv_mje_cross_matrix',
    'mv_mje_user_company_trend',
] as const;

export class MjeMatService {
    private static _instance: MjeMatService | null = null;

    private constructor() {}

    static getInstance(): MjeMatService {
        if (!MjeMatService._instance) {
            MjeMatService._instance = new MjeMatService();
        }
        return MjeMatService._instance;
    }

    async refreshAll(): Promise<void> {
        const startTime = Date.now();
        logger.info('Refreshing MJE materialized views...');

        const pool = PostgresWriteConnection.getInstance();

        try {
            await pool.query('SET statement_timeout = 900000');
            await pool.query('SELECT mje_refresh_materialized_views()');

            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            logger.info(`All MJE materialized views refreshed in ${elapsed}s`);
            mjeMatviewRepository.markPopulated();
            return;
        } catch (error: any) {
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            logger.error(`Materialized view refresh failed after ${elapsed}s: ${error.message}`);
        }

        const fallback = await this.refreshFallback(pool);
        const fallbackElapsed = ((Date.now() - startTime) / 1000).toFixed(1);

        if (fallback.failed > 0) {
            mjeMatviewRepository.markUnpopulated();
            throw new Error(`Fallback refresh failed for ${fallback.failed} view(s)`);
        }

        logger.info(`Fallback refresh completed in ${fallbackElapsed}s`);
        mjeMatviewRepository.markPopulated();
    }

    private async refreshFallback(
        pool: ReturnType<typeof PostgresWriteConnection.getInstance>,
    ): Promise<{ refreshed: number; failed: number }> {
        logger.info('Attempting non-concurrent fallback refresh...');

        let refreshed = 0;
        let failed = 0;

        for (const view of MATVIEW_NAMES) {
            try {
                await pool.query(`REFRESH MATERIALIZED VIEW ${view}`);
                logger.info(`  Refreshed: ${view}`);
                refreshed++;
            } catch (err: any) {
                logger.warn(`  Failed: ${view}: ${err.message}`);
                failed++;
            }
        }

        return { refreshed, failed };
    }
}

export const mjeMatService = MjeMatService.getInstance();
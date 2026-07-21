/**
 * MJE Materialized View Refresh Script
 * Thin CLI wrapper around the module-level mjeMatService.
 *
 * Usage:
 *   npm run mje:refresh-views
 */

import { logger } from '../shared/utils/logger.js';
import { mjeMatService } from '../modules/mje/mjeMatService.js';

// Backward-compatible export for any legacy imports.
export const mjeMatviewRefreshService = mjeMatService

// Allow direct execution: node build/scripts/refreshMJEViews.js
if (process.argv[1]?.includes('refreshMJEViews')) {
    mjeMatService.refreshAll()
        .then(() => process.exit(0))
        .catch((err) => {
            logger.error(`Refresh script failed: ${err.message}`);
            process.exit(1);
        });
}

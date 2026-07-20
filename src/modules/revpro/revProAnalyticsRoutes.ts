/**
 * RevPro-GL Analytics Routes
 * Dedicated API endpoints for the RevPro-GL reconciliation analytics dashboard.
 * All endpoints require authentication + dashboard:revpro permission.
 */

import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';
import { revProAnalyticsController } from './revProAnalyticsController.js';

// All routes require authentication + dashboard:revpro permission
export const revProAnalyticsRouter = createFeatureRouter('dashboard', 'revpro');

// Filter options for dropdown menus
revProAnalyticsRouter.get('/filters', revProAnalyticsController.getFilterOptions.bind(revProAnalyticsController));

// KPI summary
revProAnalyticsRouter.get('/kpis', revProAnalyticsController.getKPIs.bind(revProAnalyticsController));

// Status analysis
revProAnalyticsRouter.get('/status-distribution', revProAnalyticsController.getStatusDistribution.bind(revProAnalyticsController));
revProAnalyticsRouter.get('/status-by-region', revProAnalyticsController.getStatusByRegion.bind(revProAnalyticsController));
revProAnalyticsRouter.get('/status-trends', revProAnalyticsController.getStatusTrends.bind(revProAnalyticsController));

// Amount analysis
revProAnalyticsRouter.get('/amount-by-region', revProAnalyticsController.getAmountByRegion.bind(revProAnalyticsController));
revProAnalyticsRouter.get('/amount-by-status', revProAnalyticsController.getAmountByStatus.bind(revProAnalyticsController));
revProAnalyticsRouter.get('/balance-variance-by-region', revProAnalyticsController.getBalanceVarianceByRegion.bind(revProAnalyticsController));

// Drilldown raw data (paginated)
revProAnalyticsRouter.get('/drilldown', revProAnalyticsController.getDrilldownData.bind(revProAnalyticsController));

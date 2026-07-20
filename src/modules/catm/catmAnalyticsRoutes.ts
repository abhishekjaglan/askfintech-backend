/**
 * CATM Analytics Routes
 * API endpoints for the CATM Oracle ERP analytics dashboard.
 * All endpoints require authentication.
 */

import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';
import { catmAnalyticsController } from './catmAnalyticsController.js';

// All routes require authentication + dashboard:mje permission (CATM falls under MJE dashboard)
export const catmAnalyticsRouter = createFeatureRouter('dashboard', 'mje');

// Filter options for dropdown menus
catmAnalyticsRouter.get('/filters', catmAnalyticsController.getFilterOptions.bind(catmAnalyticsController));

// KPI summary + period breakdown
catmAnalyticsRouter.get('/kpis', catmAnalyticsController.getKPIs.bind(catmAnalyticsController));

// Source breakdown (by JE Source)
catmAnalyticsRouter.get('/source-breakdown', catmAnalyticsController.getSourceBreakdown.bind(catmAnalyticsController));

// Segment breakdown (by Segment1 or Segment3)
catmAnalyticsRouter.get('/segment-breakdown', catmAnalyticsController.getSegmentBreakdown.bind(catmAnalyticsController));

// User activity (with employee hierarchy)
catmAnalyticsRouter.get('/user-activity', catmAnalyticsController.getUserActivity.bind(catmAnalyticsController));

// User trends over time
catmAnalyticsRouter.get('/user-trends', catmAnalyticsController.getUserTrends.bind(catmAnalyticsController));

// HR department breakdown
catmAnalyticsRouter.get('/hr-department-breakdown', catmAnalyticsController.getHRDepartmentBreakdown.bind(catmAnalyticsController));

// Entry type trends (account type over time)
catmAnalyticsRouter.get('/entry-type-trends', catmAnalyticsController.getEntryTypeTrends.bind(catmAnalyticsController));

// Ledger trends over time
catmAnalyticsRouter.get('/ledger-trends', catmAnalyticsController.getLedgerTrends.bind(catmAnalyticsController));

// Account types breakdown
catmAnalyticsRouter.get('/account-types', catmAnalyticsController.getAccountTypes.bind(catmAnalyticsController));

// Ledger breakdown
catmAnalyticsRouter.get('/ledger-breakdown', catmAnalyticsController.getLedgerBreakdown.bind(catmAnalyticsController));

// Last data refresh timestamp
catmAnalyticsRouter.get('/last-refresh', catmAnalyticsController.getLastRefresh.bind(catmAnalyticsController));

// export default catmAnalyticsRouter;

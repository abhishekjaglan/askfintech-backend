/**
 * MJE Analytics Routes
 * Dedicated API endpoints for the MJE analytics dashboard.
 * All endpoints require authentication.
 */

import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';
import { mjeAnalyticsController } from './mjeAnalyticsController.js';

// All routes require authentication + dashboard:mje permission
export const mjeAnalyticsRouter = createFeatureRouter('dashboard', 'mje');

// Filter options for dropdown menus
mjeAnalyticsRouter.get('/filters', mjeAnalyticsController.getFilterOptions.bind(mjeAnalyticsController));

// KPI summary + period breakdown
mjeAnalyticsRouter.get('/kpis', mjeAnalyticsController.getKPIs.bind(mjeAnalyticsController));

// Account-level analysis
mjeAnalyticsRouter.get('/top-accounts', mjeAnalyticsController.getTopAccounts.bind(mjeAnalyticsController));
mjeAnalyticsRouter.get('/account-trends', mjeAnalyticsController.getAccountTrends.bind(mjeAnalyticsController));

// Region analysis
mjeAnalyticsRouter.get('/region-breakdown', mjeAnalyticsController.getRegionBreakdown.bind(mjeAnalyticsController));
mjeAnalyticsRouter.get('/reclass-bucket-classification', mjeAnalyticsController.getMJEReclassBucketClassification.bind(mjeAnalyticsController));

// User (QuicklookID) analysis
mjeAnalyticsRouter.get('/user-activity', mjeAnalyticsController.getUserActivity.bind(mjeAnalyticsController));
mjeAnalyticsRouter.get('/user-trends', mjeAnalyticsController.getUserTrends.bind(mjeAnalyticsController));

// HR Department breakdown (grouped by hr_department from employee_hierarchy)
mjeAnalyticsRouter.get('/hr-department-breakdown', mjeAnalyticsController.getHRDepartmentBreakdown.bind(mjeAnalyticsController));

// Drilldown raw data (paginated)
mjeAnalyticsRouter.get('/drilldown', mjeAnalyticsController.getDrilldownData.bind(mjeAnalyticsController));

// Entry type trends over time
mjeAnalyticsRouter.get('/entry-type-trends', mjeAnalyticsController.getEntryTypeTrends.bind(mjeAnalyticsController));

// Region × Day trends (heatmap: # of JE by region by day)
mjeAnalyticsRouter.get('/region-day-trends', mjeAnalyticsController.getRegionDayTrends.bind(mjeAnalyticsController));

// HFM product revenue breakdown
mjeAnalyticsRouter.get('/hfm-products', mjeAnalyticsController.getHFMProducts.bind(mjeAnalyticsController));

// Currency distribution
mjeAnalyticsRouter.get('/currency-distribution', mjeAnalyticsController.getCurrencyDistribution.bind(mjeAnalyticsController));

// Cross-attribute matrix (dynamic pivot)
mjeAnalyticsRouter.get('/matrix', mjeAnalyticsController.getMatrix.bind(mjeAnalyticsController));

// Department breakdown (Dept Level 5)
mjeAnalyticsRouter.get('/departments', mjeAnalyticsController.getDepartmentBreakdown.bind(mjeAnalyticsController));

// User × Company trend over time
mjeAnalyticsRouter.get('/user-company-trends', mjeAnalyticsController.getUserCompanyTrend.bind(mjeAnalyticsController));

// Dollar threshold buckets by region
mjeAnalyticsRouter.get('/dollar-thresholds', mjeAnalyticsController.getDollarThresholdByRegion.bind(mjeAnalyticsController));

// Dollar threshold buckets by company (with approver counts)
mjeAnalyticsRouter.get('/threshold-company', mjeAnalyticsController.getThresholdByCompany.bind(mjeAnalyticsController));
mjeAnalyticsRouter.get('/threshold-company/buckets', mjeAnalyticsController.getThresholdCompanyBuckets.bind(mjeAnalyticsController));

// Dollar threshold buckets by region (with approver counts)
mjeAnalyticsRouter.get('/threshold-region', mjeAnalyticsController.getThresholdByRegion.bind(mjeAnalyticsController));
mjeAnalyticsRouter.get('/threshold-region/buckets', mjeAnalyticsController.getThresholdRegionBuckets.bind(mjeAnalyticsController));

// Last data refresh timestamp
mjeAnalyticsRouter.get('/last-refresh', mjeAnalyticsController.getLastRefresh.bind(mjeAnalyticsController));

// export default mjeAnalyticsRouter;

/**
 * ATR Analytics Routes
 * Express routes for the ATR (Account Reconciliation) analytics dashboard.
 * 
 * All routes require authentication via authMiddleware.
 * Mounted at /atr in route.ts
 */

import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';
import { atrAnalyticsController } from './atrAnalyticsController.js';

// All routes require authentication + dashboard:atr permission
export const atrAnalyticsRouter = createFeatureRouter('dashboard', 'atr');

// =============================================================================
// FILTER OPTIONS
// =============================================================================

atrAnalyticsRouter.get('/filters', atrAnalyticsController.getFilterOptions.bind(atrAnalyticsController));

// =============================================================================
// TAB 1: CURRENT STATUS (ATR2)
// =============================================================================

atrAnalyticsRouter.get('/kpis/current', atrAnalyticsController.getKPIsCurrent.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/status-by-org-unit', atrAnalyticsController.getStatusByOrgUnit.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/status-by-region', atrAnalyticsController.getStatusByRegion.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/pct-closed', atrAnalyticsController.getPctClosed.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/balance-by-org-unit', atrAnalyticsController.getBalanceByOrgUnit.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/balance-by-region', atrAnalyticsController.getBalanceByRegion.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/reconciling-value', atrAnalyticsController.getReconcilingValue.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/open-queue', atrAnalyticsController.getOpenQueue.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/rejections', atrAnalyticsController.getRejections.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/rejections-by-org-unit', atrAnalyticsController.getRejectionsByOrgUnit.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/rejections-by-region', atrAnalyticsController.getRejectionsByRegion.bind(atrAnalyticsController));

// =============================================================================
// TAB 2: AGING & ITEMS (ATR4)
// =============================================================================

atrAnalyticsRouter.get('/kpis/items', atrAnalyticsController.getKPIsItems.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/aging-count', atrAnalyticsController.getAgingCount.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/aging-amount', atrAnalyticsController.getAgingAmount.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/items-by-region', atrAnalyticsController.getItemsByRegion.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/items-by-org-unit', atrAnalyticsController.getItemsByOrgUnit.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/items-by-amount', atrAnalyticsController.getItemsByAmount.bind(atrAnalyticsController));

// =============================================================================
// TAB 3: HISTORICAL OVERVIEW (ATR2)
// =============================================================================

atrAnalyticsRouter.get('/kpis/historical', atrAnalyticsController.getKPIsHistorical.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/recons-by-region', atrAnalyticsController.getReconsByRegion.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/late-by-region', atrAnalyticsController.getLateByRegion.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/aging-trends', atrAnalyticsController.getAgingTrends.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/late-by-days', atrAnalyticsController.getLateByDays.bind(atrAnalyticsController));

// =============================================================================
// TAB 4: REC ITEMS & REJECTIONS (ATR4 + ATR2)
// =============================================================================

atrAnalyticsRouter.get('/kpis/rec-items', atrAnalyticsController.getRecItemsKPIs.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/rec-items-by-region', atrAnalyticsController.getRecItemsByRegion.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/rejections-trend', atrAnalyticsController.getRejectionsTrend.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/late-prepared', atrAnalyticsController.getLatePrepared.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/historical/late-reviewed', atrAnalyticsController.getLateReviewed.bind(atrAnalyticsController));

// =============================================================================
// DRILLDOWN
// =============================================================================

atrAnalyticsRouter.get('/drilldown/atr2', atrAnalyticsController.getDrilldownATR2.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/drilldown/atr4', atrAnalyticsController.getDrilldownATR4.bind(atrAnalyticsController));

// =============================================================================
// KEY CALLOUTS (December 2025 Benchmark)
// =============================================================================

atrAnalyticsRouter.get('/key-callouts', atrAnalyticsController.getKeyCallouts.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/key-callouts/historical', atrAnalyticsController.getKeyCalloutsHistorical.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/key-callouts/target-progress', atrAnalyticsController.getKPITargetProgress.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/key-callouts/snapshots', atrAnalyticsController.listKeyCalloutsSnapshots.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/key-callouts/snapshot', atrAnalyticsController.getKeyCalloutsSnapshotByDate.bind(atrAnalyticsController));
atrAnalyticsRouter.post('/key-callouts/snapshot', atrAnalyticsController.createKeyCalloutsSnapshot.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/items-by-region-amount', atrAnalyticsController.getItemsByRegionAmount.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/aging-region-summary', atrAnalyticsController.getAgingRegionSummary.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/aging-amount-trend', atrAnalyticsController.getAgingAmountTrendAnalysis.bind(atrAnalyticsController));
atrAnalyticsRouter.get('/snapshot-schedule', atrAnalyticsController.getSnapshotSchedule.bind(atrAnalyticsController));

// =============================================================================
// CACHE MANAGEMENT (admin only in production)
// =============================================================================

atrAnalyticsRouter.post('/cache/invalidate', atrAnalyticsController.invalidateCache.bind(atrAnalyticsController));

// export default atrAnalyticsRouter;

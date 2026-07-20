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
const router = createFeatureRouter('dashboard', 'atr');

// =============================================================================
// FILTER OPTIONS
// =============================================================================

router.get('/filters', atrAnalyticsController.getFilterOptions.bind(atrAnalyticsController));

// =============================================================================
// TAB 1: CURRENT STATUS (ATR2)
// =============================================================================

router.get('/kpis/current', atrAnalyticsController.getKPIsCurrent.bind(atrAnalyticsController));
router.get('/status-by-org-unit', atrAnalyticsController.getStatusByOrgUnit.bind(atrAnalyticsController));
router.get('/status-by-region', atrAnalyticsController.getStatusByRegion.bind(atrAnalyticsController));
router.get('/pct-closed', atrAnalyticsController.getPctClosed.bind(atrAnalyticsController));
router.get('/balance-by-org-unit', atrAnalyticsController.getBalanceByOrgUnit.bind(atrAnalyticsController));
router.get('/balance-by-region', atrAnalyticsController.getBalanceByRegion.bind(atrAnalyticsController));
router.get('/reconciling-value', atrAnalyticsController.getReconcilingValue.bind(atrAnalyticsController));
router.get('/open-queue', atrAnalyticsController.getOpenQueue.bind(atrAnalyticsController));
router.get('/rejections', atrAnalyticsController.getRejections.bind(atrAnalyticsController));
router.get('/rejections-by-org-unit', atrAnalyticsController.getRejectionsByOrgUnit.bind(atrAnalyticsController));
router.get('/rejections-by-region', atrAnalyticsController.getRejectionsByRegion.bind(atrAnalyticsController));

// =============================================================================
// TAB 2: AGING & ITEMS (ATR4)
// =============================================================================

router.get('/kpis/items', atrAnalyticsController.getKPIsItems.bind(atrAnalyticsController));
router.get('/aging-count', atrAnalyticsController.getAgingCount.bind(atrAnalyticsController));
router.get('/aging-amount', atrAnalyticsController.getAgingAmount.bind(atrAnalyticsController));
router.get('/items-by-region', atrAnalyticsController.getItemsByRegion.bind(atrAnalyticsController));
router.get('/items-by-org-unit', atrAnalyticsController.getItemsByOrgUnit.bind(atrAnalyticsController));
router.get('/items-by-amount', atrAnalyticsController.getItemsByAmount.bind(atrAnalyticsController));

// =============================================================================
// TAB 3: HISTORICAL OVERVIEW (ATR2)
// =============================================================================

router.get('/kpis/historical', atrAnalyticsController.getKPIsHistorical.bind(atrAnalyticsController));
router.get('/historical/recons-by-region', atrAnalyticsController.getReconsByRegion.bind(atrAnalyticsController));
router.get('/historical/late-by-region', atrAnalyticsController.getLateByRegion.bind(atrAnalyticsController));
router.get('/historical/aging-trends', atrAnalyticsController.getAgingTrends.bind(atrAnalyticsController));
router.get('/historical/late-by-days', atrAnalyticsController.getLateByDays.bind(atrAnalyticsController));

// =============================================================================
// TAB 4: REC ITEMS & REJECTIONS (ATR4 + ATR2)
// =============================================================================

router.get('/kpis/rec-items', atrAnalyticsController.getRecItemsKPIs.bind(atrAnalyticsController));
router.get('/historical/rec-items-by-region', atrAnalyticsController.getRecItemsByRegion.bind(atrAnalyticsController));
router.get('/historical/rejections-trend', atrAnalyticsController.getRejectionsTrend.bind(atrAnalyticsController));
router.get('/historical/late-prepared', atrAnalyticsController.getLatePrepared.bind(atrAnalyticsController));
router.get('/historical/late-reviewed', atrAnalyticsController.getLateReviewed.bind(atrAnalyticsController));

// =============================================================================
// DRILLDOWN
// =============================================================================

router.get('/drilldown/atr2', atrAnalyticsController.getDrilldownATR2.bind(atrAnalyticsController));
router.get('/drilldown/atr4', atrAnalyticsController.getDrilldownATR4.bind(atrAnalyticsController));

// =============================================================================
// KEY CALLOUTS (December 2025 Benchmark)
// =============================================================================

router.get('/key-callouts', atrAnalyticsController.getKeyCallouts.bind(atrAnalyticsController));
router.get('/key-callouts/historical', atrAnalyticsController.getKeyCalloutsHistorical.bind(atrAnalyticsController));
router.get('/key-callouts/target-progress', atrAnalyticsController.getKPITargetProgress.bind(atrAnalyticsController));
router.get('/key-callouts/snapshots', atrAnalyticsController.listKeyCalloutsSnapshots.bind(atrAnalyticsController));
router.get('/key-callouts/snapshot', atrAnalyticsController.getKeyCalloutsSnapshotByDate.bind(atrAnalyticsController));
router.post('/key-callouts/snapshot', atrAnalyticsController.createKeyCalloutsSnapshot.bind(atrAnalyticsController));
router.get('/items-by-region-amount', atrAnalyticsController.getItemsByRegionAmount.bind(atrAnalyticsController));
router.get('/aging-region-summary', atrAnalyticsController.getAgingRegionSummary.bind(atrAnalyticsController));
router.get('/snapshot-schedule', atrAnalyticsController.getSnapshotSchedule.bind(atrAnalyticsController));

// =============================================================================
// CACHE MANAGEMENT (admin only in production)
// =============================================================================

router.post('/cache/invalidate', atrAnalyticsController.invalidateCache.bind(atrAnalyticsController));

export default router;

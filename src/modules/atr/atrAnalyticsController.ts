/**
 * ATR Analytics Controller
 * Handles HTTP requests for the ATR (Account Reconciliation) analytics dashboard endpoints.
 */

import type { Request, Response } from 'express';
import { atrAnalyticsService } from './atrAnalyticsService.js';
import type { ATRFilters } from './atrTypes.js';
import { logger } from '../../shared/utils/logger.js';

// =============================================================================
// ATR Analytics Controller Class
// =============================================================================

export class ATRAnalyticsController {
  private readonly atrAnalytics = atrAnalyticsService;

  // ===========================================================================
  // FILTER OPTIONS
  // ===========================================================================

  public async getFilterOptions(req: Request, res: Response): Promise<void> {
    try {
      const data = await this.atrAnalytics.getATRFilterOptions();
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getFilterOptions error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  // ===========================================================================
  // TAB 1: CURRENT STATUS (ATR2)
  // ===========================================================================

  public async getKPIsCurrent(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getATR2KPIs(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getKPIsCurrent error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getStatusByOrgUnit(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getStatusByOrgUnit(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getStatusByOrgUnit error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getStatusByRegion(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getStatusByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getStatusByRegion error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getPctClosed(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getPctReconciliationsClosed(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getPctClosed error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getReconcilingValue(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getReconcilingItemsValue(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getReconcilingValue error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getOpenQueue(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const limit = Math.min(parseInt(req.query.limit as string) || 15, 50);
      const data = await this.atrAnalytics.getOpenQueue(filters, limit);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getOpenQueue error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getRejections(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getRejectionBreakdown(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getRejections error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  // ===========================================================================
  // TAB 2: AGING & ITEMS (ATR4)
  // ===========================================================================

  public async getKPIsItems(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getATR4KPIs(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getKPIsItems error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getAgingCount(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getAgingByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getAgingCount error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getAgingAmount(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getAgingAmountByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getAgingAmount error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  // ===========================================================================
  // TAB 3: HISTORICAL OVERVIEW (ATR2)
  // ===========================================================================

  public async getKPIsHistorical(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getHistoricalKPIs(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getKPIsHistorical error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getReconsByRegion(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getTotalReconsByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getReconsByRegion error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getLateByRegion(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getLateReconsByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getLateByRegion error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getAgingTrends(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getAgingTrends(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getAgingTrends error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getLateByDays(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getLateByDaysLate(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getLateByDays error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  // ===========================================================================
  // TAB 4: REC ITEMS & REJECTIONS (ATR4 + ATR2)
  // ===========================================================================

  public async getRecItemsKPIs(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getRecItemsKPIs(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getRecItemsKPIs error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getRecItemsByRegion(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getRecItemsByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getRecItemsByRegion error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getRejectionsTrend(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getRejectionsTrend(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getRejectionsTrend error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getLatePrepared(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getLatePreparedByDays(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getLatePrepared error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getLateReviewed(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getLateReviewedByDays(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getLateReviewed error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  // ===========================================================================
  // DRILLDOWN
  // ===========================================================================

  public async getBalanceByOrgUnit(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getBalanceByOrgUnit(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getBalanceByOrgUnit error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getBalanceByRegion(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getBalanceByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getBalanceByRegion error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getRejectionsByOrgUnit(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getRejectionsByOrgUnit(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getRejectionsByOrgUnit error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getRejectionsByRegion(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getRejectionsByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getRejectionsByRegion error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getItemsByRegion(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getItemsByRegion(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getItemsByRegion error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getItemsByOrgUnit(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getItemsByOrgUnit(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getItemsByOrgUnit error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getItemsByAmount(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getItemsByAmount(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getItemsByAmount error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getDrilldownATR2(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const cursor = req.query.cursor ? parseInt(req.query.cursor as string, 10) : undefined;
      const limit = Math.min(parseInt(req.query.limit as string) || 1000, 100000);
      const data = await this.atrAnalytics.getDrilldownATR2(filters, cursor, limit);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getDrilldownATR2 error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getDrilldownATR4(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const cursor = req.query.cursor ? parseInt(req.query.cursor as string, 10) : undefined;
      const limit = Math.min(parseInt(req.query.limit as string) || 1000, 100000);
      const data = await this.atrAnalytics.getDrilldownATR4(filters, cursor, limit);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getDrilldownATR4 error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  // ===========================================================================
  // KEY CALLOUTS
  // ===========================================================================

  public async getKeyCallouts(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const comparePeriod = req.query.comparePeriod as string | undefined;
      const data = await this.atrAnalytics.getKeyCalloutsData(filters, comparePeriod);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getKeyCallouts error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getKeyCalloutsHistorical(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getKeyCalloutsHistorical(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getKeyCalloutsHistorical error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getKPITargetProgress(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const comparePeriod = req.query.comparePeriod as string | undefined;
      const data = await this.atrAnalytics.getKPITargetProgress(filters, comparePeriod);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getKPITargetProgress error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getItemsByRegionAmount(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const comparePeriod = req.query.comparePeriod as string | undefined;
      const data = await this.atrAnalytics.getItemsByRegionAmount(filters, comparePeriod);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getItemsByRegionAmount error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getAgingRegionSummary(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const comparePeriod = req.query.comparePeriod as string | undefined;
      const data = await this.atrAnalytics.getAgingRegionSummary(filters, comparePeriod);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getAgingRegionSummary error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getAgingAmountTrendAnalysis(req: Request, res: Response): Promise<void> {
    try {
      const filters = this.parseATRFilters(req.query);
      const data = await this.atrAnalytics.getAgingAmountTrendAnalysis(filters);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getAgingAmountTrendAnalysis error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async createKeyCalloutsSnapshot(req: Request, res: Response): Promise<void> {
    try {
      const body = req.body as {
        filters?: ATRFilters;
        snapshotDate?: string;
        comparePeriod?: string | number;
        title?: string;
      };

      const filters = body?.filters ?? this.parseATRFilters(req.query);
      const snapshotDate = body?.snapshotDate;
      if (!snapshotDate) {
        res.status(400).json({ success: false, message: 'snapshotDate is required (YYYY-MM-DD)' });
        return;
      }

      const comparePeriod = body?.comparePeriod !== undefined
        ? String(body.comparePeriod)
        : (req.query.comparePeriod as string | undefined);

      const title = body?.title?.trim() || undefined;
      const userId = req.user?.userId;
      const userEmail = req.user?.email;

      if (!userId) {
        res.status(401).json({ success: false, message: 'User not authenticated' });
        return;
      }

      const data = await this.atrAnalytics.createKeyCalloutsSnapshot(
        filters,
        snapshotDate,
        comparePeriod,
        title,
        'manual',
        userId,
        userEmail,
      );
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] createKeyCalloutsSnapshot error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async listKeyCalloutsSnapshots(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        res.status(401).json({ success: false, message: 'User not authenticated' });
        return;
      }
      const data = await this.atrAnalytics.listKeyCalloutsSnapshots(userId);
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] listKeyCalloutsSnapshots error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  public async getKeyCalloutsSnapshotByDate(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        res.status(401).json({ success: false, message: 'User not authenticated' });
        return;
      }

      const snapshotIdRaw = req.query.snapshotId as string | undefined;
      const snapshotDate = req.query.snapshotDate as string | undefined;
      if (!snapshotIdRaw && !snapshotDate) {
        res.status(400).json({ success: false, message: 'snapshotId or snapshotDate is required' });
        return;
      }

      let data = null;
      if (snapshotIdRaw) {
        const snapshotId = Number(snapshotIdRaw);
        if (!Number.isFinite(snapshotId) || snapshotId <= 0) {
          res.status(400).json({ success: false, message: 'snapshotId must be a positive integer' });
          return;
        }
        data = await this.atrAnalytics.getKeyCalloutsSnapshotById(snapshotId, userId);
      } else if (snapshotDate) {
        data = await this.atrAnalytics.getKeyCalloutsSnapshotByDate(snapshotDate, userId);
      }

      if (!data) {
        res.status(404).json({ success: false, message: 'Snapshot not found' });
        return;
      }
      res.json({ success: true, data });
    } catch (error: any) {
      logger.error(`[ATR Analytics] getKeyCalloutsSnapshotByDate error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

      /**
 * Parse ATR filters from query params.
 * Multi-select values are passed as comma-separated strings.
 */
  private parseATRFilters(query: Record<string, any>): ATRFilters {
    const filters: ATRFilters = {};

    // Period
    if (query.period) filters.period = query.period as string;

    // Source
    if (query.source) filters.source = query.source as 'NCR' | 'CATM';

    // Location & Organization
    if (query.region) filters.region = query.region as string;
    if (query.orgUnit) filters.orgUnit = query.orgUnit as string;
    if (query.department) filters.department = query.department as string;

    // Status
    if (query.status) filters.status = query.status as string;
    if (query.statusDetailed) filters.statusDetailed = query.statusDetailed as string;
    if (query.riskRating) filters.riskRating = query.riskRating as string;
    if (query.rejectionStatus) filters.rejectionStatus = query.rejectionStatus as string;
    if (query.overdueStatus) filters.overdueStatus = query.overdueStatus as string;

    // Account identifiers
    if (query.ledger) filters.ledger = query.ledger as string;
    if (query.company) filters.company = query.company as string;
    if (query.accountId) filters.accountId = query.accountId as string;

    // People
    if (query.preparer) filters.preparer = query.preparer as string;
    if (query.reviewer1) filters.reviewer1 = query.reviewer1 as string;
    if (query.reviewer2) filters.reviewer2 = query.reviewer2 as string;

    // ATR4 specific
    if (query.accountType) filters.accountType = query.accountType as string;
    if (query.itemType) filters.itemType = query.itemType as string;
    if (query.impact) filters.impact = query.impact as string;
    if (query.reconcilingItemType) filters.reconcilingItemType = query.reconcilingItemType as string;

    // Derived
    if (query.valueThreshold) filters.valueThreshold = query.valueThreshold as string;
    if (query.frequency) filters.frequency = query.frequency as string;
    if (query.agingBracket || query.aging_bucket || query.agingBucket) {
      filters.agingBracket = (query.agingBracket || query.aging_bucket || query.agingBucket) as string;
    }
    if (query.excludeReconcilingItemType) filters.excludeReconcilingItemType = query.excludeReconcilingItemType as string;

    return filters;
  }

  // ===========================================================================
  // CACHE MANAGEMENT
  // ===========================================================================

  public async invalidateCache(req: Request, res: Response): Promise<void> {
    try {
      await this.atrAnalytics.invalidateATRQueryCache();
      res.json({ success: true, message: 'ATR cache invalidated' });
    } catch (error: any) {
      logger.error(`[ATR Analytics] invalidateCache error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }

  // ===========================================================================
  // SNAPSHOT SCHEDULE
  // ===========================================================================

  public async getSnapshotSchedule(req: Request, res: Response): Promise<void> {
    try {
      const { cronScheduleService } = await import('../scheduler/cronScheduleService.js');
      const defaultTimezone = 'America/New_York';

      const info = await cronScheduleService.getSnapshotScheduleInfo();
      const timezone = info?.timezone || defaultTimezone;

      // Prefer explicit DB schedule whenever it exists so UI reflects the
      // configured run date for both planner and manual/hotfix schedules.
      const hasDbSchedule = info?.is_enabled && info?.next_run_at;
      if (hasDbSchedule && info?.next_run_at) {
        const dbRunAt = new Date(info.next_run_at);
        if (!Number.isNaN(dbRunAt.getTime())) {
          const scheduleYear = dbRunAt.getFullYear();
          const scheduleMonth = String(dbRunAt.getMonth() + 1).padStart(2, '0');
          const scheduleDay = String(dbRunAt.getDate()).padStart(2, '0');

          res.json({
            success: true,
            data: {
              next_run_at: dbRunAt.toISOString(),
              business_date: `${scheduleYear}-${scheduleMonth}-${scheduleDay}`,
              source: 'scheduled',
              timezone,
            },
          });
          return;
        }
      }

      // Default: use computed business-day result for display.
      const nextRunAt = cronScheduleService.computeNextSnapshotRunAt(timezone);
      const businessDate = cronScheduleService.computeNextSnapshotBusinessDate(timezone);
      if (nextRunAt) {
        res.json({
          success: true,
          data: {
            next_run_at: nextRunAt.toISOString(),
            business_date: businessDate,
            source: 'computed',
            timezone,
          },
        });
      } else {
        res.json({
          success: true,
          data: {
            next_run_at: null,
            business_date: null,
            source: 'unknown',
            timezone,
          },
        });
      }
    } catch (error: any) {
      logger.error(`[ATR Analytics] getSnapshotSchedule error: ${error.message}`);
      res.status(500).json({ success: false, message: error.message });
    }
  }
}

// =============================================================================
// Singleton Export
// =============================================================================

export const atrAnalyticsController = new ATRAnalyticsController();

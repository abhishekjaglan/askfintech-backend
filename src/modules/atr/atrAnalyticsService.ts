/**
 * ATR Analytics Service
 * Thin facade over ATRRepository for ATR (Account Reconciliation) analytics dashboard.
 *
 * All SQL logic lives in ATRRepository. This service delegates to the repository
 * and provides the public API for controllers/routes.
 */

import { atrRepository, ATRRepository } from './atrRepository.js';
import { logger } from '../../shared/utils/logger.js';
import type {
  ATRFilters,
  ATR2KPISummary,
  ATR4KPISummary,
  HistoricalKPISummary,
  RecItemsKPISummary,
  StatusByDimensionRow,
  PctClosedRow,
  ReconcilingValueRow,
  OpenQueueRow,
  RejectionBucketRow,
  AgingCountRow,
  AgingAmountRow,
  TrendDataRow,
  AgingTrendRow,
  DaysLateBucketRow,
  ATR2DrilldownRow,
  ATR4DrilldownRow,
  DrilldownResult,
  ATRFilterOptions,
  StatusCount,
  StatusValue,
  BalanceRow,
  RejectionRow,
  ItemsByDimensionRow,
  KeyCalloutsData,
  KeyCalloutsHistoricalRow,
  KPITargetProgress,
  ItemsByRegionAmountRow,
  AgingRegionSummaryRow,
  AgingAmountTrendResponse,
  KeyCalloutsSnapshotSummary,
  KeyCalloutsSnapshotRecord,
} from './atrTypes.js';

/**
 * ATRAnalyticsService - Thin delegate to ATRRepository.
 * Singleton exported as `atrAnalyticsService`.
 */
export class ATRAnalyticsService {
  constructor(private readonly repo: ATRRepository = atrRepository) {}

  public async invalidateATRQueryCache(): Promise<void> {
    await this.repo.invalidateATRQueryCache();
    logger.info('[ATR] Query result cache cleared');
  }

  public async getATRFilterOptions(): Promise<ATRFilterOptions> {
    return this.repo.getATRFilterOptions();
  }

  public async getATR2KPIs(filters: ATRFilters): Promise<ATR2KPISummary> {
    return this.repo.getATR2KPIs(filters);
  }

  public async getStatusByOrgUnit(filters: ATRFilters): Promise<StatusByDimensionRow[]> {
    return this.repo.getStatusByOrgUnit(filters);
  }

  public async getStatusByRegion(filters: ATRFilters): Promise<StatusByDimensionRow[]> {
    return this.repo.getStatusByRegion(filters);
  }

  public async getPctReconciliationsClosed(filters: ATRFilters): Promise<PctClosedRow[]> {
    return this.repo.getPctReconciliationsClosed(filters);
  }

  public async getReconcilingItemsValue(filters: ATRFilters): Promise<ReconcilingValueRow[]> {
    return this.repo.getReconcilingItemsValue(filters);
  }

  public async getOpenQueue(filters: ATRFilters, limit = 15): Promise<OpenQueueRow[]> {
    return this.repo.getOpenQueue(filters, limit);
  }

  public async getRejectionBreakdown(filters: ATRFilters): Promise<RejectionBucketRow[]> {
    return this.repo.getRejectionBreakdown(filters);
  }

  public async getATR4KPIs(filters: ATRFilters): Promise<ATR4KPISummary> {
    return this.repo.getATR4KPIs(filters);
  }

  public async getAgingByRegion(filters: ATRFilters): Promise<AgingCountRow[]> {
    return this.repo.getAgingByRegion(filters);
  }

  public async getAgingAmountByRegion(filters: ATRFilters): Promise<AgingAmountRow[]> {
    return this.repo.getAgingAmountByRegion(filters);
  }

  public async getHistoricalKPIs(filters: ATRFilters): Promise<HistoricalKPISummary> {
    return this.repo.getHistoricalKPIs(filters);
  }

  public async getTotalReconsByRegion(filters: ATRFilters): Promise<TrendDataRow[]> {
    return this.repo.getTotalReconsByRegion(filters);
  }

  public async getLateReconsByRegion(filters: ATRFilters): Promise<TrendDataRow[]> {
    return this.repo.getLateReconsByRegion(filters);
  }

  public async getAgingTrends(filters: ATRFilters): Promise<AgingTrendRow[]> {
    return this.repo.getAgingTrends(filters);
  }

  public async getLateByDaysLate(filters: ATRFilters): Promise<DaysLateBucketRow[]> {
    return this.repo.getLateByDaysLate(filters);
  }

  public async getRecItemsKPIs(filters: ATRFilters): Promise<RecItemsKPISummary> {
    return this.repo.getRecItemsKPIs(filters);
  }

  public async getRecItemsByRegion(filters: ATRFilters): Promise<TrendDataRow[]> {
    return this.repo.getRecItemsByRegion(filters);
  }

  public async getRejectionsTrend(filters: ATRFilters): Promise<TrendDataRow[]> {
    return this.repo.getRejectionsTrend(filters);
  }

  public async getLatePreparedByDays(filters: ATRFilters): Promise<DaysLateBucketRow[]> {
    return this.repo.getLatePreparedByDays(filters);
  }

  public async getLateReviewedByDays(filters: ATRFilters): Promise<DaysLateBucketRow[]> {
    return this.repo.getLateReviewedByDays(filters);
  }

  public async getBalanceByOrgUnit(filters: ATRFilters): Promise<BalanceRow[]> {
    return this.repo.getBalanceByOrgUnit(filters);
  }

  public async getBalanceByRegion(filters: ATRFilters): Promise<BalanceRow[]> {
    return this.repo.getBalanceByRegion(filters);
  }

  public async getRejectionsByOrgUnit(filters: ATRFilters): Promise<RejectionRow[]> {
    return this.repo.getRejectionsByOrgUnit(filters);
  }

  public async getRejectionsByRegion(filters: ATRFilters): Promise<RejectionRow[]> {
    return this.repo.getRejectionsByRegion(filters);
  }

  public async getItemsByRegion(filters: ATRFilters): Promise<ItemsByDimensionRow[]> {
    return this.repo.getItemsByRegion(filters);
  }

  public async getItemsByOrgUnit(filters: ATRFilters): Promise<ItemsByDimensionRow[]> {
    return this.repo.getItemsByOrgUnit(filters);
  }

  public async getItemsByAmount(filters: ATRFilters): Promise<ItemsByDimensionRow[]> {
    return this.repo.getItemsByAmount(filters);
  }

  public async getDrilldownATR2(
    filters: ATRFilters,
    cursor?: number,
    limit: number = 1000,
  ): Promise<DrilldownResult<ATR2DrilldownRow>> {
    return this.repo.getDrilldownATR2(filters, cursor, limit);
  }

  public async getDrilldownATR4(
    filters: ATRFilters,
    cursor?: number,
    limit: number = 1000,
  ): Promise<DrilldownResult<ATR4DrilldownRow>> {
    return this.repo.getDrilldownATR4(filters, cursor, limit);
  }

  public async getKeyCalloutsData(filters: ATRFilters, comparePeriod?: string): Promise<KeyCalloutsData> {
    return this.repo.getKeyCalloutsData(filters, comparePeriod);
  }

  public async getKeyCalloutsHistorical(filters: ATRFilters): Promise<KeyCalloutsHistoricalRow[]> {
    return this.repo.getKeyCalloutsHistorical(filters);
  }

  public async getKPITargetProgress(filters: ATRFilters, comparePeriod?: string): Promise<KPITargetProgress[]> {
    return this.repo.getKPITargetProgress(filters, comparePeriod);
  }

  public async getItemsByRegionAmount(filters: ATRFilters, comparePeriod?: string): Promise<ItemsByRegionAmountRow[]> {
    return this.repo.getItemsByRegionAmount(filters, comparePeriod);
  }

  public async getAgingRegionSummary(filters: ATRFilters, comparePeriod?: string): Promise<AgingRegionSummaryRow[]> {
    return this.repo.getAgingRegionSummary(filters, comparePeriod);
  }

  public async getAgingAmountTrendAnalysis(filters: ATRFilters): Promise<AgingAmountTrendResponse> {
    return this.repo.getAgingAmountTrendAnalysis(filters);
  }

  public async createKeyCalloutsSnapshot(
    filters: ATRFilters,
    snapshotDate: string,
    comparePeriod?: string,
    title?: string,
    snapshotType: 'automatic' | 'manual' = 'manual',
    createdByUserId?: string,
    createdByEmail?: string,
  ): Promise<KeyCalloutsSnapshotRecord> {
    return this.repo.createKeyCalloutsSnapshot(
      filters,
      snapshotDate,
      comparePeriod,
      title,
      snapshotType,
      createdByUserId,
      createdByEmail,
    );
  }

  public async listKeyCalloutsSnapshots(userId: string): Promise<KeyCalloutsSnapshotSummary[]> {
    return this.repo.listKeyCalloutsSnapshots(userId);
  }

  public async getKeyCalloutsSnapshotById(snapshotId: number, userId: string): Promise<KeyCalloutsSnapshotRecord | null> {
    return this.repo.getKeyCalloutsSnapshotById(snapshotId, userId);
  }

  public async getKeyCalloutsSnapshotByDate(snapshotDate: string, userId: string): Promise<KeyCalloutsSnapshotRecord | null> {
    return this.repo.getKeyCalloutsSnapshotByDate(snapshotDate, userId);
  }
}

// Singleton instance
export const atrAnalyticsService = new ATRAnalyticsService();

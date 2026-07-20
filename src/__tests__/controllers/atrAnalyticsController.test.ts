import { jest } from '@jest/globals';

jest.mock('../../services/atrAnalyticsService', () => ({
  getATRFilterOptions: jest.fn(),
  getATR2KPIs: jest.fn(),
  getStatusByOrgUnit: jest.fn(),
  getStatusByRegion: jest.fn(),
  getPctReconciliationsClosed: jest.fn(),
  getReconcilingItemsValue: jest.fn(),
  getOpenQueue: jest.fn(),
  getRejectionBreakdown: jest.fn(),
  getATR4KPIs: jest.fn(),
  getAgingByRegion: jest.fn(),
  getAgingAmountByRegion: jest.fn(),
  getHistoricalKPIs: jest.fn(),
  getTotalReconsByRegion: jest.fn(),
  getLateReconsByRegion: jest.fn(),
  getAgingTrends: jest.fn(),
  getLateByDaysLate: jest.fn(),
  getRecItemsKPIs: jest.fn(),
  getRecItemsByRegion: jest.fn(),
  getRejectionsTrend: jest.fn(),
  getLatePreparedByDays: jest.fn(),
  getLateReviewedByDays: jest.fn(),
  getBalanceByOrgUnit: jest.fn(),
  getBalanceByRegion: jest.fn(),
  getRejectionsByOrgUnit: jest.fn(),
  getRejectionsByRegion: jest.fn(),
  getItemsByRegion: jest.fn(),
  getItemsByOrgUnit: jest.fn(),
  getItemsByAmount: jest.fn(),
  getDrilldownATR2: jest.fn(),
  getDrilldownATR4: jest.fn(),
  invalidateATRQueryCache: jest.fn(),
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import * as atrController from '../../controllers/atrAnalyticsController';
import * as atrAnalytics from '../../services/atrAnalyticsService';
import type { Request, Response } from 'express';

const mockReq = (query: Record<string, any> = {}): Request =>
  ({ query } as unknown as Request);

const mockRes = (): Response => {
  const res = {} as Response;
  (res as any).status = jest.fn().mockReturnValue(res);
  (res as any).json = jest.fn().mockReturnValue(res);
  return res;
};

beforeEach(() => jest.clearAllMocks());

// ---------------------------------------------------------------------------
// getFilterOptions
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getFilterOptions', () => {
  it('returns success:true with data on success', async () => {
    const mockData = { regions: ['NA', 'EMEA'] };
    jest.mocked(atrAnalytics.getATRFilterOptions).mockResolvedValue(mockData as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getFilterOptions(req, res);

    expect(atrAnalytics.getATRFilterOptions).toHaveBeenCalled();
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockData });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getATRFilterOptions).mockRejectedValue(new Error('DB error') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getFilterOptions(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'DB error' })
    );
  });
});

// ---------------------------------------------------------------------------
// getKPIsCurrent (ATR2)
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getKPIsCurrent', () => {
  it('returns success:true with data on success', async () => {
    const mockKPIs = { total: 200, closed: 150 };
    jest.mocked(atrAnalytics.getATR2KPIs).mockResolvedValue(mockKPIs as any);

    const req = mockReq({ period: 'Jan', region: 'NA' });
    const res = mockRes();

    await atrController.getKPIsCurrent(req, res);

    expect(atrAnalytics.getATR2KPIs).toHaveBeenCalledWith(
      expect.objectContaining({ period: 'Jan', region: 'NA' })
    );
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockKPIs });
  });

  it('passes all ATR filter fields from query', async () => {
    jest.mocked(atrAnalytics.getATR2KPIs).mockResolvedValue({} as any);

    const req = mockReq({
      period: 'Jan',
      source: 'NCR',
      region: 'NA',
      orgUnit: 'ou1',
      department: 'Finance',
      status: 'Open',
      statusDetailed: 'Late',
      riskRating: 'High',
      rejectionStatus: 'Rejected',
      overdueStatus: 'Overdue',
      ledger: 'GL',
      company: 'NCR',
      accountId: 'acct1',
      preparer: 'user1',
      reviewer1: 'user2',
      reviewer2: 'user3',
      accountType: 'Balance Sheet',
      itemType: 'Reconciling',
      impact: 'High',
      reconcilingItemType: 'Type1',
      valueThreshold: 'Large',
      frequency: 'Monthly',
    });
    const res = mockRes();

    await atrController.getKPIsCurrent(req, res);

    expect(atrAnalytics.getATR2KPIs).toHaveBeenCalledWith(
      expect.objectContaining({
        period: 'Jan',
        source: 'NCR',
        region: 'NA',
        orgUnit: 'ou1',
        department: 'Finance',
        status: 'Open',
        statusDetailed: 'Late',
        riskRating: 'High',
        rejectionStatus: 'Rejected',
        overdueStatus: 'Overdue',
        ledger: 'GL',
        company: 'NCR',
        accountId: 'acct1',
        preparer: 'user1',
        reviewer1: 'user2',
        reviewer2: 'user3',
        accountType: 'Balance Sheet',
        itemType: 'Reconciling',
        impact: 'High',
        reconcilingItemType: 'Type1',
        valueThreshold: 'Large',
        frequency: 'Monthly',
      })
    );
  });

  it('returns empty filters when no query params provided', async () => {
    jest.mocked(atrAnalytics.getATR2KPIs).mockResolvedValue({} as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getKPIsCurrent(req, res);

    expect(atrAnalytics.getATR2KPIs).toHaveBeenCalledWith({});
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getATR2KPIs).mockRejectedValue(new Error('fail') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getKPIsCurrent(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'fail' })
    );
  });
});

// ---------------------------------------------------------------------------
// getStatusByOrgUnit
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getStatusByOrgUnit', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getStatusByOrgUnit).mockResolvedValue([] as any);

    const req = mockReq({ region: 'EMEA' });
    const res = mockRes();

    await atrController.getStatusByOrgUnit(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getStatusByOrgUnit).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getStatusByOrgUnit(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getStatusByRegion
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getStatusByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getStatusByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getStatusByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getStatusByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getStatusByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getPctClosed
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getPctClosed', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getPctReconciliationsClosed).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getPctClosed(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getPctReconciliationsClosed).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getPctClosed(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getReconcilingValue
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getReconcilingValue', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getReconcilingItemsValue).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getReconcilingValue(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getReconcilingItemsValue).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getReconcilingValue(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getOpenQueue
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getOpenQueue', () => {
  it('returns success:true with data on success', async () => {
    const mockData = [{ accountId: 'a1', status: 'Open' }];
    jest.mocked(atrAnalytics.getOpenQueue).mockResolvedValue(mockData as any);

    const req = mockReq({ limit: '10' });
    const res = mockRes();

    await atrController.getOpenQueue(req, res);

    expect(atrAnalytics.getOpenQueue).toHaveBeenCalledWith(expect.any(Object), 10);
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockData });
  });

  it('defaults limit to 15 when not provided', async () => {
    jest.mocked(atrAnalytics.getOpenQueue).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getOpenQueue(req, res);

    expect(atrAnalytics.getOpenQueue).toHaveBeenCalledWith(expect.any(Object), 15);
  });

  it('clamps limit to 50', async () => {
    jest.mocked(atrAnalytics.getOpenQueue).mockResolvedValue([] as any);

    const req = mockReq({ limit: '999' });
    const res = mockRes();

    await atrController.getOpenQueue(req, res);

    expect(atrAnalytics.getOpenQueue).toHaveBeenCalledWith(expect.any(Object), 50);
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getOpenQueue).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getOpenQueue(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getRejections
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getRejections', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getRejectionBreakdown).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejections(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getRejectionBreakdown).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejections(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getKPIsItems (ATR4)
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getKPIsItems', () => {
  it('returns success:true on success', async () => {
    const mockKPIs = { totalItems: 500 };
    jest.mocked(atrAnalytics.getATR4KPIs).mockResolvedValue(mockKPIs as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getKPIsItems(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockKPIs });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getATR4KPIs).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getKPIsItems(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getAgingCount
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getAgingCount', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getAgingByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getAgingCount(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getAgingByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getAgingCount(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getAgingAmount
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getAgingAmount', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getAgingAmountByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getAgingAmount(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getAgingAmountByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getAgingAmount(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getKPIsHistorical
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getKPIsHistorical', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getHistoricalKPIs).mockResolvedValue({} as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getKPIsHistorical(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: {} });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getHistoricalKPIs).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getKPIsHistorical(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getReconsByRegion
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getReconsByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getTotalReconsByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getReconsByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getTotalReconsByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getReconsByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getLateByRegion
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getLateByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getLateReconsByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLateByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getLateReconsByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLateByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getAgingTrends
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getAgingTrends', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getAgingTrends).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getAgingTrends(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getAgingTrends).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getAgingTrends(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getLateByDays
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getLateByDays', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getLateByDaysLate).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLateByDays(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getLateByDaysLate).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLateByDays(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getRecItemsKPIs
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getRecItemsKPIs', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getRecItemsKPIs).mockResolvedValue({} as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRecItemsKPIs(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: {} });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getRecItemsKPIs).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRecItemsKPIs(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getRecItemsByRegion
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getRecItemsByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getRecItemsByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRecItemsByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getRecItemsByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRecItemsByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getRejectionsTrend
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getRejectionsTrend', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getRejectionsTrend).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejectionsTrend(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getRejectionsTrend).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejectionsTrend(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getLatePrepared
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getLatePrepared', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getLatePreparedByDays).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLatePrepared(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getLatePreparedByDays).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLatePrepared(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getLateReviewed
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getLateReviewed', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getLateReviewedByDays).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLateReviewed(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getLateReviewedByDays).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getLateReviewed(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getBalanceByOrgUnit
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getBalanceByOrgUnit', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getBalanceByOrgUnit).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getBalanceByOrgUnit(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getBalanceByOrgUnit).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getBalanceByOrgUnit(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getBalanceByRegion
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getBalanceByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getBalanceByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getBalanceByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getBalanceByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getBalanceByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getRejectionsByOrgUnit
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getRejectionsByOrgUnit', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getRejectionsByOrgUnit).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejectionsByOrgUnit(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getRejectionsByOrgUnit).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejectionsByOrgUnit(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getRejectionsByRegion
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getRejectionsByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getRejectionsByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejectionsByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getRejectionsByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getRejectionsByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getItemsByRegion
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getItemsByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getItemsByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getItemsByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getItemsByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getItemsByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getItemsByOrgUnit
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getItemsByOrgUnit', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getItemsByOrgUnit).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getItemsByOrgUnit(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getItemsByOrgUnit).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getItemsByOrgUnit(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getItemsByAmount
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getItemsByAmount', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getItemsByAmount).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getItemsByAmount(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getItemsByAmount).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getItemsByAmount(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getDrilldownATR2
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getDrilldownATR2', () => {
  it('returns success:true on success', async () => {
    const mockData = [{ accountId: 'a1' }];
    jest.mocked(atrAnalytics.getDrilldownATR2).mockResolvedValue(mockData as any);

    const req = mockReq({ cursor: '10', limit: '50' });
    const res = mockRes();

    await atrController.getDrilldownATR2(req, res);

    expect(atrAnalytics.getDrilldownATR2).toHaveBeenCalledWith(
      expect.any(Object),
      10,
      50
    );
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockData });
  });

  it('passes cursor=undefined when not provided', async () => {
    jest.mocked(atrAnalytics.getDrilldownATR2).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getDrilldownATR2(req, res);

    expect(atrAnalytics.getDrilldownATR2).toHaveBeenCalledWith(
      expect.any(Object),
      undefined,
      expect.any(Number)
    );
  });

  it('clamps limit to 5000', async () => {
    jest.mocked(atrAnalytics.getDrilldownATR2).mockResolvedValue([] as any);

    const req = mockReq({ limit: '99999' });
    const res = mockRes();

    await atrController.getDrilldownATR2(req, res);

    expect(atrAnalytics.getDrilldownATR2).toHaveBeenCalledWith(
      expect.any(Object),
      undefined,
      5000
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getDrilldownATR2).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getDrilldownATR2(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getDrilldownATR4
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.getDrilldownATR4', () => {
  it('returns success:true on success', async () => {
    jest.mocked(atrAnalytics.getDrilldownATR4).mockResolvedValue([] as any);

    const req = mockReq({ cursor: '5', limit: '20' });
    const res = mockRes();

    await atrController.getDrilldownATR4(req, res);

    expect(atrAnalytics.getDrilldownATR4).toHaveBeenCalledWith(
      expect.any(Object),
      5,
      20
    );
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('clamps limit to 5000', async () => {
    jest.mocked(atrAnalytics.getDrilldownATR4).mockResolvedValue([] as any);

    const req = mockReq({ limit: '10000' });
    const res = mockRes();

    await atrController.getDrilldownATR4(req, res);

    expect(atrAnalytics.getDrilldownATR4).toHaveBeenCalledWith(
      expect.any(Object),
      undefined,
      5000
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.getDrilldownATR4).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await atrController.getDrilldownATR4(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// invalidateCache
// ---------------------------------------------------------------------------
describe('atrAnalyticsController.invalidateCache', () => {
  it('returns success:true with message on success', async () => {
    jest.mocked(atrAnalytics.invalidateATRQueryCache).mockResolvedValue(undefined as any);

    const req = mockReq({});
    const res = mockRes();

    await atrController.invalidateCache(req, res);

    expect(atrAnalytics.invalidateATRQueryCache).toHaveBeenCalled();
    expect((res as any).json).toHaveBeenCalledWith({
      success: true,
      message: 'ATR cache invalidated',
    });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(atrAnalytics.invalidateATRQueryCache).mockRejectedValue(
      new Error('cache error') as never
    );

    const req = mockReq({});
    const res = mockRes();

    await atrController.invalidateCache(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'cache error' })
    );
  });
});

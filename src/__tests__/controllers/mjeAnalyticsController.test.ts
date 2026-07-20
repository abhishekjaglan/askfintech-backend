import { jest } from '@jest/globals';

jest.mock('../../services/mjeAnalyticsService', () => ({
  getKPIs: jest.fn(),
  getKPIsByPeriod: jest.fn(),
  getTopAccounts: jest.fn(),
  getAccountTrends: jest.fn(),
  getRegionBreakdown: jest.fn(),
  getRegionByEntryType: jest.fn(),
  getUserActivity: jest.fn(),
  getUserTrends: jest.fn(),
  getHRDepartmentBreakdown: jest.fn(),
  getDrilldownData: jest.fn(),
  getEntryTypeTrends: jest.fn(),
  getHFMProductBreakdown: jest.fn(),
  getCurrencyDistribution: jest.fn(),
  getCrossAttributeMatrix: jest.fn(),
  getFilterOptions: jest.fn(),
  getDepartmentBreakdown: jest.fn(),
  getUserCompanyTrend: jest.fn(),
  getDollarThresholdByRegion: jest.fn(),
  getLastRefresh: jest.fn(),
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import * as mjeController from '../../controllers/mjeAnalyticsController';
import * as mjeAnalytics from '../../services/mjeAnalyticsService';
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
// getKPIs
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getKPIs', () => {
  it('returns success:true with summary and byPeriod on success', async () => {
    const kpis = { total: 100 };
    const byPeriod = [{ period: 'Jan', count: 10 }];
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue(kpis as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue(byPeriod as any);

    const req = mockReq({ granularity: 'header' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalled();
    expect(mjeAnalytics.getKPIsByPeriod).toHaveBeenCalled();
    expect((res as any).json).toHaveBeenCalledWith({
      success: true,
      data: { summary: kpis, byPeriod },
    });
  });

  it('passes granularity=line to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ granularity: 'line' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.any(Object),
      'line'
    );
  });

  it('defaults to granularity=header when not provided', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.any(Object),
      'header'
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockRejectedValue(new Error('DB error') as never);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'DB error' })
    );
  });

  it('passes all filters from query to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({
      dateFrom: '2024-01-01',
      dateTo: '2024-12-31',
      region: 'NA',
      entryType: 'Manual',
      userId: 'u001',
      currency: 'USD',
      account: 'acct1',
      hfmProduct: 'prod1',
      period: 'Jan',
      year: '2024',
      ledgerName: 'GL',
      ledgerType: 'Primary',
      department: 'Finance',
      dollarBucket: 'Large',
    });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({
        dateFrom: '2024-01-01',
        dateTo: '2024-12-31',
        region: 'NA',
        entryType: 'Manual',
        userId: 'u001',
        currency: 'USD',
        account: 'acct1',
        hfmProduct: 'prod1',
        period: 'Jan',
        year: '2024',
        ledgerName: 'GL',
        ledgerType: 'Primary',
        department: 'Finance',
        dollarBucket: 'Large',
      }),
      expect.any(String)
    );
  });

  it('passes includeReversals=false filter to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ includeReversals: 'false' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ includeReversals: 'false' }),
      expect.any(String)
    );
  });

  it('passes includeReversals=true filter to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ includeReversals: 'true' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ includeReversals: 'true' }),
      expect.any(String)
    );
  });

  it('does not set includeReversals when not in query', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    const calledFilters = jest.mocked(mjeAnalytics.getKPIs).mock.calls[0][0] as any;
    expect(calledFilters.includeReversals).toBeUndefined();
  });

  it('passes includeReversals=exclude filter to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ includeReversals: 'exclude' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ includeReversals: 'exclude' }),
      expect.any(String)
    );
  });

  it('passes includeReversals=only filter to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ includeReversals: 'only' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ includeReversals: 'only' }),
      expect.any(String)
    );
  });
});

// ---------------------------------------------------------------------------
// getTopAccounts
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getTopAccounts', () => {
  it('returns success:true with data on success', async () => {
    const mockData = [{ account: 'acct1', count: 10 }];
    jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue(mockData as any);

    const req = mockReq({ limit: '10', metric: 'count', accountLevel: '4' });
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect((res as any).json).toHaveBeenCalledWith({
      success: true,
      data: mockData,
    });
  });

  it('clamps limit to 100 when above max', async () => {
    jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue([] as any);

    const req = mockReq({ limit: '9999' });
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect(mjeAnalytics.getTopAccounts).toHaveBeenCalledWith(
      expect.any(Object),
      100,
      expect.any(String),
      expect.any(String),
      expect.any(Number)
    );
  });

  it('defaults limit to 20 when not provided', async () => {
    jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect(mjeAnalytics.getTopAccounts).toHaveBeenCalledWith(
      expect.any(Object),
      20,
      expect.any(String),
      expect.any(String),
      expect.any(Number)
    );
  });

  it('uses metric=volume when specified', async () => {
    jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue([] as any);

    const req = mockReq({ metric: 'volume' });
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect(mjeAnalytics.getTopAccounts).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Number),
      'volume',
      expect.any(String),
      expect.any(Number)
    );
  });

  it('defaults metric to count for unknown value', async () => {
    jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue([] as any);

    const req = mockReq({ metric: 'unknown' });
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect(mjeAnalytics.getTopAccounts).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Number),
      'count',
      expect.any(String),
      expect.any(Number)
    );
  });

  it('uses accountLevel=3 when valid', async () => {
    jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue([] as any);

    const req = mockReq({ accountLevel: '3' });
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect(mjeAnalytics.getTopAccounts).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Number),
      expect.any(String),
      expect.any(String),
      3
    );
  });

  it('defaults accountLevel to 4 for invalid value', async () => {
    jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue([] as any);

    const req = mockReq({ accountLevel: '99' });
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect(mjeAnalytics.getTopAccounts).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Number),
      expect.any(String),
      expect.any(String),
      4
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getTopAccounts).mockRejectedValue(new Error('fail') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getTopAccounts(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false })
    );
  });
});

// ---------------------------------------------------------------------------
// getAccountTrends
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getAccountTrends', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getAccountTrends).mockResolvedValue([] as any);

    const req = mockReq({ groupBy: 'day' });
    const res = mockRes();

    await mjeController.getAccountTrends(req, res);

    expect(mjeAnalytics.getAccountTrends).toHaveBeenCalledWith(
      expect.any(Object),
      'day',
      expect.any(String)
    );
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('defaults groupBy to week for invalid value', async () => {
    jest.mocked(mjeAnalytics.getAccountTrends).mockResolvedValue([] as any);

    const req = mockReq({ groupBy: 'quarter' });
    const res = mockRes();

    await mjeController.getAccountTrends(req, res);

    expect(mjeAnalytics.getAccountTrends).toHaveBeenCalledWith(
      expect.any(Object),
      'week',
      expect.any(String)
    );
  });

  it('accepts groupBy=month', async () => {
    jest.mocked(mjeAnalytics.getAccountTrends).mockResolvedValue([] as any);

    const req = mockReq({ groupBy: 'month' });
    const res = mockRes();

    await mjeController.getAccountTrends(req, res);

    expect(mjeAnalytics.getAccountTrends).toHaveBeenCalledWith(
      expect.any(Object),
      'month',
      expect.any(String)
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getAccountTrends).mockRejectedValue(new Error('err') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getAccountTrends(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getRegionBreakdown
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getRegionBreakdown', () => {
  it('returns breakdown and byEntryType on success', async () => {
    const breakdown = [{ region: 'NA', count: 5 }];
    const byEntryType = [{ region: 'NA', entryType: 'Manual', count: 3 }];
    jest.mocked(mjeAnalytics.getRegionBreakdown).mockResolvedValue(breakdown as any);
    jest.mocked(mjeAnalytics.getRegionByEntryType).mockResolvedValue(byEntryType as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getRegionBreakdown(req, res);

    expect((res as any).json).toHaveBeenCalledWith({
      success: true,
      data: { breakdown, byEntryType },
    });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getRegionBreakdown).mockRejectedValue(new Error('db') as never);
    jest.mocked(mjeAnalytics.getRegionByEntryType).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getRegionBreakdown(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getUserActivity
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getUserActivity', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getUserActivity).mockResolvedValue([] as any);

    const req = mockReq({ limit: '5' });
    const res = mockRes();

    await mjeController.getUserActivity(req, res);

    expect(mjeAnalytics.getUserActivity).toHaveBeenCalledWith(
      expect.any(Object),
      5,
      expect.any(String)
    );
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('clamps limit to 100', async () => {
    jest.mocked(mjeAnalytics.getUserActivity).mockResolvedValue([] as any);

    const req = mockReq({ limit: '500' });
    const res = mockRes();

    await mjeController.getUserActivity(req, res);

    expect(mjeAnalytics.getUserActivity).toHaveBeenCalledWith(
      expect.any(Object),
      100,
      expect.any(String)
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getUserActivity).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getUserActivity(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getUserTrends
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getUserTrends', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getUserTrends).mockResolvedValue([] as any);

    const req = mockReq({ groupBy: 'week', limit: '5' });
    const res = mockRes();

    await mjeController.getUserTrends(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('clamps limit to 30', async () => {
    jest.mocked(mjeAnalytics.getUserTrends).mockResolvedValue([] as any);

    const req = mockReq({ limit: '999' });
    const res = mockRes();

    await mjeController.getUserTrends(req, res);

    expect(mjeAnalytics.getUserTrends).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      30,
      expect.any(String)
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getUserTrends).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getUserTrends(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getHRDepartmentBreakdown
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getHRDepartmentBreakdown', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getHRDepartmentBreakdown).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getHRDepartmentBreakdown(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('clamps limit to 500', async () => {
    jest.mocked(mjeAnalytics.getHRDepartmentBreakdown).mockResolvedValue([] as any);

    const req = mockReq({ limit: '9999' });
    const res = mockRes();

    await mjeController.getHRDepartmentBreakdown(req, res);

    expect(mjeAnalytics.getHRDepartmentBreakdown).toHaveBeenCalledWith(
      expect.any(Object),
      500,
      expect.any(String)
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getHRDepartmentBreakdown).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getHRDepartmentBreakdown(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getDrilldownData
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getDrilldownData', () => {
  it('returns success:true with result spread on success', async () => {
    const mockResult = { data: [{ id: 1 }], nextCursor: 10 };
    jest.mocked(mjeAnalytics.getDrilldownData).mockResolvedValue(mockResult as any);

    const req = mockReq({
      drilldownField: 'region',
      drilldownValue: 'NA',
      cursor: '0',
      limit: '100',
    });
    const res = mockRes();

    await mjeController.getDrilldownData(req, res);

    expect((res as any).json).toHaveBeenCalledWith({
      success: true,
      ...mockResult,
    });
  });

  it('passes cursor=null when not provided', async () => {
    jest.mocked(mjeAnalytics.getDrilldownData).mockResolvedValue({ data: [] } as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getDrilldownData(req, res);

    expect(mjeAnalytics.getDrilldownData).toHaveBeenCalledWith(
      expect.any(Object),
      undefined,
      undefined,
      null,
      expect.any(Number),
      expect.any(String)
    );
  });

  it('uses granularity=line when specified', async () => {
    jest.mocked(mjeAnalytics.getDrilldownData).mockResolvedValue({ data: [] } as any);

    const req = mockReq({ granularity: 'line' });
    const res = mockRes();

    await mjeController.getDrilldownData(req, res);

    expect(mjeAnalytics.getDrilldownData).toHaveBeenCalledWith(
      expect.any(Object),
      undefined,
      undefined,
      null,
      expect.any(Number),
      'line'
    );
  });

  it('clamps limit to 5000', async () => {
    jest.mocked(mjeAnalytics.getDrilldownData).mockResolvedValue({ data: [] } as any);

    const req = mockReq({ limit: '99999' });
    const res = mockRes();

    await mjeController.getDrilldownData(req, res);

    expect(mjeAnalytics.getDrilldownData).toHaveBeenCalledWith(
      expect.any(Object),
      undefined,
      undefined,
      null,
      5000,
      expect.any(String)
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getDrilldownData).mockRejectedValue(new Error('drilldown fail') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getDrilldownData(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'drilldown fail' })
    );
  });
});

// ---------------------------------------------------------------------------
// getEntryTypeTrends
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getEntryTypeTrends', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getEntryTypeTrends).mockResolvedValue([] as any);

    const req = mockReq({ groupBy: 'month' });
    const res = mockRes();

    await mjeController.getEntryTypeTrends(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getEntryTypeTrends).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getEntryTypeTrends(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getHFMProducts
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getHFMProducts', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getHFMProductBreakdown).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getHFMProducts(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getHFMProductBreakdown).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getHFMProducts(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getCurrencyDistribution
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getCurrencyDistribution', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getCurrencyDistribution).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getCurrencyDistribution(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getCurrencyDistribution).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getCurrencyDistribution(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getMatrix
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getMatrix', () => {
  it('returns success:true on success with default dimensions', async () => {
    jest.mocked(mjeAnalytics.getCrossAttributeMatrix).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getMatrix(req, res);

    expect(mjeAnalytics.getCrossAttributeMatrix).toHaveBeenCalledWith(
      expect.any(Object),
      ['region', 'entryType'],
      expect.any(Number),
      expect.any(String)
    );
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('parses custom dimensions from query', async () => {
    jest.mocked(mjeAnalytics.getCrossAttributeMatrix).mockResolvedValue([] as any);

    const req = mockReq({ dimensions: 'currency,department' });
    const res = mockRes();

    await mjeController.getMatrix(req, res);

    expect(mjeAnalytics.getCrossAttributeMatrix).toHaveBeenCalledWith(
      expect.any(Object),
      ['currency', 'department'],
      expect.any(Number),
      expect.any(String)
    );
  });

  it('clamps limit to 500', async () => {
    jest.mocked(mjeAnalytics.getCrossAttributeMatrix).mockResolvedValue([] as any);

    const req = mockReq({ limit: '9999' });
    const res = mockRes();

    await mjeController.getMatrix(req, res);

    expect(mjeAnalytics.getCrossAttributeMatrix).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Array),
      500,
      expect.any(String)
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getCrossAttributeMatrix).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getMatrix(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getFilterOptions
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getFilterOptions', () => {
  it('returns success:true on success', async () => {
    const mockOptions = { regions: ['NA', 'EMEA'] };
    jest.mocked(mjeAnalytics.getFilterOptions).mockResolvedValue(mockOptions as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getFilterOptions(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockOptions });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getFilterOptions).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getFilterOptions(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getDepartmentBreakdown
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getDepartmentBreakdown', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getDepartmentBreakdown).mockResolvedValue([] as any);

    const req = mockReq({ departmentLevel: '5' });
    const res = mockRes();

    await mjeController.getDepartmentBreakdown(req, res);

    expect(mjeAnalytics.getDepartmentBreakdown).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Number),
      expect.any(String),
      5
    );
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('defaults departmentLevel to 5 for invalid value', async () => {
    jest.mocked(mjeAnalytics.getDepartmentBreakdown).mockResolvedValue([] as any);

    const req = mockReq({ departmentLevel: '99' });
    const res = mockRes();

    await mjeController.getDepartmentBreakdown(req, res);

    expect(mjeAnalytics.getDepartmentBreakdown).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Number),
      expect.any(String),
      5
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getDepartmentBreakdown).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getDepartmentBreakdown(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getUserCompanyTrend
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getUserCompanyTrend', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getUserCompanyTrend).mockResolvedValue([] as any);

    const req = mockReq({ groupBy: 'day' });
    const res = mockRes();

    await mjeController.getUserCompanyTrend(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('clamps limit to 30', async () => {
    jest.mocked(mjeAnalytics.getUserCompanyTrend).mockResolvedValue([] as any);

    const req = mockReq({ limit: '100' });
    const res = mockRes();

    await mjeController.getUserCompanyTrend(req, res);

    expect(mjeAnalytics.getUserCompanyTrend).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      30,
      expect.any(String)
    );
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getUserCompanyTrend).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getUserCompanyTrend(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getDollarThresholdByRegion
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getDollarThresholdByRegion', () => {
  it('returns success:true on success', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockRejectedValue(new Error('e') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
  });
});

// ---------------------------------------------------------------------------
// getDollarThresholdByRegion — thresholdColumn / parseThresholdColumn
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getDollarThresholdByRegion — parseThresholdColumn', () => {
  it('passes thresholdColumn=net to service when specified', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue([] as any);

    const req = mockReq({ thresholdColumn: 'net' });
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect(mjeAnalytics.getDollarThresholdByRegion).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      'net'
    );
  });

  it('passes thresholdColumn=debit to service when specified', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue([] as any);

    const req = mockReq({ thresholdColumn: 'debit' });
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect(mjeAnalytics.getDollarThresholdByRegion).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      'debit'
    );
  });

  it('passes thresholdColumn=credit to service when specified', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue([] as any);

    const req = mockReq({ thresholdColumn: 'credit' });
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect(mjeAnalytics.getDollarThresholdByRegion).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      'credit'
    );
  });

  it('passes thresholdColumn=smart to service when specified', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue([] as any);

    const req = mockReq({ thresholdColumn: 'smart' });
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect(mjeAnalytics.getDollarThresholdByRegion).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      'smart'
    );
  });

  it('defaults thresholdColumn to net when not provided', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect(mjeAnalytics.getDollarThresholdByRegion).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      'net'
    );
  });

  it('defaults thresholdColumn to net for unknown values', async () => {
    jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue([] as any);

    const req = mockReq({ thresholdColumn: 'invalid_value' });
    const res = mockRes();

    await mjeController.getDollarThresholdByRegion(req, res);

    expect(mjeAnalytics.getDollarThresholdByRegion).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(String),
      'net'
    );
  });
});

// ---------------------------------------------------------------------------
// parseFilters — dollarBucketColumn
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController parseFilters — dollarBucketColumn', () => {
  it('passes dollarBucketColumn=debit through parseFilters to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ dollarBucketColumn: 'debit' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ dollarBucketColumn: 'debit' }),
      expect.any(String)
    );
  });

  it('passes dollarBucketColumn=credit through parseFilters to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ dollarBucketColumn: 'credit' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ dollarBucketColumn: 'credit' }),
      expect.any(String)
    );
  });

  it('passes dollarBucketColumn=smart through parseFilters to service', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ dollarBucketColumn: 'smart' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ dollarBucketColumn: 'smart' }),
      expect.any(String)
    );
  });

  it('defaults dollarBucketColumn to net for unknown value in parseFilters', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({ dollarBucketColumn: 'unknown' });
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith(
      expect.objectContaining({ dollarBucketColumn: 'net' }),
      expect.any(String)
    );
  });

  it('does not set dollarBucketColumn when not in query', async () => {
    jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
    jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue([] as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getKPIs(req, res);

    const calledFilters = jest.mocked(mjeAnalytics.getKPIs).mock.calls[0][0] as any;
    expect(calledFilters.dollarBucketColumn).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// getLastRefresh
// ---------------------------------------------------------------------------
describe('mjeAnalyticsController.getLastRefresh', () => {
  it('returns success:true with data on success', async () => {
    const mockData = { lastRefresh: '2024-01-15T10:00:00Z' };
    jest.mocked(mjeAnalytics.getLastRefresh).mockResolvedValue(mockData as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getLastRefresh(req, res);

    expect(mjeAnalytics.getLastRefresh).toHaveBeenCalled();
    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockData });
  });

  it('returns success:true with null lastRefresh when no refresh exists', async () => {
    const mockData = { lastRefresh: null };
    jest.mocked(mjeAnalytics.getLastRefresh).mockResolvedValue(mockData as any);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getLastRefresh(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ success: true, data: mockData });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(mjeAnalytics.getLastRefresh).mockRejectedValue(new Error('refresh error') as never);

    const req = mockReq({});
    const res = mockRes();

    await mjeController.getLastRefresh(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, message: 'refresh error' })
    );
  });
});

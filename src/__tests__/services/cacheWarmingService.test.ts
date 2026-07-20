import { jest } from '@jest/globals';

// Mock all mjeAnalyticsService functions used by warmMJECache
jest.mock('../../services/mjeAnalyticsService', () => ({
  getKPIs: jest.fn(),
  getKPIsByPeriod: jest.fn(),
  getRegionBreakdown: jest.fn(),
  getRegionByEntryType: jest.fn(),
  getEntryTypeTrends: jest.fn(),
  getTopAccounts: jest.fn(),
  getUserActivity: jest.fn(),
  getUserCompanyTrend: jest.fn(),
  getHFMProductBreakdown: jest.fn(),
  getDepartmentBreakdown: jest.fn(),
  getDollarThresholdByRegion: jest.fn(),
  getCrossAttributeMatrix: jest.fn(),
  getFilterOptions: jest.fn(),
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() }
}));

import { warmMJECache } from '../../services/cacheWarmingService';
import * as mjeAnalytics from '../../services/mjeAnalyticsService';

const makeAllSucceed = () => {
  jest.mocked(mjeAnalytics.getKPIs).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getKPIsByPeriod).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getRegionBreakdown).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getRegionByEntryType).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getEntryTypeTrends).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getTopAccounts).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getUserActivity).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getUserCompanyTrend).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getHFMProductBreakdown).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getDepartmentBreakdown).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getDollarThresholdByRegion).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getCrossAttributeMatrix).mockResolvedValue({} as any);
  jest.mocked(mjeAnalytics.getFilterOptions).mockResolvedValue({} as any);
};

beforeEach(() => jest.clearAllMocks());

describe('warmMJECache', () => {
  it('resolves without throwing when all queries succeed', async () => {
    makeAllSucceed();
    await expect(warmMJECache()).resolves.toBeUndefined();
  });

  it('calls all expected analytics functions during warm-up', async () => {
    makeAllSucceed();
    await warmMJECache();

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getKPIsByPeriod).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getRegionBreakdown).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getRegionByEntryType).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getEntryTypeTrends).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getTopAccounts).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getUserActivity).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getUserCompanyTrend).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getHFMProductBreakdown).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getDepartmentBreakdown).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getDollarThresholdByRegion).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getCrossAttributeMatrix).toHaveBeenCalledTimes(1);
    expect(mjeAnalytics.getFilterOptions).toHaveBeenCalledTimes(1);
  });

  it('resolves without throwing when some queries fail', async () => {
    makeAllSucceed();
    // Simulate some failures
    jest.mocked(mjeAnalytics.getKPIs).mockRejectedValue(new Error('KPI query failed') as never);
    jest.mocked(mjeAnalytics.getTopAccounts).mockRejectedValue(
      new Error('Top accounts failed') as never
    );

    await expect(warmMJECache()).resolves.toBeUndefined();
  });

  it('resolves without throwing when all queries fail', async () => {
    const allMocks = [
      mjeAnalytics.getKPIs,
      mjeAnalytics.getKPIsByPeriod,
      mjeAnalytics.getRegionBreakdown,
      mjeAnalytics.getRegionByEntryType,
      mjeAnalytics.getEntryTypeTrends,
      mjeAnalytics.getTopAccounts,
      mjeAnalytics.getUserActivity,
      mjeAnalytics.getUserCompanyTrend,
      mjeAnalytics.getHFMProductBreakdown,
      mjeAnalytics.getDepartmentBreakdown,
      mjeAnalytics.getDollarThresholdByRegion,
      mjeAnalytics.getCrossAttributeMatrix,
      mjeAnalytics.getFilterOptions,
    ];
    allMocks.forEach(mock =>
      jest.mocked(mock).mockRejectedValue(new Error('Query failed') as never)
    );

    await expect(warmMJECache()).resolves.toBeUndefined();
  });

  it('passes empty filters to all analytics functions', async () => {
    makeAllSucceed();
    await warmMJECache();

    expect(mjeAnalytics.getKPIs).toHaveBeenCalledWith({}, 'header');
    expect(mjeAnalytics.getRegionBreakdown).toHaveBeenCalledWith({}, 'header');
    expect(mjeAnalytics.getFilterOptions).toHaveBeenCalledWith();
  });
});

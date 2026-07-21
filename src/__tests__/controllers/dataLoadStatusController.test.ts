import { jest } from '@jest/globals';

jest.mock('../../services/dataLoadStatusService', () => ({
  dataLoadStatusService: {
    getAllLatestStatuses: jest.fn(),
    getLatestStatus: jest.fn(),
    getJobHistory: jest.fn(),
    hasRecentFailure: jest.fn(),
  },
  JobName: {
    MJE_INCREMENTAL: 'MJE_INCREMENTAL',
    CLOSE_TASK_SYNC: 'CLOSE_TASK_SYNC',
    ATR_DATA_LOAD: 'ATR_DATA_LOAD',
  },
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

import {
  getAllStatuses,
  getJobStatus,
  getJobHistory,
  hasRecentFailure,
} from '../../controllers/dataLoadStatusController';
import { dataLoadStatusService } from '../../services/dataLoadStatusService';
import type { Request, Response } from 'express';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockReq = (
  params: Record<string, string> = {},
  query: Record<string, string> = {}
): Request => ({ params, query } as unknown as Request);

const mockRes = (): Response => {
  const res = {} as Response;
  (res as any).status = jest.fn().mockReturnValue(res);
  (res as any).json = jest.fn().mockReturnValue(res);
  return res;
};

beforeEach(() => jest.clearAllMocks());

// ---------------------------------------------------------------------------
// getAllStatuses
// ---------------------------------------------------------------------------

describe('getAllStatuses', () => {
  it('returns all statuses as JSON on success', async () => {
    const fakeStatuses = [
      { id: 1, job_name: 'MJE_INCREMENTAL', status: 'success' },
    ];
    jest.mocked(dataLoadStatusService.getAllLatestStatuses).mockResolvedValue(fakeStatuses as any);

    const req = mockReq();
    const res = mockRes();

    await getAllStatuses(req, res);

    expect(dataLoadStatusService.getAllLatestStatuses).toHaveBeenCalledTimes(1);
    expect((res as any).json).toHaveBeenCalledWith({ statuses: fakeStatuses });
  });

  it('returns empty array when no statuses exist', async () => {
    jest.mocked(dataLoadStatusService.getAllLatestStatuses).mockResolvedValue([]);

    const req = mockReq();
    const res = mockRes();

    await getAllStatuses(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ statuses: [] });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(dataLoadStatusService.getAllLatestStatuses).mockRejectedValue(
      new Error('DB connection error') as never
    );

    const req = mockReq();
    const res = mockRes();

    await getAllStatuses(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith({ error: 'Failed to fetch data load statuses' });
  });
});

// ---------------------------------------------------------------------------
// getJobStatus
// ---------------------------------------------------------------------------

describe('getJobStatus', () => {
  it('returns the status record when found', async () => {
    const fakeStatus = { id: 5, job_name: 'MJE_INCREMENTAL', status: 'success' };
    jest.mocked(dataLoadStatusService.getLatestStatus).mockResolvedValue(fakeStatus as any);

    const req = mockReq({ jobName: 'mje_incremental' });
    const res = mockRes();

    await getJobStatus(req, res);

    // jobName is uppercased before passing to service
    expect(dataLoadStatusService.getLatestStatus).toHaveBeenCalledWith('MJE_INCREMENTAL');
    expect((res as any).json).toHaveBeenCalledWith({ status: fakeStatus });
  });

  it('returns status:null with message when no record found', async () => {
    jest.mocked(dataLoadStatusService.getLatestStatus).mockResolvedValue(null);

    const req = mockReq({ jobName: 'unknown_job' });
    const res = mockRes();

    await getJobStatus(req, res);

    expect((res as any).json).toHaveBeenCalledWith({
      status: null,
      message: 'No status records found for this job',
    });
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(dataLoadStatusService.getLatestStatus).mockRejectedValue(
      new Error('Query failed') as never
    );

    const req = mockReq({ jobName: 'mje' });
    const res = mockRes();

    await getJobStatus(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith({ error: 'Failed to fetch job status' });
  });

  it('uppercases the jobName before calling service', async () => {
    jest.mocked(dataLoadStatusService.getLatestStatus).mockResolvedValue(null);

    const req = mockReq({ jobName: 'close_task_sync' });
    const res = mockRes();

    await getJobStatus(req, res);

    expect(dataLoadStatusService.getLatestStatus).toHaveBeenCalledWith('CLOSE_TASK_SYNC');
  });
});

// ---------------------------------------------------------------------------
// getJobHistory
// ---------------------------------------------------------------------------

describe('getJobHistory', () => {
  it('returns history with default limit of 10', async () => {
    const fakeHistory = [{ id: 1 }, { id: 2 }];
    jest.mocked(dataLoadStatusService.getJobHistory).mockResolvedValue(fakeHistory as any);

    const req = mockReq({ jobName: 'mje' });
    const res = mockRes();

    await getJobHistory(req, res);

    expect(dataLoadStatusService.getJobHistory).toHaveBeenCalledWith('MJE', 10);
    expect((res as any).json).toHaveBeenCalledWith({ history: fakeHistory });
  });

  it('passes custom limit from query param', async () => {
    jest.mocked(dataLoadStatusService.getJobHistory).mockResolvedValue([]);

    const req = mockReq({ jobName: 'mje' }, { limit: '20' });
    const res = mockRes();

    await getJobHistory(req, res);

    expect(dataLoadStatusService.getJobHistory).toHaveBeenCalledWith('MJE', 20);
  });

  it('caps limit at 50', async () => {
    jest.mocked(dataLoadStatusService.getJobHistory).mockResolvedValue([]);

    const req = mockReq({ jobName: 'mje' }, { limit: '200' });
    const res = mockRes();

    await getJobHistory(req, res);

    expect(dataLoadStatusService.getJobHistory).toHaveBeenCalledWith('MJE', 50);
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(dataLoadStatusService.getJobHistory).mockRejectedValue(
      new Error('DB error') as never
    );

    const req = mockReq({ jobName: 'mje' });
    const res = mockRes();

    await getJobHistory(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith({ error: 'Failed to fetch job history' });
  });

  it('uppercases jobName', async () => {
    jest.mocked(dataLoadStatusService.getJobHistory).mockResolvedValue([]);

    const req = mockReq({ jobName: 'atr_data_load' });
    const res = mockRes();

    await getJobHistory(req, res);

    expect(dataLoadStatusService.getJobHistory).toHaveBeenCalledWith('ATR_DATA_LOAD', 10);
  });
});

// ---------------------------------------------------------------------------
// hasRecentFailure
// ---------------------------------------------------------------------------

describe('hasRecentFailure', () => {
  it('returns hasFailure:true when service returns true', async () => {
    jest.mocked(dataLoadStatusService.hasRecentFailure).mockResolvedValue(true);

    const req = mockReq({ jobName: 'mje' });
    const res = mockRes();

    await hasRecentFailure(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ hasFailure: true });
  });

  it('returns hasFailure:false when service returns false', async () => {
    jest.mocked(dataLoadStatusService.hasRecentFailure).mockResolvedValue(false);

    const req = mockReq({ jobName: 'mje' });
    const res = mockRes();

    await hasRecentFailure(req, res);

    expect((res as any).json).toHaveBeenCalledWith({ hasFailure: false });
  });

  it('uses default hours of 24 when not provided', async () => {
    jest.mocked(dataLoadStatusService.hasRecentFailure).mockResolvedValue(false);

    const req = mockReq({ jobName: 'mje' });
    const res = mockRes();

    await hasRecentFailure(req, res);

    expect(dataLoadStatusService.hasRecentFailure).toHaveBeenCalledWith('MJE', 24);
  });

  it('passes custom hours from query param', async () => {
    jest.mocked(dataLoadStatusService.hasRecentFailure).mockResolvedValue(false);

    const req = mockReq({ jobName: 'mje' }, { hours: '48' });
    const res = mockRes();

    await hasRecentFailure(req, res);

    expect(dataLoadStatusService.hasRecentFailure).toHaveBeenCalledWith('MJE', 48);
  });

  it('caps hours at 168 (7 days)', async () => {
    jest.mocked(dataLoadStatusService.hasRecentFailure).mockResolvedValue(false);

    const req = mockReq({ jobName: 'mje' }, { hours: '999' });
    const res = mockRes();

    await hasRecentFailure(req, res);

    expect(dataLoadStatusService.hasRecentFailure).toHaveBeenCalledWith('MJE', 168);
  });

  it('returns 500 when service throws', async () => {
    jest.mocked(dataLoadStatusService.hasRecentFailure).mockRejectedValue(
      new Error('DB error') as never
    );

    const req = mockReq({ jobName: 'mje' });
    const res = mockRes();

    await hasRecentFailure(req, res);

    expect((res as any).status).toHaveBeenCalledWith(500);
    expect((res as any).json).toHaveBeenCalledWith({ error: 'Failed to check recent failure' });
  });

  it('uppercases jobName before calling service', async () => {
    jest.mocked(dataLoadStatusService.hasRecentFailure).mockResolvedValue(false);

    const req = mockReq({ jobName: 'close_task_sync' });
    const res = mockRes();

    await hasRecentFailure(req, res);

    expect(dataLoadStatusService.hasRecentFailure).toHaveBeenCalledWith('CLOSE_TASK_SYNC', 24);
  });
});

import { jest } from '@jest/globals';

// ---------------------------------------------------------------------------
// Mock dependencies before importing service
// ---------------------------------------------------------------------------

jest.mock('pg', () => ({
  default: {
    Pool: jest.fn(),
  },
  Pool: jest.fn(),
}));

jest.mock('../../utils/config', () => ({
  config: {
    postgres_host: 'localhost',
    postgres_port: 5432,
    postgres_db: 'testdb',
  },
}));

const mockExecuteQuery = jest.fn();

jest.mock('../../database/postgres', () => ({
  PostgresConnection: {
    executeQuery: mockExecuteQuery,
  },
}));

jest.mock('../../utils/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}));

import { dataLoadStatusService, JobName } from '../../services/dataLoadStatusService';
import pg from 'pg';

const MockPool = jest.mocked((pg as any).Pool) as jest.MockedFunction<any>;

let mockPoolQuery: jest.Mock;
let mockPoolEnd: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockPoolQuery = jest.fn();
  mockPoolEnd = jest.fn().mockResolvedValue(undefined);
  MockPool.mockImplementation(() => ({
    query: mockPoolQuery,
    end: mockPoolEnd,
  }));
});

// ---------------------------------------------------------------------------
// JobName enum
// ---------------------------------------------------------------------------

describe('JobName', () => {
  it('has MJE_INCREMENTAL value', () => {
    expect(JobName.MJE_INCREMENTAL).toBe('MJE_INCREMENTAL');
  });

  it('has CLOSE_TASK_SYNC value', () => {
    expect(JobName.CLOSE_TASK_SYNC).toBe('CLOSE_TASK_SYNC');
  });

  it('has ATR_DATA_LOAD value', () => {
    expect(JobName.ATR_DATA_LOAD).toBe('ATR_DATA_LOAD');
  });
});

// ---------------------------------------------------------------------------
// recordJobStart
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.recordJobStart', () => {
  it('returns inserted id on success', async () => {
    mockPoolQuery.mockResolvedValue({ rows: [{ id: 42 }], rowCount: 1 });

    const id = await dataLoadStatusService.recordJobStart('MJE_INCREMENTAL', { env: 'prod' });

    expect(id).toBe(42);
    expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockPoolQuery.mock.calls[0] as [string, any[]];
    expect(sql).toContain('INSERT INTO data_load_status');
    expect(params[0]).toBe('MJE_INCREMENTAL');
  });

  it('works without details argument', async () => {
    mockPoolQuery.mockResolvedValue({ rows: [{ id: 7 }], rowCount: 1 });

    const id = await dataLoadStatusService.recordJobStart('CLOSE_TASK_SYNC');

    expect(id).toBe(7);
  });

  it('throws when DB throws', async () => {
    mockPoolQuery.mockRejectedValue(new Error('DB error') as never);

    await expect(dataLoadStatusService.recordJobStart('MJE_INCREMENTAL')).rejects.toThrow('DB error');
  });
});

// ---------------------------------------------------------------------------
// recordJobSuccess
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.recordJobSuccess', () => {
  it('calls pool.query with correct params', async () => {
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await dataLoadStatusService.recordJobSuccess(42, 500, { extra: 'info' });

    const [sql, params] = mockPoolQuery.mock.calls[0] as [string, any[]];
    expect(sql).toContain('UPDATE data_load_status');
    expect(params[0]).toBe(42);
    expect(params[1]).toBe(500);
  });

  it('works with no rowsAffected and no details', async () => {
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await dataLoadStatusService.recordJobSuccess(10);

    const [, params] = mockPoolQuery.mock.calls[0] as [string, any[]];
    expect(params[1]).toBeNull();
  });

  it('throws when DB throws', async () => {
    mockPoolQuery.mockRejectedValue(new Error('Update failed') as never);

    await expect(dataLoadStatusService.recordJobSuccess(1)).rejects.toThrow('Update failed');
  });
});

// ---------------------------------------------------------------------------
// recordJobFailure
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.recordJobFailure', () => {
  it('calls pool.query with error message', async () => {
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await dataLoadStatusService.recordJobFailure(99, 'Something went wrong', 0, {});

    const [sql, params] = mockPoolQuery.mock.calls[0] as [string, any[]];
    expect(sql).toContain('UPDATE data_load_status');
    expect(params[0]).toBe(99);
    expect(params[1]).toBe('Something went wrong');
  });

  it('works with only required params', async () => {
    mockPoolQuery.mockResolvedValue({ rows: [], rowCount: 1 });

    await dataLoadStatusService.recordJobFailure(3, 'error msg');

    const [, params] = mockPoolQuery.mock.calls[0] as [string, any[]];
    expect(params[2]).toBeNull();
  });

  it('throws when DB throws', async () => {
    mockPoolQuery.mockRejectedValue(new Error('Update failed') as never);

    await expect(dataLoadStatusService.recordJobFailure(1, 'err')).rejects.toThrow('Update failed');
  });
});

// ---------------------------------------------------------------------------
// getLatestStatus
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.getLatestStatus', () => {
  it('returns the latest status record', async () => {
    const fakeRow = { id: 1, job_name: 'MJE_INCREMENTAL', status: 'success' };
    mockExecuteQuery.mockResolvedValue({ rows: [fakeRow], rowCount: 1 });

    const result = await dataLoadStatusService.getLatestStatus('MJE_INCREMENTAL');

    expect(result).toEqual(fakeRow);
    expect(mockExecuteQuery).toHaveBeenCalledWith(expect.stringContaining('data_load_status'), [
      'MJE_INCREMENTAL',
    ]);
  });

  it('returns null when no record found', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const result = await dataLoadStatusService.getLatestStatus('UNKNOWN');

    expect(result).toBeNull();
  });

  it('returns null and does not throw when DB throws', async () => {
    mockExecuteQuery.mockRejectedValue(new Error('DB error') as never);

    const result = await dataLoadStatusService.getLatestStatus('MJE_INCREMENTAL');

    expect(result).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// getAllLatestStatuses
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.getAllLatestStatuses', () => {
  it('returns all latest status rows', async () => {
    const fakeRows = [
      { id: 1, job_name: 'MJE_INCREMENTAL', status: 'success' },
      { id: 2, job_name: 'CLOSE_TASK_SYNC', status: 'running' },
    ];
    mockExecuteQuery.mockResolvedValue({ rows: fakeRows, rowCount: 2 });

    const result = await dataLoadStatusService.getAllLatestStatuses();

    expect(result).toEqual(fakeRows);
  });

  it('returns empty array when no records', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const result = await dataLoadStatusService.getAllLatestStatuses();

    expect(result).toEqual([]);
  });

  it('returns empty array and does not throw when DB throws', async () => {
    mockExecuteQuery.mockRejectedValue(new Error('DB error') as never);

    const result = await dataLoadStatusService.getAllLatestStatuses();

    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// getJobHistory
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.getJobHistory', () => {
  it('returns history rows for a job', async () => {
    const fakeRows = [{ id: 3 }, { id: 2 }, { id: 1 }];
    mockExecuteQuery.mockResolvedValue({ rows: fakeRows, rowCount: 3 });

    const result = await dataLoadStatusService.getJobHistory('MJE_INCREMENTAL', 5);

    expect(result).toEqual(fakeRows);
    const [, params] = mockExecuteQuery.mock.calls[0] as [string, any[]];
    expect(params[0]).toBe('MJE_INCREMENTAL');
    expect(params[1]).toBe(5);
  });

  it('uses default limit of 10 when not provided', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    await dataLoadStatusService.getJobHistory('MJE_INCREMENTAL');

    const [, params] = mockExecuteQuery.mock.calls[0] as [string, any[]];
    expect(params[1]).toBe(10);
  });

  it('returns empty array and does not throw when DB throws', async () => {
    mockExecuteQuery.mockRejectedValue(new Error('DB error') as never);

    const result = await dataLoadStatusService.getJobHistory('MJE_INCREMENTAL');

    expect(result).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// hasRecentFailure
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.hasRecentFailure', () => {
  it('returns true when a recent failure exists', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [{ has_failure: true }], rowCount: 1 });

    const result = await dataLoadStatusService.hasRecentFailure('MJE_INCREMENTAL', 24);

    expect(result).toBe(true);
  });

  it('returns false when no recent failure', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [{ has_failure: false }], rowCount: 1 });

    const result = await dataLoadStatusService.hasRecentFailure('MJE_INCREMENTAL', 24);

    expect(result).toBe(false);
  });

  it('uses default hoursAgo of 24 when not provided', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [{ has_failure: false }], rowCount: 1 });

    await dataLoadStatusService.hasRecentFailure('MJE_INCREMENTAL');

    expect(mockExecuteQuery).toHaveBeenCalledWith(
      expect.stringContaining('24 hours'),
      ['MJE_INCREMENTAL']
    );
  });

  it('returns false and does not throw when DB throws', async () => {
    mockExecuteQuery.mockRejectedValue(new Error('DB error') as never);

    const result = await dataLoadStatusService.hasRecentFailure('MJE_INCREMENTAL');

    expect(result).toBe(false);
  });

  it('returns false when rows are empty', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const result = await dataLoadStatusService.hasRecentFailure('MJE_INCREMENTAL');

    expect(result).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// cleanupOldRecords
// ---------------------------------------------------------------------------

describe('dataLoadStatusService.cleanupOldRecords', () => {
  it('returns the number of deleted rows', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 5 });

    const deleted = await dataLoadStatusService.cleanupOldRecords(100);

    expect(deleted).toBe(5);
  });

  it('uses default keepPerJob of 100 when not provided', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    await dataLoadStatusService.cleanupOldRecords();

    const [, params] = mockExecuteQuery.mock.calls[0] as [string, any[]];
    expect(params[0]).toBe(100);
  });

  it('returns 0 when nothing was deleted', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: 0 });

    const deleted = await dataLoadStatusService.cleanupOldRecords();

    expect(deleted).toBe(0);
  });

  it('returns 0 and does not throw when DB throws', async () => {
    mockExecuteQuery.mockRejectedValue(new Error('DB error') as never);

    const deleted = await dataLoadStatusService.cleanupOldRecords();

    expect(deleted).toBe(0);
  });

  it('handles null rowCount by returning 0', async () => {
    mockExecuteQuery.mockResolvedValue({ rows: [], rowCount: null });

    const deleted = await dataLoadStatusService.cleanupOldRecords();

    expect(deleted).toBe(0);
  });
});

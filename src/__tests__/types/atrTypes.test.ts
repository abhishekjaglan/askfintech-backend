import { jest } from '@jest/globals';

import type {
  ATR4KPISummary,
  DrilldownResult,
  ATR2DrilldownRow,
  ATR4DrilldownRow,
  ATRFilters,
} from '../../types/atrTypes';
import {
  VALUE_THRESHOLDS,
  AGING_BUCKETS,
  DAYS_LATE_BUCKETS,
  REJECTION_BUCKETS,
  STATUS_DETAILED_ORDER,
} from '../../types/atrTypes';

describe('ATR4KPISummary type', () => {
  it('accepts object with open_items, total_amount, avg_days_open', () => {
    const summary: ATR4KPISummary = {
      items_by_status: [{ status: 'Open', count: 10 }],
      value_by_status: [{ status: 'Open', net_amount: 5000, abs_amount: 5000 }],
      total_items: 30,
      open_items: 10,
      total_amount: 8000,
      avg_days_open: 14.5,
    };

    expect(summary.total_items).toBe(30);
    expect(summary.open_items).toBe(10);
    expect(summary.total_amount).toBe(8000);
    expect(summary.avg_days_open).toBe(14.5);
  });

  it('allows null avg_days_open', () => {
    const summary: ATR4KPISummary = {
      items_by_status: [],
      value_by_status: [],
      total_items: 0,
      open_items: 0,
      total_amount: 0,
      avg_days_open: null,
    };

    expect(summary.avg_days_open).toBeNull();
  });

  it('does not have total_abs_value (removed field)', () => {
    const summary: ATR4KPISummary = {
      items_by_status: [],
      value_by_status: [],
      total_items: 0,
      open_items: 0,
      total_amount: 0,
      avg_days_open: null,
    };

    expect((summary as any).total_abs_value).toBeUndefined();
  });
});

describe('DrilldownResult type', () => {
  it('includes total field for ATR2 drilldown', () => {
    const result: DrilldownResult<ATR2DrilldownRow> = {
      rows: [],
      total: 500,
      hasMore: false,
      nextCursor: null,
    };

    expect(result.total).toBe(500);
    expect(result.hasMore).toBe(false);
    expect(result.nextCursor).toBeNull();
  });

  it('includes total field for ATR4 drilldown', () => {
    const result: DrilldownResult<ATR4DrilldownRow> = {
      rows: [],
      total: 300,
      hasMore: true,
      nextCursor: 100,
    };

    expect(result.total).toBe(300);
    expect(result.hasMore).toBe(true);
    expect(result.nextCursor).toBe(100);
  });

  it('does not have totalEstimate (removed field)', () => {
    const result: DrilldownResult<ATR2DrilldownRow> = {
      rows: [],
      total: 100,
      hasMore: false,
      nextCursor: null,
    };

    expect((result as any).totalEstimate).toBeUndefined();
  });
});

describe('ATRFilters type', () => {
  it('accepts all optional filter fields', () => {
    const filters: ATRFilters = {
      period: '202401',
      source: 'NCR',
      region: 'NAMER',
      orgUnit: 'Accenture',
      department: 'GL',
      status: 'Open',
      statusDetailed: 'With Preparer',
      riskRating: 'Key',
      rejectionStatus: 'Rejected',
      overdueStatus: 'Overdue',
      ledger: 'GL001',
      company: 'NCR Corp',
      accountId: 'ACC-001',
      preparer: 'Alice',
      reviewer1: 'Bob',
      reviewer2: 'Charlie',
      accountType: 'Cash',
      itemType: 'Balance Explanation',
      impact: 'Balance Sheet',
      reconcilingItemType: 'Timing Variance',
      valueThreshold: '$<10K',
      frequency: 'Monthly',
      cursor: 100,
      limit: 1000,
    };

    expect(filters.source).toBe('NCR');
    expect(filters.period).toBe('202401');
    expect(filters.valueThreshold).toBe('$<10K');
  });

  it('accepts empty object (all filters optional)', () => {
    const filters: ATRFilters = {};
    expect(filters).toEqual({});
  });
});

describe('ATR constants', () => {
  it('VALUE_THRESHOLDS contains expected values', () => {
    expect(VALUE_THRESHOLDS).toContain('$<10K');
    expect(VALUE_THRESHOLDS).toContain('$10K-100K');
    expect(VALUE_THRESHOLDS).toContain('$>100K');
    expect(VALUE_THRESHOLDS).toHaveLength(3);
  });

  it('AGING_BUCKETS contains expected values', () => {
    expect(AGING_BUCKETS).toContain('Current');
    expect(AGING_BUCKETS).toContain('1-30 Days');
    expect(AGING_BUCKETS).toContain('31-60 Days');
    expect(AGING_BUCKETS).toContain('61-90 Days');
    expect(AGING_BUCKETS).toContain('91-180 Days');
    expect(AGING_BUCKETS).toContain('180+ Days');
    expect(AGING_BUCKETS).toHaveLength(6);
  });

  it('REJECTION_BUCKETS contains expected values', () => {
    expect(REJECTION_BUCKETS).toContain('Once');
    expect(REJECTION_BUCKETS).toContain('Twice');
    expect(REJECTION_BUCKETS).toContain('3 Times');
    expect(REJECTION_BUCKETS).toContain('5+ Times');
    expect(REJECTION_BUCKETS).toHaveLength(4);
  });

  it('DAYS_LATE_BUCKETS contains expected values', () => {
    expect(DAYS_LATE_BUCKETS).toContain('1');
    expect(DAYS_LATE_BUCKETS).toContain('5-30');
    expect(DAYS_LATE_BUCKETS).toContain('30+');
  });

  it('STATUS_DETAILED_ORDER has correct sequence', () => {
    expect(STATUS_DETAILED_ORDER[0]).toBe('With Preparer');
    expect(STATUS_DETAILED_ORDER[STATUS_DETAILED_ORDER.length - 1]).toBe('Closed (Auto)');
  });
});

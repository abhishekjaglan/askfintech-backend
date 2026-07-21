/**
 * CATM Analytics Types
 */

export type Granularity = 'header' | 'line' | 'batch';

export type ThresholdColumn = 'net' | 'debit' | 'credit' | 'smart';

export interface CATMFilters {
    dateFrom?: string;
    dateTo?: string;
    ledgerName?: string;
    ledgerCurrency?: string;
    jeSource?: string;
    jeCategory?: string;
    segment1?: string;
    segment3?: string;
    actType?: string;
    createdBy?: string;
    period?: string;
    periodName?: string;
    periodYear?: string;
    includeReversals?: string;
    dollarBucket?: string;
    dollarBucketColumn?: ThresholdColumn;
}

/**
 * Job status type
 */
export type JobStatus = 'running' | 'success' | 'failed';

/**
 * Data load status record
 */
export interface DataLoadStatus {
    id: number;
    job_name: string;
    status: JobStatus;
    started_at: string;
    completed_at?: string;
    error_message?: string;
    rows_affected?: number;
    details?: Record<string, any>;
}

/**
 * Job names enum for type safety
 */
export enum JobName {
    MJE_INCREMENTAL = 'MJE_INCREMENTAL',
    CLOSE_TASK_SYNC = 'CLOSE_TASK_SYNC',
    ATR_DATA_LOAD = 'ATR_DATA_LOAD',
    REVPRO_LOAD = 'REVPRO_LOAD',
}

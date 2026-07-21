/**
 * Close Task Data Synchronization Job
 * Fetches data from Azure Blob Storage and syncs to PostgreSQL
 * Runs every 30 minutes during month-end close windows
 */

import fs from 'fs';
import path from 'path';
import os from 'os';
import { parse } from 'csv-parse/sync';
import { BlobServiceClient } from '@azure/storage-blob';
import { TableClient } from '@azure/data-tables';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';
import { PostgresWriteConnection } from '../../shared/database/postgres.js';
import { dataLoadStatusService } from '../../modules/data-load/dataLoadStatusService.js';
import { JobName } from '../../modules/data-load/dataLoadStatusTypes.js';
import { emailService } from '../../modules/email/emailService.js';

interface CloseTaskRow {
    CLOSE_DAY: string;
    NAME: string;
    PARENT: string;
    SCHEDULED_COMPLETION_TIME: string;
    'END_DATE__DEVIATION_': string;
    ACTUAL_COMPLETION_TIME: string;
    ASSIGNEE: string;
    MODULE: string;
    STATUS: string;
}

interface JobExecutionResult {
    success: boolean;
    recordsProcessed: number;
    errorCount: number;
    message: string;
    executionTime: number;
}

export class CloseTaskDataSyncJob {
    private readonly containerName = 'month-end-close-task';
    private readonly blobName = 'close-task-data.csv';
    private readonly localFileName = 'close-task-data.csv';
    private isRunning = false;

    constructor() {
        logger.info('🔧 CloseTaskDataSyncJob initialized');
    }

    /**
     * Get the current period (MM-YYYY) based on business logic
     */
    private getPeriod(): string {
        const now = new Date();
        let day = now.getDate();
        let monthNum = now.getMonth() + 1; // 1-12
        let yearNum = now.getFullYear();

        let month = monthNum.toString().padStart(2, '0');
        let year = yearNum.toString();

        if (day > 20) {
            return `${month}-${year}`;
        } else {
            if (month === '01') {
                return `12-${yearNum - 1}`;
            } else {
                const prevMonth = monthNum - 1;
                const prevMonthStr = prevMonth.toString().padStart(2, '0');
                return `${prevMonthStr}-${year}`;
            }
        }
    }

    /**
     * Check if current date is within the month-end close window
     */
    private isInCloseWindow(): boolean {
        const now = new Date();
        const day = now.getDate();
        const month = now.getMonth() + 1;
        const year = now.getFullYear();
        
        const daysInMonth = new Date(year, month, 0).getDate();
        const isInWindow = day <= 20 || day >= daysInMonth - 1;
        
        logger.info(`📅 Date check: ${year}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`);
        logger.info(`📅 Close window active: ${isInWindow} (day ${day} of ${daysInMonth})`);
        
        return isInWindow;
    }

    /**
     * Parse timestamp from CSV format
     */
    private parseTimestamp(value: string): string | null {
        if (!value || value.trim() === '') return null;
        
        const cleaned = value.replace(' T: ', ' ').trim();
        const date = new Date(cleaned);
        
        if (isNaN(date.getTime())) {
            logger.warn(`Invalid timestamp: ${value}`);
            return null;
        }
        
        return cleaned;
    }

    /**
     * Clean string value
     */
    private cleanString(value: string): string | null {
        if (!value || value.trim() === '') return null;
        return value.trim();
    }

    /**
     * Download CSV file from Azure Blob Storage
     */
    private async downloadFromAzure(): Promise<string> {
        logger.info('☁️  Connecting to Azure Blob Storage...');
        
        const connectionString = config.azure_blob_storage_connection_string_source;
        if (!connectionString) {
            throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
        }
        
        const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
        const containerClient = blobServiceClient.getContainerClient(this.containerName);
        const blobClient = containerClient.getBlobClient(this.blobName);
        
        const exists = await blobClient.exists();
        if (!exists) {
            throw new Error(`Blob not found: ${this.containerName}/${this.blobName}`);
        }
        
        const tmpDir = os.tmpdir();
        const localFilePath = path.join(tmpDir, this.localFileName);
        
        if (fs.existsSync(localFilePath)) {
            logger.info(`🧹 Removing existing file: ${localFilePath}`);
            fs.unlinkSync(localFilePath);
        }
        
        logger.info(`📥 Downloading ${this.blobName} from ${this.containerName}...`);
        await blobClient.downloadToFile(localFilePath);
        
        const properties = await blobClient.getProperties();
        const sizeKB = ((properties.contentLength || 0) / 1024).toFixed(2);
        logger.info(`✅ Downloaded ${sizeKB} KB to ${localFilePath}`);
        
        return localFilePath;
    }

    /**
     * Load data from CSV into PostgreSQL
     */
    private async loadDataFromCSV(csvPath: string): Promise<{ successCount: number; errorCount: number }> {
        logger.info('📂 Reading CSV data...');
        
        const csvContent = fs.readFileSync(csvPath, 'utf-8');
        const records: CloseTaskRow[] = parse(csvContent, {
            columns: true,
            skip_empty_lines: true,
            trim: true
        });
        
        logger.info(`📊 Found ${records.length} records in CSV`);
        
        const client = await PostgresWriteConnection.getClient();
        
        try {
            logger.info('🔗 Connected to PostgreSQL');
            
            // Clear existing data
            logger.info('🧹 Clearing existing data...');
            try {
                await client.query('TRUNCATE TABLE close_tasks RESTART IDENTITY');
                logger.info('✅ Table truncated and sequence reset');
            } catch (error: any) {
                logger.warn(`⚠️  TRUNCATE failed (${error.code}): ${error.message}`);
                logger.info('🔄 Falling back to DELETE...');
                await client.query('DELETE FROM close_tasks');
                
                try {
                    await client.query('ALTER SEQUENCE close_tasks_id_seq RESTART WITH 1');
                    logger.info('✅ Sequence reset via ALTER');
                } catch (seqError) {
                    logger.warn('⚠️  Could not reset sequence (continuing)');
                }
            }
            
            // Start transaction for inserts
            await client.query('BEGIN');
            
            const insertQuery = `
                INSERT INTO close_tasks (
                    close_day, name, parent, scheduled_completion_time,
                    end_date_deviation, actual_completion_time, assignee, module, status, period, load_time
                ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            `;
            
            let successCount = 0;
            let errorCount = 0;
            const periodValue = this.getPeriod();
            const loadTimeValue = new Date();
            
            for (const record of records) {
                try {
                    const closeDayValue = this.cleanString(record.CLOSE_DAY);
                    const values = [
                        closeDayValue === 'NULL' ? null : closeDayValue,
                        this.cleanString(record.NAME),
                        this.cleanString(record.PARENT),
                        this.parseTimestamp(record.SCHEDULED_COMPLETION_TIME),
                        this.cleanString(record['END_DATE__DEVIATION_']),
                        this.parseTimestamp(record.ACTUAL_COMPLETION_TIME),
                        this.cleanString(record.ASSIGNEE),
                        this.cleanString(record.MODULE),
                        this.cleanString(record.STATUS),
                        periodValue,
                        loadTimeValue
                    ];
                    
                    await client.query(insertQuery, values);
                    successCount++;
                } catch (error: any) {
                    if (errorCount < 3) {
                        logger.error(`Error inserting record "${record.NAME}": ${error.message}`);
                    }
                    errorCount++;
                }
            }
            
            await client.query('COMMIT');
            
            logger.info(`✅ Data loading complete! Success: ${successCount}, Errors: ${errorCount}`);
            
            return { successCount, errorCount };
            
        } catch (error: any) {
            await client.query('ROLLBACK');
            logger.error(`❌ Error loading data: ${String(error?.message || error)}`);
            throw error;
        } finally {
            client.release();
        }
    }

    /**
     * Store raw CSV data in Azure Table Storage for time-series analysis
     */
    private async storeInTableStorage(csvPath: string): Promise<void> {
        logger.info('📊 Archiving data to Azure Table Storage...');
        
        try {
            const connectionString = config.azure_blob_storage_connection_string_target;
            if (!connectionString) {
                logger.warn('⚠️ AZURE_BLOB_STORAGE_CONNECTION_STRING_TARGET is not configured, skipping archive');
                return;
            }

            const tableName = 'CloseTaskSyncHistory';
            const tableClient = TableClient.fromConnectionString(connectionString, tableName);
            
            // Ensure table exists
            try {
                await tableClient.createTable();
                logger.info(`📁 Table ${tableName} ensured/created`);
            } catch (error: any) {
                if (error.statusCode !== 409) { // 409 means already exists
                    throw error;
                }
            }
            
            const csvContent = fs.readFileSync(csvPath, 'utf-8');
            const timestamp = new Date().toISOString();
            const period = this.getPeriod();
            
            // Azure Table Storage has a 64KB limit per property. 
            // We split the CSV into ~30KB chunks to be safe with UTF-16 encoding.
            const CHUNK_SIZE = 30000;
            const chunks: { [key: string]: string } = {};
            
            for (let i = 0, chunkIdx = 1; i < csvContent.length; i += CHUNK_SIZE, chunkIdx++) {
                const key = `Data_${chunkIdx.toString().padStart(2, '0')}`;
                chunks[key] = csvContent.substring(i, i + CHUNK_SIZE);
            }
            
            // Create an entity for Table Storage
            const entity = {
                partitionKey: 'CloseTaskSync',
                rowKey: timestamp,
                Period: period,
                LoadTime: timestamp,
                RecordsCount: csvContent.split('\n').filter(line => line.trim()).length - 1,
                ChunkCount: Object.keys(chunks).length,
                ...chunks
            };
            
            await tableClient.createEntity(entity);
            logger.info(`✅ Data archived to Table Storage (${Object.keys(chunks).length} chunks) with RowKey: ${timestamp}`);
            
        } catch (error: any) {
            logger.error(`❌ Failed to archive to Table Storage: ${error.message}`);
        }
    }

    /**
     * Execute the job
     */
    async execute(): Promise<JobExecutionResult> {
        const startTime = Date.now();
        const startedAt = new Date();
        let jobStatusId: number | null = null;
        
        // Prevent concurrent executions
        if (this.isRunning) {
            logger.warn('⚠️  Job is already running, skipping this execution');
            return {
                success: false,
                recordsProcessed: 0,
                errorCount: 0,
                message: 'Job already running',
                executionTime: 0
            };
        }

        this.isRunning = true;
        let localFilePath: string | null = null;
        
        try {
            logger.info('🚀 Starting Close Task Data Sync Job...');
            logger.info(`⏰ Execution time: ${new Date().toLocaleString()}`);
            
            // Check if we're in the close window
            if (!this.isInCloseWindow()) {
                logger.info('⏸️  Job will not run - outside close task window');
                return {
                    success: true,
                    recordsProcessed: 0,
                    errorCount: 0,
                    message: 'Skipped - outside close window',
                    executionTime: Date.now() - startTime
                };
            }
            
            logger.info('✅ Close window is active - proceeding with data sync');

            // Record job start in status table
            try {
                jobStatusId = await dataLoadStatusService.recordJobStart(JobName.CLOSE_TASK_SYNC, {
                    container: this.containerName,
                    dataFile: this.blobName,
                });
            } catch (err) {
                logger.warn('⚠️ Failed to record job start status (continuing with job):', err);
            }
            
            // Download from Azure
            localFilePath = await this.downloadFromAzure();
            
            // Load into PostgreSQL
            const { successCount, errorCount } = await this.loadDataFromCSV(localFilePath);
            
            // Archive to Table Storage for time-series analysis
            await this.storeInTableStorage(localFilePath);
            
            const executionTime = Date.now() - startTime;
            logger.info(`🎉 Job completed successfully in ${(executionTime / 1000).toFixed(2)}s`);

            // Record success status
            if (jobStatusId) {
                try {
                    await dataLoadStatusService.recordJobSuccess(jobStatusId, successCount, {
                        elapsed: `${(executionTime / 1000).toFixed(1)}s`,
                        errorCount,
                    });
                } catch (err) {
                    logger.warn('⚠️ Failed to record job success status:', err);
                }
            }
            
            return {
                success: true,
                recordsProcessed: successCount,
                errorCount,
                message: 'Data sync completed successfully',
                executionTime
            };
            
        } catch (error: any) {
            const executionTime = Date.now() - startTime;
            const errorMessage = String(error?.message || error);
            logger.error(`❌ Job failed: ${errorMessage}`);

            // Record failure status
            if (jobStatusId) {
                try {
                    await dataLoadStatusService.recordJobFailure(jobStatusId, errorMessage, 0, {
                        elapsed: `${(executionTime / 1000).toFixed(1)}s`,
                    });
                } catch (err) {
                    logger.warn('⚠️ Failed to record job failure status:', err);
                }
            }

            // Send email alert
            try {
                await emailService.sendDataLoadAlert({
                    jobName: 'Close Task Data Sync',
                    error: errorMessage,
                    startedAt,
                    failedAt: new Date(),
                    rowsProcessed: 0,
                    additionalInfo: {
                        container: this.containerName,
                        dataFile: this.blobName,
                    },
                });
            } catch (emailErr) {
                logger.warn('⚠️ Failed to send alert email:', emailErr);
            }
            
            return {
                success: false,
                recordsProcessed: 0,
                errorCount: 0,
                message: `Job failed: ${errorMessage}`,
                executionTime
            };
        } finally {
            // Cleanup temporary file
            if (localFilePath && fs.existsSync(localFilePath)) {
                fs.unlinkSync(localFilePath);
                logger.info(`🧹 Cleaned up temporary file: ${localFilePath}`);
            }
            
            this.isRunning = false;
        }
    }

    /**
     * Get job status
     */
    getStatus(): { isRunning: boolean } {
        return { isRunning: this.isRunning };
    }
}

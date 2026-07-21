/**
 * ATR Data Load Job
 * Scheduled every 3 hours ET (America/New_York).
 *
 * Downloads ATR CSV files from Azure Blob Storage (container: arcs)
 * and loads into PostgreSQL tables (account_reconciliations_atr2, reconciliation_details_atr4).
 *
 * Handles both NCR (Atleos) and CATM (CardTronics) data sources.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { parse } from 'csv-parse';
import pg from 'pg';
import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';
import { PostgresWriteConnection } from '../../shared/database/postgres.js';
import { dataLoadStatusService } from '../../modules/data-load/dataLoadStatusService.js';
import { JobName } from '../../modules/data-load/dataLoadStatusTypes.js';
import { emailService } from '../../modules/email/emailService.js';

// ─── Azure Blob Configuration ──────────────────────────────────────────────────
const CONTAINER_NAME = 'arcs';
const BATCH_SIZE = 500;

// Temp directory for downloaded files
const TMP_DIR = process.platform === 'win32'
    ? path.join(os.tmpdir(), 'atr-data')
    : '/tmp/atr-data';

// ─── Types ─────────────────────────────────────────────────────────────────────
type ATRType = 'ATR2' | 'ATR4';
type SourceType = 'NCR' | 'CATM';

interface FileInfo {
    blobName: string;
    localPath: string;
    atrType: ATRType;
    sourceType: SourceType;
}

// ─── Parsers ───────────────────────────────────────────────────────────────────
function parsePeriodToYearMonth(period: string | undefined): number | null {
    if (!period || period.trim() === '') return null;
    const trimmed = period.trim();

    const fullMonthMatch = trimmed.match(/^(\w+)\s+(\d{4})$/);
    if (fullMonthMatch) {
        const monthName = fullMonthMatch[1]!.toLowerCase();
        const year = parseInt(fullMonthMatch[2]!, 10);
        const monthMap: Record<string, number> = {
            january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
            july: 7, august: 8, september: 9, october: 10, november: 11, december: 12
        };
        const month = monthMap[monthName];
        if (month && year) return year * 100 + month;
    }

    const shortMonthMatch = trimmed.match(/^(\w+)-(\d{4})$/);
    if (shortMonthMatch) {
        const monthName = shortMonthMatch[1]!.toLowerCase();
        const year = parseInt(shortMonthMatch[2]!, 10);
        const monthMap: Record<string, number> = {
            jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
            jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
        };
        const month = monthMap[monthName];
        if (month && year) return year * 100 + month;
    }

    return null;
}

function parseAmountWithCurrency(value: string | undefined): { amount: number | null; currency: string | null } {
    if (!value || value.trim() === '') {
        return { amount: null, currency: null };
    }
    const trimmed = value.trim();
    const match = trimmed.match(/^(-?[\d,]+\.?\d*)\s+([A-Z]{3})$/);
    if (match) {
        const numStr = match[1]!.replace(/,/g, '');
        const amount = parseFloat(numStr);
        const currency = match[2]!;
        return { amount: isNaN(amount) ? null : amount, currency };
    }
    const numOnly = parseFloat(trimmed.replace(/,/g, ''));
    if (!isNaN(numOnly)) {
        return { amount: numOnly, currency: null };
    }
    return { amount: null, currency: null };
}

function parseDate(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
        return trimmed.substring(0, 10);
    }
    return null;
}

function cleanString(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    return value.trim();
}

function parseInteger(value: string | undefined): number | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const num = parseInt(value.trim(), 10);
    return isNaN(num) ? null : num;
}

function parseDecimal(value: string | undefined): number | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const num = parseFloat(value.trim().replace(/,/g, ''));
    return isNaN(num) ? null : num;
}

// ─── ATR2 Column Mapping ───────────────────────────────────────────────────────
interface ATR2Record {
    source: SourceType;
    period: string | null;
    period_year_month: number | null;
    status: string | null;
    status_detailed: string | null;
    risk_rating: string | null;
    region: string | null;
    region_controller: string | null;
    department: string | null;
    organizational_unit: string | null;
    ledger: string | null;
    company: string | null;
    account: string | null;
    analysis: string | null;
    intercompany: string | null;
    account_id: string | null;
    name: string | null;
    preparer: string | null;
    reviewer_1: string | null;
    reviewer_2: string | null;
    preparer_frequency: string | null;
    functional_currency: string | null;
    source_system_balance_functional: number | null;
    source_system_balance_functional_currency: string | null;
    source_system_balance_reporting: number | null;
    source_system_balance_reporting_currency: string | null;
    preparer_end_date: string | null;
    reviewer_1_end_date: string | null;
    reviewer_2_end_date: string | null;
    preparer_end_date_actual: string | null;
    reviewer_1_end_date_actual: string | null;
    reviewer_2_end_date_actual: string | null;
    days_overdue: number | null;
    rejections_count: number | null;
    adjustments_to_source_system: number | null;
    adjustments_to_source_system_currency: string | null;
}

function mapATR2NCRRecord(record: Record<string, string>): ATR2Record {
    const funcBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__FUNCTIO']);
    const reportBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__REPORTI']);
    const adjustments = parseAmountWithCurrency(record['ADJUSTMENTS_TO_SOURCE_SYSTEM__REPORT']);

    return {
        source: 'NCR',
        period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: cleanString(record['STATUS']),
        status_detailed: cleanString(record['STATUS__DETAILED_']),
        // NCR source now provides a dedicated RISK_RATING column (Low/Medium/High);
        // fall back to the legacy KEY_NON_KEY column for older files that don't have it yet.
        risk_rating: cleanString(record['RISK_RATING']) ?? cleanString(record['KEY_NON_KEY']),
        region: cleanString(record['REGION']),
        region_controller: cleanString(record['REGION_CONTROLLER']),
        department: cleanString(record['DEPARTMENT']),
        organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        ledger: cleanString(record['LEDGER']),
        company: cleanString(record['COMPANY']),
        account: cleanString(record['ACCOUNT']),
        analysis: cleanString(record['ANALYSIS']),
        intercompany: cleanString(record['INTERCOMPANY']),
        account_id: cleanString(record['ACCOUNT_ID']),
        name: cleanString(record['NAME']),
        preparer: cleanString(record['PREPARER']),
        reviewer_1: cleanString(record['REVIEWER_1']),
        reviewer_2: cleanString(record['REVIEWER_2']),
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        functional_currency: cleanString(record['FUNCTIONAL_CURRENCY']),
        source_system_balance_functional: funcBalance.amount,
        source_system_balance_functional_currency: funcBalance.currency,
        source_system_balance_reporting: reportBalance.amount,
        source_system_balance_reporting_currency: reportBalance.currency,
        preparer_end_date: parseDate(record['PREPARER_END_DATE']),
        reviewer_1_end_date: parseDate(record['REVIEWER_1_END_DATE']),
        reviewer_2_end_date: parseDate(record['REVIEWER_2_END_DATE']),
        preparer_end_date_actual: parseDate(record['PREPARER_END_DATE__ACTUAL_']),
        reviewer_1_end_date_actual: parseDate(record['REVIEWER_1_END_DATE__ACTUAL_']),
        reviewer_2_end_date_actual: parseDate(record['REVIEWER_2_END_DATE__ACTUAL_']),
        days_overdue: parseInteger(record['DAYS_OVERDUE']),
        rejections_count: parseInteger(record['REJECTIONS__COUNT_']),
        adjustments_to_source_system: adjustments.amount,
        adjustments_to_source_system_currency: adjustments.currency,
    };
}

function mapATR2CATMRecord(record: Record<string, string>): ATR2Record {
    const balance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE']);
    const adjustments = parseAmountWithCurrency(record['ADJUSTMENTS_TO_SOURCE_SYSTEM']);

    return {
        source: 'CATM',
        period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: cleanString(record['STATUS']),
        status_detailed: cleanString(record['STATUS__DETAILED_']),
        risk_rating: cleanString(record['RISK_RATING']),
        region: null,
        region_controller: null,
        department: null,
        organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        ledger: null,
        company: null,
        account: null,
        analysis: null,
        intercompany: null,
        account_id: cleanString(record['ACCOUNT_ID']),
        name: cleanString(record['NAME']),
        preparer: cleanString(record['PREPARER']),
        reviewer_1: cleanString(record['REVIEWER_1']),
        reviewer_2: cleanString(record['REVIEWER_2']),
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        functional_currency: null,
        source_system_balance_functional: balance.amount,
        source_system_balance_functional_currency: balance.currency,
        source_system_balance_reporting: null,
        source_system_balance_reporting_currency: null,
        preparer_end_date: parseDate(record['PREPARER_END_DATE']),
        reviewer_1_end_date: parseDate(record['REVIEWER_1_END_DATE']),
        reviewer_2_end_date: parseDate(record['REVIEWER_2_END_DATE']),
        preparer_end_date_actual: parseDate(record['PREPARER_END_DATE__ACTUAL_']),
        reviewer_1_end_date_actual: parseDate(record['REVIEWER_1_END_DATE__ACTUAL_']),
        reviewer_2_end_date_actual: parseDate(record['REVIEWER_2_END_DATE__ACTUAL_']),
        days_overdue: parseInteger(record['DAYS_OVERDUE']),
        rejections_count: parseInteger(record['REJECTIONS__COUNT_']),
        adjustments_to_source_system: adjustments.amount,
        adjustments_to_source_system_currency: adjustments.currency,
    };
}

// ─── ATR4 Column Mapping ───────────────────────────────────────────────────────
interface ATR4Record {
    source: SourceType;
    period: string | null;
    period_year_month: number | null;
    status: string | null;
    status_detailed: string | null;
    risk_rating: string | null;
    region: string | null;
    department: string | null;
    organizational_unit: string | null;
    company: string | null;
    account_id: string | null;
    name: string | null;
    account_type: string | null;
    method: string | null;
    preparer: string | null;
    reviewer_1: string | null;
    reviewer_2: string | null;
    rejections_count: number | null;
    reviewer_1_rejections_count: number | null;
    reviewer_2_rejections_count: number | null;
    preparer_frequency: string | null;
    type: string | null;
    source_system_balance_functional: number | null;
    source_system_balance_functional_currency: string | null;
    source_system_balance_reporting: number | null;
    source_system_balance_reporting_currency: string | null;
    amount_functional: number | null;
    amount_reporting: number | null;
    transaction_date: string | null;
    close_date: string | null;
    period_close_date: string | null;
    period_end_date: string | null;
    short_description: string | null;
    long_description: string | null;
    age: number | null;
    days_overdue: number | null;
    impact: string | null;
    reconciling_item_type: string | null;
    unexplained_difference: number | null;
    unexplained_difference_currency: string | null;
}

function mapATR4NCRRecord(record: Record<string, string>): ATR4Record {
    const funcBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__FUNCTIONAL_']);
    const reportBalance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE__REPORTING_']);

    return {
        source: 'NCR',
        period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: null,
        status_detailed: cleanString(record['STATUS__DETAILED_']),
        // NCR source now provides a dedicated RISK_RATING column (Low/Medium/High);
        // fall back to the legacy KEY_NON_KEY column for older files that don't have it yet.
        risk_rating: cleanString(record['RISK_RATING']) ?? cleanString(record['KEY_NON_KEY']),
        region: cleanString(record['REGION']),
        department: cleanString(record['DEPARTMENT']),
        organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        company: cleanString(record['COMPANY']),
        account_id: cleanString(record['ACCOUNT_ID']),
        name: cleanString(record['NAME']),
        account_type: cleanString(record['ACCOUNT_TYPE']),
        method: cleanString(record['METHOD']),
        preparer: cleanString(record['PREPARER']),
        reviewer_1: cleanString(record['REVIEWER_1']),
        reviewer_2: cleanString(record['REVIEWER_2']),
        rejections_count: parseInteger(record['REJECTIONS__COUNT_']),
        reviewer_1_rejections_count: parseInteger(record['REVIEWER_1_REJECTIONS__COUNT_']),
        reviewer_2_rejections_count: parseInteger(record['REVIEWER_2_REJECTIONS__COUNT_']),
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        type: cleanString(record['TYPE']),
        source_system_balance_functional: funcBalance.amount,
        source_system_balance_functional_currency: funcBalance.currency,
        source_system_balance_reporting: reportBalance.amount,
        source_system_balance_reporting_currency: reportBalance.currency,
        amount_functional: parseDecimal(record['AMOUNT__FUNCTIONAL_']),
        amount_reporting: parseDecimal(record['AMOUNT__REPORTING_']),
        transaction_date: parseDate(record['TRANSACTION_DATE']),
        close_date: parseDate(record['CLOSE_DATE']),
        period_close_date: parseDate(record['PERIOD_CLOSE_DATE']),
        period_end_date: parseDate(record['PERIOD_END_DATE']),
        short_description: cleanString(record['SHORT_DESCRIPTION']),
        long_description: cleanString(record['LONG_DESCRIPTION']),
        age: parseInteger(record['AGE']),
        days_overdue: parseInteger(record['DAYS_OVERDUE']),
        impact: cleanString(record['IMPACT']),
        reconciling_item_type: cleanString(record['RECONCILING_ITEM_TYPE']),
        unexplained_difference: null,
        unexplained_difference_currency: null,
    };
}

function mapATR4CATMRecord(record: Record<string, string>): ATR4Record {
    const balance = parseAmountWithCurrency(record['SOURCE_SYSTEM_BALANCE']);
    const unexplained = parseAmountWithCurrency(record['UNEXPLAINED_DIFFERENCE']);

    return {
        source: 'CATM',
        period: cleanString(record['PERIOD']),
        period_year_month: parsePeriodToYearMonth(record['PERIOD']),
        status: cleanString(record['STATUS']),
        status_detailed: cleanString(record['STATUS__DETAILED_']),
        risk_rating: cleanString(record['RISK_RATING']),
        region: null,
        department: null,
        organizational_unit: cleanString(record['ORGANIZATIONAL_UNIT']),
        company: cleanString(record['COMPANY']),
        account_id: cleanString(record['ACCOUNT_ID']),
        name: cleanString(record['NAME']),
        account_type: cleanString(record['ACCOUNT_TYPE']),
        method: null,
        preparer: cleanString(record['PREPARER']),
        reviewer_1: cleanString(record['REVIEWER_1']),
        reviewer_2: cleanString(record['REVIEWER_2']),
        rejections_count: null,
        reviewer_1_rejections_count: null,
        reviewer_2_rejections_count: null,
        preparer_frequency: cleanString(record['PREPARER_FREQUENCY']),
        type: cleanString(record['TYPE']),
        source_system_balance_functional: balance.amount,
        source_system_balance_functional_currency: balance.currency,
        source_system_balance_reporting: null,
        source_system_balance_reporting_currency: null,
        amount_functional: parseDecimal(record['AMOUNT']),
        amount_reporting: null,
        transaction_date: parseDate(record['TRANSACTION_DATE']),
        close_date: parseDate(record['CLOSE_DATE']),
        period_close_date: null,
        period_end_date: null,
        short_description: cleanString(record['SHORT_DESCRIPTION']),
        long_description: cleanString(record['LONG_DESCRIPTION']),
        age: parseInteger(record['AGE']),
        days_overdue: null,
        impact: null,
        reconciling_item_type: null,
        unexplained_difference: unexplained.amount,
        unexplained_difference_currency: unexplained.currency,
    };
}

// ─── SQL Column Lists ──────────────────────────────────────────────────────────
const ATR2_COLUMNS = [
    'source', 'period', 'period_year_month', 'status', 'status_detailed', 'risk_rating',
    'region', 'region_controller', 'department', 'organizational_unit',
    'ledger', 'company', 'account', 'analysis', 'intercompany',
    'account_id', 'name', 'preparer', 'reviewer_1', 'reviewer_2',
    'preparer_frequency', 'functional_currency',
    'source_system_balance_functional', 'source_system_balance_functional_currency',
    'source_system_balance_reporting', 'source_system_balance_reporting_currency',
    'preparer_end_date', 'reviewer_1_end_date', 'reviewer_2_end_date',
    'preparer_end_date_actual', 'reviewer_1_end_date_actual', 'reviewer_2_end_date_actual',
    'days_overdue', 'rejections_count',
    'adjustments_to_source_system', 'adjustments_to_source_system_currency'
];

const ATR4_COLUMNS = [
    'source', 'period', 'period_year_month', 'status', 'status_detailed', 'risk_rating',
    'region', 'department', 'organizational_unit', 'company',
    'account_id', 'name', 'account_type', 'method',
    'preparer', 'reviewer_1', 'reviewer_2',
    'rejections_count', 'reviewer_1_rejections_count', 'reviewer_2_rejections_count',
    'preparer_frequency', 'type',
    'source_system_balance_functional', 'source_system_balance_functional_currency',
    'source_system_balance_reporting', 'source_system_balance_reporting_currency',
    'amount_functional', 'amount_reporting',
    'transaction_date', 'close_date', 'period_close_date', 'period_end_date',
    'short_description', 'long_description',
    'age', 'days_overdue', 'impact', 'reconciling_item_type',
    'unexplained_difference', 'unexplained_difference_currency'
];

function recordToValues(record: ATR2Record | ATR4Record, columns: string[]): any[] {
    return columns.map(col => (record as any)[col] ?? null);
}

// ─── Job Class ─────────────────────────────────────────────────────────────────
export class ATRDataLoadJob {
    private isRunning = false;

    constructor() {
        logger.info('🔧 ATRDataLoadJob initialized');
    }

    async execute(): Promise<void> {
        if (this.isRunning) {
            logger.warn('⚠️  ATR Data Load: previous run still in progress — skipping this trigger');
            return;
        }

        this.isRunning = true;
        const startTime = Date.now();
        const startedAt = new Date();
        let jobStatusId: number | null = null;
        let totalRowsProcessed = 0;

        logger.info('═══════════════════════════════════════════════════════════');
        logger.info('   🔄 ATR Data Load Job — starting                        ');
        logger.info(`   Triggered: ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`);
        logger.info('═══════════════════════════════════════════════════════════');

        const files: FileInfo[] = [];

        try {
            // Record job start in status table
            try {
                jobStatusId = await dataLoadStatusService.recordJobStart(JobName.ATR_DATA_LOAD, {
                    container: CONTAINER_NAME,
                });
            } catch (err) {
                logger.warn('⚠️ Failed to record job start status (continuing with job):', err);
            }

            logger.info(`   Container: ${CONTAINER_NAME}`);
            logger.info(`   Batch size: ${BATCH_SIZE} rows/INSERT`);

            const blobServiceClient = this.getBlobServiceClient();
            const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);

            // List and download ATR blobs
            const blobNames = await this.listATRBlobs(containerClient);

            if (blobNames.length === 0) {
                logger.warn('No ATR files found in Azure Storage');
                if (jobStatusId) {
                    await dataLoadStatusService.recordJobSuccess(jobStatusId, 0, {
                        message: 'No ATR files found',
                    });
                }
                return;
            }

            logger.info(`📋 Found ${blobNames.length} ATR file(s) to load:`);
            blobNames.forEach(b => logger.info(`   - ${b}`));

            // Download all files
            for (const blobName of blobNames) {
                const localFilename = blobName.toUpperCase().endsWith('.CSV')
                    ? path.basename(blobName)
                    : `${path.basename(blobName)}.csv`;
                const localPath = path.join(TMP_DIR, localFilename);
                await this.downloadBlob(containerClient, blobName, localPath);
                const info = this.parseFileInfo(blobName, localPath);
                if (info) {
                    files.push(info);
                }
            }

            // Load data into PostgreSQL
            totalRowsProcessed = await this.loadData(files);

            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            logger.info(`✅ ATR Data Load Job completed in ${elapsed}s`);
            logger.info(`   Total rows loaded: ${totalRowsProcessed.toLocaleString()}`);

            // Record success status
            if (jobStatusId) {
                try {
                    await dataLoadStatusService.recordJobSuccess(jobStatusId, totalRowsProcessed, {
                        elapsed: `${elapsed}s`,
                        filesProcessed: files.length,
                    });
                } catch (err) {
                    logger.warn('⚠️ Failed to record job success status:', err);
                }
            }
        } catch (error: any) {
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            const errorMessage = String(error?.message || error);
            logger.error(`❌ ATR Data Load Job failed after ${elapsed}s: ${errorMessage}`);

            // Record failure status
            if (jobStatusId) {
                try {
                    await dataLoadStatusService.recordJobFailure(jobStatusId, errorMessage, totalRowsProcessed, {
                        elapsed: `${elapsed}s`,
                        filesProcessed: files.length,
                    });
                } catch (err) {
                    logger.warn('⚠️ Failed to record job failure status:', err);
                }
            }

            // Send email alert
            try {
                await emailService.sendDataLoadAlert({
                    jobName: 'ATR Data Load',
                    error: errorMessage,
                    startedAt,
                    failedAt: new Date(),
                    rowsProcessed: totalRowsProcessed,
                    additionalInfo: {
                        container: CONTAINER_NAME,
                        filesProcessed: files.length,
                    },
                });
            } catch (emailErr) {
                logger.warn('⚠️ Failed to send email alert:', emailErr);
            }
            // Do not rethrow — a failed load should not crash the scheduler
        } finally {
            // Cleanup temp files
            this.cleanupTempFiles(files);
            this.isRunning = false;
        }
    }

    private getBlobServiceClient(): BlobServiceClient {
        const connectionString = config.azure_blob_storage_connection_string_source;
        if (!connectionString) {
            throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
        }
        return BlobServiceClient.fromConnectionString(connectionString);
    }

    private async listATRBlobs(containerClient: ContainerClient): Promise<string[]> {
        const blobs: string[] = [];

        logger.info(`📋 Listing blobs in container "${CONTAINER_NAME}"...`);

        for await (const blob of containerClient.listBlobsFlat()) {
            const upper = blob.name.toUpperCase();
            const baseName = upper.endsWith('.CSV') ? upper.slice(0, -4) : upper;
            const isATR = baseName.startsWith('ATR2') || baseName.startsWith('ATR4');
            if (isATR) {
                blobs.push(blob.name);
            }
        }

        logger.info(`   Found ${blobs.length} ATR blob(s)`);
        return blobs;
    }

    private async downloadBlob(containerClient: ContainerClient, blobName: string, localPath: string): Promise<void> {
        const blobClient = containerClient.getBlobClient(blobName);

        const exists = await blobClient.exists();
        if (!exists) {
            throw new Error(`Blob not found: ${blobName}`);
        }

        // Ensure directory exists
        const dir = path.dirname(localPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        // Remove existing file
        if (fs.existsSync(localPath)) {
            fs.unlinkSync(localPath);
        }

        logger.info(`📥 Downloading ${blobName}...`);
        await blobClient.downloadToFile(localPath);

        const stats = fs.statSync(localPath);
        const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);
        logger.info(`   Downloaded ${sizeMB} MB`);
    }

    private parseFileInfo(blobName: string, localPath: string): FileInfo | null {
        const filename = path.basename(blobName);
        const baseName = filename.toUpperCase().replace(/\.CSV$/, '');

        let atrType: ATRType;
        let sourceType: SourceType;

        if (baseName.startsWith('ATR2')) {
            atrType = 'ATR2';
        } else if (baseName.startsWith('ATR4')) {
            atrType = 'ATR4';
        } else {
            return null;
        }

        sourceType = baseName.includes('_CATM_') ? 'CATM' : 'NCR';

        return { blobName, localPath, atrType, sourceType };
    }

    private async loadData(files: FileInfo[]): Promise<number> {
        const client = await PostgresWriteConnection.getClient();

        let totalSuccess = 0;

        try {
            logger.info('🔗 Connected to PostgreSQL');

            const atr2Files = files.filter(f => f.atrType === 'ATR2');
            const atr4Files = files.filter(f => f.atrType === 'ATR4');

            // Truncate tables before loading
            if (atr2Files.length > 0) {
                await client.query('TRUNCATE TABLE account_reconciliations_atr2 RESTART IDENTITY');
                logger.info('🧹 Truncated account_reconciliations_atr2');
            }
            if (atr4Files.length > 0) {
                await client.query('TRUNCATE TABLE reconciliation_details_atr4 RESTART IDENTITY');
                logger.info('🧹 Truncated reconciliation_details_atr4');
            }

            // Load ATR2 files
            if (atr2Files.length > 0) {
                logger.info(`\n📊 Loading ${atr2Files.length} ATR2 file(s)...`);
                for (const fileInfo of atr2Files) {
                    const result = await this.loadATR2File(client, fileInfo);
                    totalSuccess += result.success;
                }
            }

            // Load ATR4 files
            if (atr4Files.length > 0) {
                logger.info(`\n📊 Loading ${atr4Files.length} ATR4 file(s)...`);
                for (const fileInfo of atr4Files) {
                    const result = await this.loadATR4File(client, fileInfo);
                    totalSuccess += result.success;
                }
            }

            logger.info('\n🎉 ATR data loading from Azure complete!');
        } finally {
            client.release();
        }

        return totalSuccess;
    }

    private async loadATR2File(client: pg.PoolClient, fileInfo: FileInfo): Promise<{ success: number; errors: number }> {
        const { localPath, blobName, sourceType } = fileInfo;

        logger.info(`📂 Loading ATR2: ${blobName} (source: ${sourceType})`);

        const colList = ATR2_COLUMNS.map(c => `"${c}"`).join(', ');
        const colCount = ATR2_COLUMNS.length;

        let success = 0;
        let errors = 0;
        let batch: any[][] = [];

        const mapRecord = sourceType === 'NCR' ? mapATR2NCRRecord : mapATR2CATMRecord;

        return new Promise((resolve, reject) => {
            const parser = fs.createReadStream(localPath, { encoding: 'utf-8' })
                .pipe(parse({
                    columns: true,
                    skip_empty_lines: true,
                    trim: true,
                    bom: true,
                    relax_column_count: true,
                    relax_quotes: true,
                    skip_records_with_error: false,
                }));

            parser.on('data', async (row: Record<string, string>) => {
                const record = mapRecord(row);
                const values = recordToValues(record, ATR2_COLUMNS);
                batch.push(values);

                if (batch.length >= BATCH_SIZE) {
                    parser.pause();
                    const result = await this.insertBatch(client, batch, 'account_reconciliations_atr2', colList, colCount);
                    success += result.success;
                    errors += result.errors;
                    batch = [];
                    parser.resume();
                }
            });

            parser.on('end', async () => {
                if (batch.length > 0) {
                    const result = await this.insertBatch(client, batch, 'account_reconciliations_atr2', colList, colCount);
                    success += result.success;
                    errors += result.errors;
                }
                logger.info(`✅ ${blobName}: ${success} rows loaded, ${errors} errors`);
                resolve({ success, errors });
            });

            parser.on('error', (err) => {
                logger.error(`CSV parse error: ${err}`);
                reject(err);
            });
        });
    }

    private async loadATR4File(client: pg.PoolClient, fileInfo: FileInfo): Promise<{ success: number; errors: number }> {
        const { localPath, blobName, sourceType } = fileInfo;

        logger.info(`📂 Loading ATR4: ${blobName} (source: ${sourceType})`);

        const colList = ATR4_COLUMNS.map(c => `"${c}"`).join(', ');
        const colCount = ATR4_COLUMNS.length;

        let success = 0;
        let errors = 0;
        let batch: any[][] = [];

        const mapRecord = sourceType === 'NCR' ? mapATR4NCRRecord : mapATR4CATMRecord;

        return new Promise((resolve, reject) => {
            const parser = fs.createReadStream(localPath, { encoding: 'utf-8' })
                .pipe(parse({
                    columns: true,
                    skip_empty_lines: true,
                    trim: true,
                    bom: true,
                    relax_column_count: true,
                    relax_quotes: true,
                    skip_records_with_error: false,
                }));

            parser.on('data', async (row: Record<string, string>) => {
                const record = mapRecord(row);
                const values = recordToValues(record, ATR4_COLUMNS);
                batch.push(values);

                if (batch.length >= BATCH_SIZE) {
                    parser.pause();
                    const result = await this.insertBatch(client, batch, 'reconciliation_details_atr4', colList, colCount);
                    success += result.success;
                    errors += result.errors;
                    batch = [];
                    parser.resume();
                }
            });

            parser.on('end', async () => {
                if (batch.length > 0) {
                    const result = await this.insertBatch(client, batch, 'reconciliation_details_atr4', colList, colCount);
                    success += result.success;
                    errors += result.errors;
                }
                logger.info(`✅ ${blobName}: ${success} rows loaded, ${errors} errors`);
                resolve({ success, errors });
            });

            parser.on('error', (err) => {
                logger.error(`CSV parse error: ${err}`);
                reject(err);
            });
        });
    }

    private async insertBatch(
        client: pg.PoolClient,
        batch: any[][],
        tableName: string,
        colList: string,
        colCount: number
    ): Promise<{ success: number; errors: number }> {
        try {
            const rowClauses: string[] = [];
            for (let r = 0; r < batch.length; r++) {
                const placeholders = Array.from(
                    { length: colCount },
                    (_, i) => `$${r * colCount + i + 1}`,
                );
                rowClauses.push(`(${placeholders.join(', ')})`);
            }
            const query = `INSERT INTO ${tableName} (${colList}) VALUES ${rowClauses.join(', ')}`;
            await client.query(query, batch.flat());
            return { success: batch.length, errors: 0 };
        } catch (err: any) {
            logger.warn(`Batch insert failed: ${err.message}`);

            // Slow path: retry each row individually
            let success = 0;
            let errors = 0;
            const singlePlaceholders = Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ');
            const singleQuery = `INSERT INTO ${tableName} (${colList}) VALUES (${singlePlaceholders})`;

            for (const values of batch) {
                try {
                    await client.query(singleQuery, values);
                    success++;
                } catch (rowErr: any) {
                    errors++;
                    if (errors <= 10) {
                        logger.warn(`Row insert error: ${rowErr.message}`);
                    }
                }
            }
            return { success, errors };
        }
    }

    private cleanupTempFiles(files: FileInfo[]): void {
        logger.info('🧹 Cleaning up temp files...');
        for (const file of files) {
            try {
                if (fs.existsSync(file.localPath)) {
                    fs.unlinkSync(file.localPath);
                }
            } catch (err) {
                logger.warn(`Failed to delete temp file ${file.localPath}: ${err}`);
            }
        }

        // Try to remove temp directory if empty
        try {
            if (fs.existsSync(TMP_DIR)) {
                const remaining = fs.readdirSync(TMP_DIR);
                if (remaining.length === 0) {
                    fs.rmdirSync(TMP_DIR);
                }
            }
        } catch { /* ignore */ }
    }
}

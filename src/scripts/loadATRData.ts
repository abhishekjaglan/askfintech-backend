/**
 * Data Loader Script for ATR (Account Reconciliation) Data from Azure Storage
 * Downloads ATR CSV files from Azure Blob Storage and loads into PostgreSQL.
 * 
 * Handles both NCR (Atleos) and CATM (CardTronics) data sources, identified by filename pattern.
 * 
 * Usage:
 *   npm run atr:load-data                           # Load all ATR files from Azure
 *   npx ts-node src/scripts/loadATRData.ts --period 01-26  # Load specific period only
 * 
 * Azure Storage:
 *   Container: arcs
 *   Blob pattern: ATR2_*.csv, ATR2_CATM_*.csv, ATR4_*.csv, ATR4_CATM_*.csv
 * 
 * Environment variables:
 *   AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE - Azure Storage connection string
 *   POSTGRES_WRITE_USER - PostgreSQL write user (default: rag_user)
 *   POSTGRES_WRITE_PASSWORD - PostgreSQL write password
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parse } from 'csv-parse';
import pg from 'pg';
import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';

configDotenv();

const { Pool } = pg;

// -------------------------------------------------------------------
// Configuration
// -------------------------------------------------------------------

const CONTAINER_NAME = 'arcs';
const BATCH_SIZE = 500;

// Temp directory for downloaded files
const TMP_DIR = process.platform === 'win32' 
    ? path.join(os.tmpdir(), 'atr-data')
    : '/tmp/atr-data';

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------

type ATRType = 'ATR2' | 'ATR4';
type SourceType = 'NCR' | 'CATM';

interface FileInfo {
    blobName: string;
    localPath: string;
    atrType: ATRType;
    sourceType: SourceType;
}

// -------------------------------------------------------------------
// Parsers (same as loadATRDataLocal.ts)
// -------------------------------------------------------------------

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

// -------------------------------------------------------------------
// ATR2 Column Mapping
// -------------------------------------------------------------------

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

// -------------------------------------------------------------------
// ATR4 Column Mapping
// -------------------------------------------------------------------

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

// -------------------------------------------------------------------
// SQL Column Lists
// -------------------------------------------------------------------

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

// -------------------------------------------------------------------
// Azure Blob Operations
// -------------------------------------------------------------------

function parseFileInfo(blobName: string, localPath: string): FileInfo | null {
    const filename = path.basename(blobName);
    // Strip .csv extension if present before checking prefix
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

async function listATRBlobs(containerClient: ContainerClient, periodFilter?: string): Promise<string[]> {
    const blobs: string[] = [];
    
    logger.info(`📋 Listing blobs in container "${CONTAINER_NAME}"...`);
    
    for await (const blob of containerClient.listBlobsFlat()) {
        const upper = blob.name.toUpperCase();
        // Blobs may or may not have a .csv extension (e.g., "ATR2_01-26" or "ATR2_01-26.csv")
        const baseName = upper.endsWith('.CSV') ? upper.slice(0, -4) : upper;
        const isATR = baseName.startsWith('ATR2') || baseName.startsWith('ATR4');
        
        if (isATR) {
            // Optional period filter (e.g., "01-26")
            if (periodFilter) {
                const normalizedFilter = periodFilter.replace(/[_-]/g, '').toLowerCase();
                const normalizedName = blob.name.replace(/[_-]/g, '').toLowerCase();
                if (!normalizedName.includes(normalizedFilter)) {
                    continue;
                }
            }
            blobs.push(blob.name);
        }
    }
    
    logger.info(`   Found ${blobs.length} ATR blob(s)`);
    return blobs;
}

async function downloadBlob(containerClient: ContainerClient, blobName: string, localPath: string): Promise<void> {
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

// -------------------------------------------------------------------
// Data Loading
// -------------------------------------------------------------------

async function loadATR2File(client: pg.PoolClient, fileInfo: FileInfo): Promise<{ success: number; errors: number }> {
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
                const result = await insertBatch(client, batch, 'account_reconciliations_atr2', colList, colCount);
                success += result.success;
                errors += result.errors;
                batch = [];
                parser.resume();
            }
        });
        
        parser.on('end', async () => {
            if (batch.length > 0) {
                const result = await insertBatch(client, batch, 'account_reconciliations_atr2', colList, colCount);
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

async function loadATR4File(client: pg.PoolClient, fileInfo: FileInfo): Promise<{ success: number; errors: number }> {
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
                const result = await insertBatch(client, batch, 'reconciliation_details_atr4', colList, colCount);
                success += result.success;
                errors += result.errors;
                batch = [];
                parser.resume();
            }
        });
        
        parser.on('end', async () => {
            if (batch.length > 0) {
                const result = await insertBatch(client, batch, 'reconciliation_details_atr4', colList, colCount);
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

async function insertBatch(
    client: pg.PoolClient,
    batch: any[][],
    tableName: string,
    colList: string,
    colCount: number
): Promise<{ success: number; errors: number }> {
    // Fast path: single multi-row INSERT (no transaction - autocommit)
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
        // Log the ACTUAL error that caused the batch to fail
        logger.warn(`Batch insert failed: ${err.message}`);
        
        // Slow path: retry each row individually (no transaction - autocommit per row)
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
                    // Log first 10 row errors with more detail
                    logger.warn(`Row insert error: ${rowErr.message}`);
                    if (errors === 1) {
                        // Log sample row data for debugging
                        logger.warn(`Sample failed row (first 5 values): ${JSON.stringify(values.slice(0, 5))}`);
                    }
                }
            }
        }
        return { success, errors };
    }
}

// -------------------------------------------------------------------
// Cleanup
// -------------------------------------------------------------------

function cleanupTempFiles(files: FileInfo[]): void {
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

// -------------------------------------------------------------------
// Main
// -------------------------------------------------------------------

async function main() {
    const args = process.argv.slice(2);
    let periodFilter: string | undefined;
    let appendMode = false;
    
    // Parse args: --period 01-26, --append
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--period' && args[i + 1]) {
            periodFilter = args[i + 1];
            i++;
        } else if (args[i] === '--append') {
            appendMode = true;
        }
    }
    
    // Connect to Azure
    logger.info('☁️  Connecting to Azure Blob Storage...');
    
    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) {
        throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
    }
    
    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);
    
    // List ATR blobs
    const blobNames = await listATRBlobs(containerClient, periodFilter);
    
    if (blobNames.length === 0) {
        logger.warn('No ATR files found in Azure Storage');
        return;
    }
    
    logger.info(`📋 Found ${blobNames.length} ATR file(s) to load:`);
    blobNames.forEach(b => logger.info(`   - ${b}`));
    
    // Download all files
    const files: FileInfo[] = [];
    for (const blobName of blobNames) {
        // Always use .csv extension locally so csv-parse can stream it correctly
        const localFilename = blobName.toUpperCase().endsWith('.CSV')
            ? path.basename(blobName)
            : `${path.basename(blobName)}.csv`;
        const localPath = path.join(TMP_DIR, localFilename);
        await downloadBlob(containerClient, blobName, localPath);
        const info = parseFileInfo(blobName, localPath);
        if (info) {
            files.push(info);
        }
    }
    
    // Connect to PostgreSQL
    const pool = new Pool({
        host: config.postgres_host,
        port: config.postgres_port,
        database: config.postgres_db,
        user: process.env.POSTGRES_WRITE_USER || 'rag_user',
        password: process.env.POSTGRES_WRITE_PASSWORD || 'rag_password123',
    });
    const client = await pool.connect();
    
    try {
        logger.info('🔗 Connected to PostgreSQL');
        
        const atr2Files = files.filter(f => f.atrType === 'ATR2');
        const atr4Files = files.filter(f => f.atrType === 'ATR4');
        
        // TRUNCATE tables unless --append is specified
        if (!appendMode) {
            logger.info('🧹 Truncating existing data (use --append to keep existing data)...');
            if (atr2Files.length > 0) {
                await client.query('TRUNCATE TABLE account_reconciliations_atr2 RESTART IDENTITY');
                logger.info('   Truncated account_reconciliations_atr2');
            }
            if (atr4Files.length > 0) {
                await client.query('TRUNCATE TABLE reconciliation_details_atr4 RESTART IDENTITY');
                logger.info('   Truncated reconciliation_details_atr4');
            }
        } else {
            logger.info('📝 Append mode: keeping existing data');
        }
        
        let totalATR2Success = 0;
        let totalATR2Errors = 0;
        let totalATR4Success = 0;
        let totalATR4Errors = 0;
        
        // Load ATR2 files (no outer transaction - autocommit per batch)
        if (atr2Files.length > 0) {
            logger.info(`\n📊 Loading ${atr2Files.length} ATR2 file(s)...`);
            
            for (const fileInfo of atr2Files) {
                const result = await loadATR2File(client, fileInfo);
                totalATR2Success += result.success;
                totalATR2Errors += result.errors;
            }
            
            logger.info(`✅ ATR2 total: ${totalATR2Success} rows loaded, ${totalATR2Errors} errors`);
        }
        
        // Load ATR4 files (no outer transaction - autocommit per batch)
        if (atr4Files.length > 0) {
            logger.info(`\n📊 Loading ${atr4Files.length} ATR4 file(s)...`);
            
            for (const fileInfo of atr4Files) {
                const result = await loadATR4File(client, fileInfo);
                totalATR4Success += result.success;
                totalATR4Errors += result.errors;
            }
            
            logger.info(`✅ ATR4 total: ${totalATR4Success} rows loaded, ${totalATR4Errors} errors`);
        }
        
        logger.info('\n🎉 ATR data loading from Azure complete!');
        logger.info(`   ATR2: ${totalATR2Success} rows`);
        logger.info(`   ATR4: ${totalATR4Success} rows`);
        
    } catch (err) {
        logger.error(`Fatal error: ${err}`);
        throw err;
    } finally {
        client.release();
        await pool.end();
        
        // Cleanup temp files
        logger.info('🧹 Cleaning up temp files...');
        cleanupTempFiles(files);
    }
}

main().catch((err) => {
    logger.error(`Script failed: ${err}`);
    process.exit(1);
});

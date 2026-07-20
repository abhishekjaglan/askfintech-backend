/**
 * Data Loader Script for CATM Manual Journal Entries from Azure Storage
 * Downloads CATM CSV files from Azure Blob Storage and loads into PostgreSQL.
 * 
 * Usage:
 *   npm run catm:load-data                    # Load all CATM files from Azure
 *   npm run catm:load-data -- --append        # Append without truncating
 * 
 * Azure Storage:
 *   Container: mje
 *   Blob prefix: catm/
 * 
 * Environment variables:
 *   AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE - Azure Storage connection string
 *   POSTGRES_WRITE_{ENV}_USER - PostgreSQL write user (see shared/utils/config.ts)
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

const CONTAINER_NAME = 'mje';
const BLOB_PREFIX = 'catm/';
const BATCH_SIZE = 500;

// Temp directory for downloaded files
const TMP_DIR = process.platform === 'win32' 
    ? path.join(os.tmpdir(), 'catm-data')
    : '/tmp/catm-data';

// -------------------------------------------------------------------
// Parsers
// -------------------------------------------------------------------

function parseDatetime(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const date = new Date(value.trim());
    if (isNaN(date.getTime())) return null;
    return date.toISOString();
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

function parsePeriodParts(periodValue: string | null): { year: number | null; month: number | null } {
    if (!periodValue) return { year: null, month: null };
    const trimmed = periodValue.trim();
    const match = /^([A-Za-z]{3})-(\d{2})$/.exec(trimmed);
    if (!match) return { year: null, month: null };
    const monthToken = match[1];
    const yearToken = match[2];
    if (!monthToken || !yearToken) return { year: null, month: null };

    const monthMap: Record<string, number> = {
        JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
        JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
    };
    const month = monthMap[monthToken.toUpperCase()];
    if (!month) return { year: null, month: null };

    const shortYear = parseInt(yearToken, 10);
    if (Number.isNaN(shortYear)) return { year: null, month: null };

    return { year: 2000 + shortYear, month };
}

function parseSegments(value: string | undefined): Array<string | null> {
    const cleaned = cleanString(value);
    if (!cleaned) return [null, null, null, null, null, null, null];
    const parts = cleaned.split('-').map((p) => p.trim());
    const segments = Array.from({ length: 7 }, (_, idx) => cleanString(parts[idx]));
    return segments;
}

function normalizeHeaders(headers: string[]): string[] {
    const seen = new Map<string, number>();
    return headers.map((raw) => {
        const header = raw.trim();
        const count = (seen.get(header) || 0) + 1;
        seen.set(header, count);

        if (header === 'LEDGER_ID' && count === 1) return 'LEDGER_ID_SCOPE';
        if (header === 'LEDGER_ID' && count === 2) return 'LEDGER_ID';
        return count === 1 ? header : `${header}_${count}`;
    });
}

function mapRecordToValues(record: Record<string, string>): any[] {
    const period = cleanString(record['PERIOD']) ?? cleanString(record['PERIOD_NAME']);
    const periodName = cleanString(record['PERIOD_NAME']) ?? period;
    const periodParts = parsePeriodParts(periodName);
    const [segment1, segment2, segment3, segment4, segment5, segment6, segment7] = parseSegments(record['CONCATENATED_SEGMENTS']);

    return [
        cleanString(record['SOURCE']),
        period,
        cleanString(record['LEDGER_ID']), // Uses the second (actual) LEDGER_ID header
        cleanString(record['JE_HEADER_ID']),
        cleanString(record['JRNL_NAME']),
        cleanString(record['JRNL_DESC']),
        cleanString(record['JRNL_HEADER_CURR']),
        cleanString(record['JRNL_HEADER_CURR']) ?? cleanString(record['JRNL_LN_CURR']),
        parseDatetime(record['POSTED_DATE']),
        cleanString(record['STATUS']),
        cleanString(record['JE_SOURCE']),
        cleanString(record['JE_CATEGORY']),
        cleanString(record['CREATED_BY']),
        parseDatetime(record['H_CREATION_DATE']),
        periodName,
        periodParts.year,
        periodParts.month,
        parseInteger(record['JE_LINE_NUM']),
        cleanString(record['JRNL_LN_CURR']),
        cleanString(record['JRNL_LINE_DESC']),
        parseDatetime(record['EFF_DATE']),
        parseDecimal(record['ACCOUNTED_DR']),
        parseDecimal(record['ACCOUNTED_CR']),
        parseDecimal(record['ENTERED_DR']),
        parseDecimal(record['ENTERED_CR']),
        cleanString(record['JE_BATCH_ID']),
        cleanString(record['BATCH_NAME']),
        segment1,
        segment2,
        segment3,
        segment4,
        segment5,
        segment6,
        segment7,
        cleanString(record['APPR_EMP_ID']),
        cleanString(record['ACT_TYPE']),
        parseDatetime(record['H_LAST_UPDATED_DATE']),
        cleanString(record['H_LAST_UPDATED_BY']),
        parseDatetime(record['FOREIGN_EXCHANGE_DATE']),
        cleanString(record['FOREIGN_EXCHANGE_METHOD']),
        cleanString(record['ACCRUAL_REV_STATUS']),
        cleanString(record['ACCRUAL_REV_JE_HEADER_ID']),
        cleanString(record['ACCRUAL_REV_PERIOD_NAME']),
        cleanString(record['TIME_POSTED']),
        cleanString(record['JE_CATEGORY_NAME']),
        cleanString(record['LANGUAGE']),
        cleanString(record['SOURCE_LANG']),
        cleanString(record['USER_JE_CATEGORY_NAME']),
        cleanString(record['DESCRIPTION']),
        cleanString(record['LEDGER_NAME']),
        parseDecimal(record['FOREIGN_EXCHANGE_RATE']),
    ];
}

// -------------------------------------------------------------------
// Column definitions
// -------------------------------------------------------------------

const CATM_COLUMNS = [
    'source', 'period', 'ledger_id', 'je_header_id', 'jrnl_name', 'jrnl_desc',
    'jrnl_header_curr', 'ledger_currency', 'posted_date', 'status', 'je_source', 'je_category',
    'created_by', 'h_creation_date', 'period_name', 'period_year', 'period_num', 'je_line_num',
    'jrnl_ln_curr', 'jrnl_line_desc', 'eff_date', 'accounted_dr', 'accounted_cr', 'entered_dr', 'entered_cr',
    'je_batch_id', 'batch_name', 'segment1', 'segment2', 'segment3', 'segment4', 'segment5', 'segment6', 'segment7',
    'appr_emp_id', 'act_type', 'h_last_updated_date', 'h_last_updated_by', 'foreign_exchange_date', 'foreign_exchange_method',
    'accrual_rev_status', 'accrual_rev_je_header_id', 'accrual_rev_period_name', 'time_posted', 'je_category_name',
    'language', 'source_lang', 'user_je_category_name', 'description', 'ledger_name', 'foreign_exchange_rate',
];


// -------------------------------------------------------------------
// Azure Blob Operations
// -------------------------------------------------------------------

interface FileInfo {
    blobName: string;
    localPath: string;
}

async function listCATMBlobs(containerClient: ContainerClient): Promise<string[]> {
    const blobs: string[] = [];
    
    logger.info(`📋 Listing blobs in container "${CONTAINER_NAME}" with prefix "${BLOB_PREFIX}"...`);
    
    for await (const blob of containerClient.listBlobsFlat({ prefix: BLOB_PREFIX })) {
        if (blob.name.toLowerCase().endsWith('.csv')) {
            blobs.push(blob.name);
        }
    }
    
    logger.info(`   Found ${blobs.length} CATM CSV file(s)`);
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

async function insertBatch(
    client: pg.PoolClient,
    batch: any[][],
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
        const query = `INSERT INTO catm_manual_journal_entries (${colList}) VALUES ${rowClauses.join(', ')}`;
        await client.query(query, batch.flat());
        return { success: batch.length, errors: 0 };
    } catch (err: any) {
        // Log the ACTUAL error that caused the batch to fail
        logger.warn(`Batch insert failed: ${err.message}`);
        
        // Slow path: retry each row individually (no transaction - autocommit per row)
        let success = 0;
        let errors = 0;
        const singlePlaceholders = Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ');
        const singleQuery = `INSERT INTO catm_manual_journal_entries (${colList}) VALUES (${singlePlaceholders})`;
        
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

async function loadCATMFile(client: pg.PoolClient, fileInfo: FileInfo): Promise<{ success: number; errors: number }> {
    const { localPath, blobName } = fileInfo;
    
    logger.info(`📂 Loading CATM file: ${blobName}`);
    
    const colList = CATM_COLUMNS.join(', ');
    const colCount = CATM_COLUMNS.length;
    
    let success = 0;
    let errors = 0;
    let batch: any[][] = [];
    
    return new Promise((resolve, reject) => {
        const parser = fs.createReadStream(localPath, { encoding: 'utf-8' })
            .pipe(parse({
                columns: normalizeHeaders,
                skip_empty_lines: true,
                trim: true,
                bom: true,
                relax_column_count: true,
                relax_quotes: true,
                skip_records_with_error: false,
            }));
        
        parser.on('data', async (row: Record<string, string>) => {
            const values = mapRecordToValues(row);
            batch.push(values);
            
            if (batch.length >= BATCH_SIZE) {
                parser.pause();
                const result = await insertBatch(client, batch, colList, colCount);
                success += result.success;
                errors += result.errors;
                batch = [];
                parser.resume();
            }
        });
        
        parser.on('end', async () => {
            if (batch.length > 0) {
                const result = await insertBatch(client, batch, colList, colCount);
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
    let appendMode = false;
    
    // Parse args: --append
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--append') {
            appendMode = true;
        }
    }
    
    // Connect to Azure Blob Storage
    logger.info('☁️  Connecting to Azure Blob Storage...');
    
    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) {
        throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
    }
    
    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);
    
    // List CATM blobs
    const blobNames = await listCATMBlobs(containerClient);
    
    if (blobNames.length === 0) {
        logger.warn('No CATM CSV files found in Azure Storage');
        return;
    }
    
    logger.info(`📋 Found ${blobNames.length} CATM file(s) to load:`);
    blobNames.forEach(b => logger.info(`   - ${b}`));
    
    // Download all files
    const files: FileInfo[] = [];
    for (const blobName of blobNames) {
        const localFilename = path.basename(blobName);
        const localPath = path.join(TMP_DIR, localFilename);
        await downloadBlob(containerClient, blobName, localPath);
        files.push({ blobName, localPath });
    }
    
    // Connect to PostgreSQL (uses config utility - no SSL required for local/VM PostgreSQL)
    const pool = new pg.Pool({
        host: config.postgres_host,
        port: config.postgres_port,
        database: config.postgres_db,
        user: config.postgres_write_user,
        password: config.postgres_write_password,
        ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
    });
    const client = await pool.connect();
    
    try {
        logger.info('🔗 Connected to PostgreSQL');
        
        // TRUNCATE table unless --append is specified
        if (!appendMode) {
            logger.info('🧹 Truncating existing data (use --append to keep existing data)...');
            await client.query('TRUNCATE TABLE catm_manual_journal_entries RESTART IDENTITY');
            logger.info('   Truncated catm_manual_journal_entries');
        } else {
            logger.info('📝 Append mode: keeping existing data');
        }
        
        let totalSuccess = 0;
        let totalErrors = 0;
        
        // Load CATM files
        logger.info(`\n📊 Loading ${files.length} CATM file(s)...`);
        
        for (const fileInfo of files) {
            const result = await loadCATMFile(client, fileInfo);
            totalSuccess += result.success;
            totalErrors += result.errors;
        }
        
        logger.info('\n🎉 CATM data loading from Azure complete!');
        logger.info(`   Total rows: ${totalSuccess}`);
        logger.info(`   Total errors: ${totalErrors}`);
        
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

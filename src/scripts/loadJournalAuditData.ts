/**
 * Data Loader Script for Journal Audit Actions
 * Downloads CSV files from Azure Blob Storage (or reads from local directory)
 * and loads into PostgreSQL journal_audit_actions table.
 *
 * DESIGN:
 *   - Supports BOTH local Docker and VM/Azure deployment
 *   - Local: reads from `data/Oracle Audit MJE Reports 09-25 to 02-26/*.csv`
 *   - VM: downloads from Azure Blob Storage container `mje/auditData/*.csv`
 *   - Match-rate logging: after ingestion, logs how many audit batch_names
 *     matched MJE journal_entry_batch_name (VM only, gated by LOG_MATCH_RATES=true)
 *
 * Usage:
 *   npm run load-journal-audit           # Uses env vars to determine local vs VM
 *   npm run load-journal-audit -- --local # Force local mode
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse';
import pg from 'pg';
import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';
import { glob } from 'glob';

configDotenv();
const { Pool } = pg;

// ─── Azure Blob Configuration ──────────────────────────────────────────────────
const AZURE_CONTAINER = 'mje';
const AZURE_PREFIX = 'auditData/';

// ─── Local Directory Configuration ─────────────────────────────────────────────
const LOCAL_DATA_DIR = path.resolve(process.cwd(), '..', 'data', 'Oracle Audit MJE Reports 09-25 to 02-26');

// ─── Performance Tuning ────────────────────────────────────────────────────────
const BATCH_SIZE = 500;
const COMMIT_INTERVAL = 50_000;

// ─── Column Mapping ────────────────────────────────────────────────────────────
// CSV: LEDGER,BATCH,BATCH_NAME,PERIOD,SOURCE,CREATION_DATE,POSTED_DATE,ACTION_DATE,ACTION,USER_ID,USER_NAME
const COLUMNS = [
    'ledger',
    'batch_id',
    'batch_name',
    'period',
    'source',
    'creation_date',
    'posted_date',
    'action_date',
    'action',
    'user_id',
    'user_name',
    'accounting_period',  // Derived from PERIOD
];

// ─── Environment Detection ─────────────────────────────────────────────────────
function isLocalMode(): boolean {
    // Force local with --local flag
    if (process.argv.includes('--local')) return true;
    // Check if Azure connection string is configured
    const hasAzure = !!config.azure_blob_storage_connection_string_source;
    // If running in VM (has Azure config), use Azure; otherwise use local
    return !hasAzure;
}

// ─── Date Parsers ──────────────────────────────────────────────────────────────

/**
 * Parse date strings like "03/02/26 2:20" or "18/02/26 3:00" → TIMESTAMP
 * Format: DD/MM/YY H:MM or DD/MM/YY HH:MM
 */
function parseAuditDate(value: string | undefined): string | null {
    if (!value || value.trim() === '') return null;
    const trimmed = value.trim();

    // Match DD/MM/YY H:MM or DD/MM/YY HH:MM
    const match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2})\s+(\d{1,2}):(\d{2})$/);
    if (match) {
        const [, day, month, year, hour, minute] = match;
        // Assume 20xx for 2-digit year
        const fullYear = `20${year}`;
        return `${fullYear}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')} ${hour!.padStart(2, '0')}:${minute}:00`;
    }

    return null;
}

/**
 * Parse PERIOD like "'02-26" → accounting_period integer 202602
 * Format: 'MM-YY → 2026MM
 */
function parseAccountingPeriod(value: string | undefined): number | null {
    if (!value || value.trim() === '') return null;
    const trimmed = value.trim();

    // Match 'MM-YY (with optional leading quote)
    const match = trimmed.match(/^'?(\d{1,2})-(\d{2})$/);
    if (match) {
        const [, month, year] = match;
        const fullYear = `20${year}`;
        return parseInt(`${fullYear}${month!.padStart(2, '0')}`, 10);
    }

    return null;
}

function cleanString(value: string | undefined): string | null {
    if (!value || value.trim() === '') return null;
    return value.trim();
}

function parseBatchId(value: string | undefined): number | null {
    if (!value || value.trim() === '') return null;
    const num = parseInt(value.trim(), 10);
    return isNaN(num) ? null : num;
}

// ─── Record Mapper ─────────────────────────────────────────────────────────────

function mapRecordToValues(record: Record<string, string>): any[] {
    return [
        cleanString(record['LEDGER']),
        parseBatchId(record['BATCH']),
        cleanString(record['BATCH_NAME']),
        cleanString(record['PERIOD']),
        cleanString(record['SOURCE']),
        parseAuditDate(record['CREATION_DATE']),
        parseAuditDate(record['POSTED_DATE']),
        parseAuditDate(record['ACTION_DATE']),
        cleanString(record['ACTION']),
        cleanString(record['USER_ID']),
        cleanString(record['USER_NAME']),
        parseAccountingPeriod(record['PERIOD']),
    ];
}

// ─── Batch Insert ──────────────────────────────────────────────────────────────

async function insertBatch(
    client: pg.PoolClient,
    batch: any[][],
    colList: string,
    colCount: number,
    singleInsertQuery: string,
    errorSamples: string[],
): Promise<{ ok: number; err: number }> {
    // Fast path: single multi-row INSERT
    try {
        const rowClauses: string[] = [];
        for (let r = 0; r < batch.length; r++) {
            const placeholders = Array.from(
                { length: colCount },
                (_, i) => `$${r * colCount + i + 1}`,
            );
            rowClauses.push(`(${placeholders.join(', ')})`);
        }
        const query = `INSERT INTO journal_audit_actions (${colList}) VALUES ${rowClauses.join(', ')}`;
        await client.query(query, batch.flat());
        return { ok: batch.length, err: 0 };
    } catch {
        // Slow path: row-by-row with SAVEPOINT
        let ok = 0;
        let err = 0;

        for (const values of batch) {
            try {
                await client.query('SAVEPOINT row_sp');
                await client.query(singleInsertQuery, values);
                await client.query('RELEASE SAVEPOINT row_sp');
                ok++;
            } catch (rowErr: any) {
                try { await client.query('ROLLBACK TO SAVEPOINT row_sp'); } catch { /* ignore */ }
                err++;
                if (errorSamples.length < 100) {
                    const batchName = String(values[2] ?? '?');
                    errorSamples.push(`${String(rowErr?.message || rowErr)} | Batch: ${batchName}`);
                }
            }
        }
        return { ok, err };
    }
}

// ─── Azure Download ────────────────────────────────────────────────────────────

async function downloadFromAzure(): Promise<string[]> {
    logger.info('☁️  Connecting to Azure Blob Storage...');

    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) {
        throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
    }

    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER);

    // List all CSV files in auditData/ prefix
    const csvFiles: string[] = [];
    logger.info(`📂 Listing blobs in ${AZURE_CONTAINER}/${AZURE_PREFIX}...`);

    for await (const blob of containerClient.listBlobsFlat({ prefix: AZURE_PREFIX })) {
        if (blob.name.endsWith('.csv') || blob.name.endsWith('.CSV')) {
            csvFiles.push(blob.name);
        }
    }

    if (csvFiles.length === 0) {
        throw new Error(`No CSV files found in ${AZURE_CONTAINER}/${AZURE_PREFIX}`);
    }

    logger.info(`📋 Found ${csvFiles.length} CSV files to download`);

    // Create tmp directory
    const tmpDir = process.env.JOURNAL_AUDIT_TMP_DIR || '/data1/tmp/audit';
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

    // Download each file
    const localPaths: string[] = [];
    for (const blobName of csvFiles) {
        const blobClient = containerClient.getBlobClient(blobName);
        const fileName = path.basename(blobName);
        const localPath = path.join(tmpDir, fileName);

        if (fs.existsSync(localPath)) {
            fs.unlinkSync(localPath);
        }

        logger.info(`📥 Downloading ${blobName}...`);
        await blobClient.downloadToFile(localPath);
        localPaths.push(localPath);
    }

    logger.info(`✅ Downloaded ${localPaths.length} files to ${tmpDir}`);
    return localPaths;
}

// ─── Local File Discovery ──────────────────────────────────────────────────────

async function findLocalFiles(): Promise<string[]> {
    logger.info(`📂 Looking for CSV files in ${LOCAL_DATA_DIR}...`);

    if (!fs.existsSync(LOCAL_DATA_DIR)) {
        throw new Error(`Local data directory not found: ${LOCAL_DATA_DIR}`);
    }

    const pattern = path.join(LOCAL_DATA_DIR, '*_Journals.csv');
    const files = await glob(pattern);

    if (files.length === 0) {
        throw new Error(`No *_Journals.csv files found in ${LOCAL_DATA_DIR}`);
    }

    logger.info(`📋 Found ${files.length} CSV files`);
    return files;
}

// ─── Main Loader ───────────────────────────────────────────────────────────────

async function loadDataFromCSVFiles(csvPaths: string[]): Promise<void> {
    logger.info('📂 Preparing to load CSV data...');

    // Build INSERT queries
    const colCount = COLUMNS.length;
    const colList = COLUMNS.map(c => `"${c}"`).join(', ');
    const singlePlaceholders = Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ');
    const singleInsertQuery = `INSERT INTO journal_audit_actions (${colList}) VALUES (${singlePlaceholders})`;

    logger.info(`📋 Schema: ${colCount} columns`);

    // Connect to PostgreSQL
    const isLocal = isLocalMode();
    const pool = new Pool(isLocal ? {
        host: 'localhost',
        port: 5432,
        database: 'rag_analytics',
        user: 'rag_user',
        password: 'rag_password123',
    } : {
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

        // Truncate existing data
        logger.info('🧹 Clearing existing data...');
        try {
            await client.query('TRUNCATE TABLE journal_audit_actions RESTART IDENTITY');
            logger.info('✅ Table truncated');
        } catch (e: any) {
            logger.warn(`⚠️  TRUNCATE failed (${e.code}): ${String(e.message)}`);
            await client.query('DELETE FROM journal_audit_actions');
            try {
                await client.query('ALTER SEQUENCE journal_audit_actions_id_seq RESTART WITH 1');
            } catch { /* ignore */ }
        }

        let totalSuccess = 0;
        let totalErrors = 0;
        let totalSkipped = 0;
        const allErrorSamples: string[] = [];
        const startTime = Date.now();

        // Process each CSV file
        for (const csvPath of csvPaths) {
            const fileName = path.basename(csvPath);
            logger.info(`\n📄 Processing ${fileName}...`);

            let successCount = 0;
            let errorCount = 0;
            let skippedCount = 0;
            let lastCommit = 0;
            const errorSamples: string[] = [];

            const parser = fs.createReadStream(csvPath, { encoding: 'utf-8' })
                .pipe(parse({
                    columns: true,
                    skip_empty_lines: true,
                    trim: true,
                    bom: true,
                    relax_column_count: true,
                    relax_quotes: true,
                    skip_records_with_error: true,
                }));

            parser.on('skip', (err: Error) => {
                skippedCount++;
                if (skippedCount <= 5) {
                    logger.warn(`⚠️  [CSV_SKIP] ${String(err?.message || err)}`);
                }
            });

            await client.query('BEGIN');
            let batch: any[][] = [];

            for await (const record of parser) {
                try {
                    const values = mapRecordToValues(record as Record<string, string>);
                    batch.push(values);

                    if (batch.length >= BATCH_SIZE) {
                        const result = await insertBatch(
                            client, batch, colList, colCount,
                            singleInsertQuery, errorSamples,
                        );
                        successCount += result.ok;
                        errorCount += result.err;
                        batch = [];

                        if (successCount - lastCommit >= COMMIT_INTERVAL) {
                            await client.query('COMMIT');
                            await client.query('BEGIN');
                            lastCommit = successCount;
                        }
                    }
                } catch (mapErr: any) {
                    errorCount++;
                    if (errorSamples.length < 10) {
                        errorSamples.push(`[parse] ${String(mapErr?.message || mapErr)}`);
                    }
                }
            }

            // Flush remaining
            if (batch.length > 0) {
                const result = await insertBatch(
                    client, batch, colList, colCount,
                    singleInsertQuery, errorSamples,
                );
                successCount += result.ok;
                errorCount += result.err;
            }

            await client.query('COMMIT');

            logger.info(`   ✅ ${fileName}: ${successCount.toLocaleString()} rows loaded, ${errorCount} errors, ${skippedCount} skipped`);

            totalSuccess += successCount;
            totalErrors += errorCount;
            totalSkipped += skippedCount;
            allErrorSamples.push(...errorSamples);
        }

        // Summary
        const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
        const avgRate = totalTime !== '0.0' ? Math.round(totalSuccess / parseFloat(totalTime)) : 0;

        logger.info(`\n✅ Data loading complete!`);
        logger.info(`   Files processed: ${csvPaths.length}`);
        logger.info(`   Total rows:      ${totalSuccess.toLocaleString()}`);
        logger.info(`   Errors:          ${totalErrors}`);
        logger.info(`   Skipped:         ${totalSkipped}`);
        logger.info(`   Total time:      ${totalTime}s`);
        logger.info(`   Avg rate:        ~${avgRate} rows/s`);

        if (allErrorSamples.length > 0) {
            logger.warn(`⚠️  Sample errors (first ${Math.min(allErrorSamples.length, 20)}):`);
            for (const s of allErrorSamples.slice(0, 20)) logger.warn(`   ${s}`);
        }

        // Stats
        try {
            const statsResult = await client.query(`
                SELECT
                    COUNT(*)::int as total_rows,
                    COUNT(DISTINCT batch_name)::int as unique_batches,
                    COUNT(DISTINCT action)::int as unique_actions,
                    COUNT(DISTINCT user_id)::int as unique_users,
                    COUNT(DISTINCT accounting_period)::int as unique_periods
                FROM journal_audit_actions
            `);
            console.log('\n📊 Statistics:');
            console.table(statsResult.rows);

            // Action breakdown
            const actionResult = await client.query(`
                SELECT action, COUNT(*)::int as count
                FROM journal_audit_actions
                GROUP BY action
                ORDER BY count DESC
                LIMIT 10
            `);
            console.log('\n📋 Actions breakdown:');
            console.table(actionResult.rows);
        } catch (statsErr: any) {
            logger.warn(`Could not fetch stats: ${String(statsErr?.message || statsErr)}`);
        }

        // ── Match-Rate Logging (VM only) ───────────────────────────────
        if (process.env.LOG_MATCH_RATES === 'true') {
            logger.info('\n🔍 Computing batch_name match rates with MJE table...');

            try {
                const matchResult = await client.query(`
                    WITH audit_batches AS (
                        SELECT DISTINCT batch_name FROM journal_audit_actions WHERE batch_name IS NOT NULL
                    ),
                    mje_batches AS (
                        SELECT DISTINCT journal_entry_batch_name AS batch_name 
                        FROM manual_journal_entries 
                        WHERE journal_entry_batch_name IS NOT NULL
                    ),
                    matched AS (
                        SELECT COUNT(*) AS cnt FROM audit_batches a 
                        WHERE EXISTS (SELECT 1 FROM mje_batches m WHERE m.batch_name = a.batch_name)
                    )
                    SELECT
                        (SELECT COUNT(*) FROM audit_batches)::int AS total_audit_batches,
                        (SELECT cnt FROM matched)::int AS matched_batches,
                        (SELECT COUNT(*) FROM audit_batches)::int - (SELECT cnt FROM matched)::int AS unmatched_batches,
                        CASE WHEN (SELECT COUNT(*) FROM audit_batches) > 0
                             THEN ROUND(100.0 * (SELECT cnt FROM matched) / (SELECT COUNT(*) FROM audit_batches), 2)
                             ELSE 0 END AS match_percentage
                `);

                const stats = matchResult.rows[0];
                logger.info(`📊 Batch Name Match Rates:`);
                logger.info(`   Total audit batches:  ${stats.total_audit_batches.toLocaleString()}`);
                logger.info(`   Matched in MJE:       ${stats.matched_batches.toLocaleString()}`);
                logger.info(`   Unmatched:            ${stats.unmatched_batches.toLocaleString()}`);
                logger.info(`   Match percentage:     ${stats.match_percentage}%`);

                // Sample unmatched batches for debugging
                if (stats.unmatched_batches > 0) {
                    const unmatchedSample = await client.query(`
                        SELECT DISTINCT batch_name 
                        FROM journal_audit_actions jaa
                        WHERE batch_name IS NOT NULL
                          AND NOT EXISTS (
                              SELECT 1 FROM manual_journal_entries mje 
                              WHERE mje.journal_entry_batch_name = jaa.batch_name
                          )
                        LIMIT 10
                    `);
                    logger.info(`   Sample unmatched batch_names:`);
                    for (const row of unmatchedSample.rows) {
                        logger.info(`      - ${row.batch_name}`);
                    }
                }
            } catch (matchErr: any) {
                logger.warn(`⚠️  Could not compute match rates: ${String(matchErr?.message || matchErr)}`);
            }
        }

    } catch (error: any) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        logger.error(`❌ Error loading data: ${String(error?.message || error)}`);
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

// ─── Entry Point ───────────────────────────────────────────────────────────────

async function main(): Promise<void> {
    let downloadedFiles: string[] = [];
    const isLocal = isLocalMode();

    try {
        logger.info('📋 Journal Audit Data Loader');
        logger.info(`   Mode: ${isLocal ? 'LOCAL' : 'AZURE VM'}`);
        logger.info(`   Batch size: ${BATCH_SIZE} rows/INSERT`);
        if (process.env.LOG_MATCH_RATES === 'true') {
            logger.info(`   Match-rate logging: ENABLED`);
        }

        // Get CSV files
        let csvPaths: string[];
        if (isLocal) {
            csvPaths = await findLocalFiles();
        } else {
            downloadedFiles = await downloadFromAzure();
            csvPaths = downloadedFiles;
        }

        // Load data
        await loadDataFromCSVFiles(csvPaths);

        logger.info('\n🎉 Journal audit data load complete!');

    } catch (error: any) {
        logger.error(`❌ Fatal error: ${String(error?.message || error)}`);
        throw error;
    } finally {
        // Clean up downloaded files (Azure mode only)
        for (const file of downloadedFiles) {
            if (fs.existsSync(file)) {
                fs.unlinkSync(file);
                logger.info(`🧹 Cleaned up: ${file}`);
            }
        }
    }
}

main()
    .then(() => {
        logger.info('✨ Journal audit load script completed successfully');
        process.exit(0);
    })
    .catch((error) => {
        logger.error(`Journal audit load script failed: ${String(error?.message || error)}`);
        process.exit(1);
    });

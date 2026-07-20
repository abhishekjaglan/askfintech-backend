/**
 * Backfill Script for Journal Approval Columns
 *
 * One-time script to populate the 4 new approval columns for existing MJE data:
 *   - journal_approval_status_code
 *   - journal_approval_status_name
 *   - journal_approved_by
 *   - accrual_rev_status
 *
 * DESIGN:
 *   1. Downloads mjefull.csv from Azure Blob Storage (same as full load)
 *   2. Streams CSV and extracts:
 *      - Key: journal_entry_header_identifier + journal_entry_line_number
 *      - Values: 4 new approval columns
 *   3. Batch UPDATEs existing rows (500 rows per batch)
 *   4. COMMIT every 50K rows
 *   5. Logs progress and handles errors gracefully
 *
 * Prerequisites:
 *   - Run migrate-approval-columns.sql first to add the columns
 *   - Ensure mjefull.csv contains the new columns
 *
 * Usage:
 *   npm run mje:backfill-approval
 *   # Or directly:
 *   npx tsx src/scripts/backfillApprovalColumns.ts
 *
 * Expected performance (~10M rows):
 *   Azure download: ~2.5 min
 *   CSV + UPDATE:   ~20-30 min (UPDATEs are slower than INSERTs)
 *   Total:          ~25-35 min
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import path from 'path';
import { Transform } from 'stream';
import type { TransformCallback } from 'stream';
import { parse } from 'csv-parse';
import pg from 'pg';
import { BlobServiceClient } from '@azure/storage-blob';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';
import { mjeMatService } from '../modules/mje/mjeMatService.js';

configDotenv();
const { Pool } = pg;

// ─── Azure Blob Configuration ──────────────────────────────────────────────────
const CONTAINER_NAME = 'mje';
const BLOB_NAME = 'adle/mjefull.csv';
const LOCAL_FILE_NAME = 'mjefull_backfill.csv';

// ─── Performance Tuning ────────────────────────────────────────────────────────
const BATCH_SIZE = 500;
const COMMIT_INTERVAL = 50_000;


// ─── Mojibake Fix ──────────────────────────────────────────────────────────────
const MOJIBAKE_PATTERN = /Ã[\x80-\xBF]/;
function fixMojibake(str: string): string {
    if (!MOJIBAKE_PATTERN.test(str)) return str;
    try {
        return Buffer.from(str, 'latin1').toString('utf8');
    } catch {
        return str;
    }
}

function cleanString(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim().toUpperCase() === 'NULL') return null;
    return fixMojibake(value.trim());
}

function parseDecimal(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim().toUpperCase() === 'NULL') return null;
    const cleaned = value.trim().replace(/[,\s]/g, '');
    if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(cleaned)) return null;
    return cleaned;
}

function parseInteger(value: string | undefined): number | null {
    if (!value || value.trim() === '' || value.trim().toUpperCase() === 'NULL') return null;
    const cleaned = value.trim().replace(/[,$\s]/g, '');
    const n = parseFloat(cleaned);
    return isNaN(n) ? null : Math.round(n);
}

// ─── CSV Quote Fixer (Fabric CSV Pre-processor) ───────────────────────────────
function createCsvQuoteFixer(): { stream: Transform; getFixedCount: () => number } {
    let inQuoted = false;
    let carry = '';
    let fixedCount = 0;

    const stream = new Transform({
        decodeStrings: false,
        transform(chunk: string, _encoding: string, callback: TransformCallback) {
            const input = carry + chunk;
            carry = '';
            const parts: string[] = [];
            let pos = 0;

            while (pos < input.length) {
                if (!inQuoted) {
                    const qIdx = input.indexOf('"', pos);
                    if (qIdx < 0) {
                        parts.push(input.slice(pos));
                        pos = input.length;
                    } else {
                        parts.push(input.slice(pos, qIdx + 1));
                        inQuoted = true;
                        pos = qIdx + 1;
                    }
                } else {
                    const qIdx = input.indexOf('"', pos);
                    if (qIdx < 0) {
                        parts.push(input.slice(pos));
                        pos = input.length;
                    } else {
                        parts.push(input.slice(pos, qIdx));
                        if (qIdx + 1 >= input.length) {
                            carry = input.slice(qIdx);
                            pos = input.length;
                        } else {
                            const nextCh = input[qIdx + 1]!;
                            if (nextCh === ',' || nextCh === '\n' || nextCh === '\r') {
                                parts.push('"');
                                inQuoted = false;
                                pos = qIdx + 1;
                            } else {
                                parts.push('""');
                                fixedCount++;
                                pos = qIdx + 1;
                            }
                        }
                    }
                }
            }
            this.push(parts.join(''));
            callback();
        },
        flush(callback: TransformCallback) {
            if (carry.length > 0) this.push(carry);
            callback();
        },
    });

    return { stream, getFixedCount: () => fixedCount };
}

// ─── Azure Download ────────────────────────────────────────────────────────────
async function downloadFromAzure(): Promise<string> {
    logger.info('☁️  Connecting to Azure Blob Storage...');

    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) {
        throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
    }

    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);
    const blobClient = containerClient.getBlobClient(BLOB_NAME);

    const exists = await blobClient.exists();
    if (!exists) throw new Error(`Blob not found: ${CONTAINER_NAME}/${BLOB_NAME}`);

    const tmpDir = process.env.MJE_TMP_DIR || '/data1/tmp';
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const localFilePath = path.join(tmpDir, LOCAL_FILE_NAME);

    if (fs.existsSync(localFilePath)) {
        logger.info(`🧹 Removing existing file: ${localFilePath}`);
        fs.unlinkSync(localFilePath);
    }

    logger.info(`📥 Downloading ${BLOB_NAME} from container "${CONTAINER_NAME}"...`);
    await blobClient.downloadToFile(localFilePath);

    const props = await blobClient.getProperties();
    const sizeMB = ((props.contentLength || 0) / (1024 * 1024)).toFixed(2);
    logger.info(`✅ Downloaded ${sizeMB} MB to ${localFilePath}`);

    return localFilePath;
}

// ─── Batch UPDATE ──────────────────────────────────────────────────────────────
interface UpdateRow {
    headerIdentifier: string | null;
    lineNumber: number | null;
    approvalStatusCode: string | null;
    approvalStatusName: string | null;
    approvedBy: string | null;
    accrualRevStatus: string | null;
}

async function updateBatch(
    client: pg.PoolClient,
    batch: UpdateRow[],
    errorSamples: string[],
): Promise<{ ok: number; err: number; skipped: number }> {
    let ok = 0;
    let err = 0;
    let skipped = 0;

    for (const row of batch) {
        // Skip rows without a valid key
        if (row.headerIdentifier === null || row.lineNumber === null) {
            skipped++;
            continue;
        }

        // Skip rows where all 4 values are NULL (nothing to update)
        if (
            row.approvalStatusCode === null &&
            row.approvalStatusName === null &&
            row.approvedBy === null &&
            row.accrualRevStatus === null
        ) {
            skipped++;
            continue;
        }

        try {
            await client.query('SAVEPOINT row_sp');
            const result = await client.query(
                `UPDATE manual_journal_entries
                 SET journal_approval_status_code = $1,
                     journal_approval_status_name = $2,
                     journal_approved_by = $3,
                     accrual_rev_status = $4
                 WHERE journal_entry_header_identifier = $5
                   AND journal_entry_line_number = $6`,
                [
                    row.approvalStatusCode,
                    row.approvalStatusName,
                    row.approvedBy,
                    row.accrualRevStatus,
                    row.headerIdentifier,
                    row.lineNumber,
                ]
            );
            await client.query('RELEASE SAVEPOINT row_sp');

            if (result.rowCount && result.rowCount > 0) {
                ok += result.rowCount;
            } else {
                // Row not found in DB (could be filtered out during original load)
                skipped++;
            }
        } catch (rowErr: any) {
            try { await client.query('ROLLBACK TO SAVEPOINT row_sp'); } catch { /* ignore */ }
            err++;
            const errMsg = `Header: ${row.headerIdentifier}, Line: ${row.lineNumber} — ${String(rowErr?.message || rowErr)}`;
            if (errorSamples.length < 50) errorSamples.push(errMsg);
        }
    }

    return { ok, err, skipped };
}

// ─── Main Backfill Function ────────────────────────────────────────────────────
async function backfillApprovalColumns(csvPath: string): Promise<void> {
    logger.info(`\n📂 Reading CSV: ${csvPath}`);

    const pool = new Pool({
        host: config.postgres_host,
        port: config.postgres_port,
        database: config.postgres_db,
        user: config.postgres_write_user,
        password: config.postgres_write_password,
        ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
        statement_timeout: 600_000, // 10 min per statement
    });

    const client = await pool.connect();
    const startTime = Date.now();
    let totalUpdated = 0;
    let totalErrors = 0;
    let totalSkipped = 0;
    let totalRows = 0;
    let commitCount = 0;
    const errorSamples: string[] = [];

    // CSV column names (exact match from Fabric)
    const COL_HEADER_ID = 'Journal Entry Header Identifier';
    const COL_LINE_NUM = 'Journal Entry Line Number';
    const COL_APPROVAL_CODE = 'Journal Approval Status Code';
    const COL_APPROVAL_NAME = 'Journal Approval Status Name';
    const COL_APPROVED_BY = 'Journal Approved By';
    const COL_ACCRUAL_STATUS = 'Accrual Rev Status';

    try {
        // Check current state
        const nullCheck = await client.query(`
            SELECT COUNT(*) as null_count
            FROM manual_journal_entries
            WHERE journal_approval_status_code IS NULL
              AND journal_approval_status_name IS NULL
        `);
        logger.info(`📊 Rows with NULL approval columns: ${nullCheck.rows[0].null_count}`);

        await client.query('BEGIN');

        let headersValidated = false;
        let batch: UpdateRow[] = [];

        const { stream: quoteFixer, getFixedCount } = createCsvQuoteFixer();

        const parser = fs.createReadStream(csvPath, { encoding: 'latin1' })
            .pipe(quoteFixer)
            .pipe(parse({
                columns: true,
                skip_empty_lines: true,
                // Avoid CSV_NON_TRIMABLE_CHAR_AFTER_CLOSING_QUOTE on NBSP-like bytes.
                // Values are normalized by cleanString/parse* helpers.
                trim: false,
                relax_column_count: true,
                relax_quotes: true,
                bom: true,
            }));

        for await (const record of parser) {
            totalRows++;

            // Validate headers on first row
            if (!headersValidated) {
                const keys = Object.keys(record);
                const required = [COL_HEADER_ID, COL_LINE_NUM, COL_APPROVAL_CODE, COL_APPROVAL_NAME, COL_APPROVED_BY, COL_ACCRUAL_STATUS];
                for (const col of required) {
                    if (!keys.includes(col)) {
                        throw new Error(`Required column not found: "${col}". Available: ${keys.slice(0, 10).join(', ')}...`);
                    }
                }
                logger.info('✅ CSV headers validated');
                headersValidated = true;
            }

            const row: UpdateRow = {
                headerIdentifier: parseDecimal(record[COL_HEADER_ID]),
                lineNumber: parseInteger(record[COL_LINE_NUM]),
                approvalStatusCode: cleanString(record[COL_APPROVAL_CODE]),
                approvalStatusName: cleanString(record[COL_APPROVAL_NAME]),
                approvedBy: cleanString(record[COL_APPROVED_BY]),
                accrualRevStatus: cleanString(record[COL_ACCRUAL_STATUS]),
            };

            batch.push(row);

            if (batch.length >= BATCH_SIZE) {
                const { ok, err, skipped } = await updateBatch(client, batch, errorSamples);
                totalUpdated += ok;
                totalErrors += err;
                totalSkipped += skipped;
                batch = [];

                // Progress logging
                if (totalRows % 100_000 === 0) {
                    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
                    const rate = Math.round(totalRows / parseFloat(elapsed));
                    logger.info(`   📈 Progress: ${totalRows.toLocaleString()} rows processed, ${totalUpdated.toLocaleString()} updated (${elapsed}s, ~${rate} rows/s)`);
                }

                // Periodic commit
                if (totalUpdated - commitCount >= COMMIT_INTERVAL) {
                    await client.query('COMMIT');
                    await client.query('BEGIN');
                    commitCount = totalUpdated;
                    logger.info(`   💾 Committed at ${totalUpdated.toLocaleString()} updates`);
                }
            }
        }

        // Process remaining batch
        if (batch.length > 0) {
            const { ok, err, skipped } = await updateBatch(client, batch, errorSamples);
            totalUpdated += ok;
            totalErrors += err;
            totalSkipped += skipped;
        }

        await client.query('COMMIT');

        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info('\n═══════════════════════════════════════════════════════════');
        logger.info('   ✅ BACKFILL COMPLETE');
        logger.info('═══════════════════════════════════════════════════════════');
        logger.info(`   Total CSV rows:     ${totalRows.toLocaleString()}`);
        logger.info(`   Rows updated:       ${totalUpdated.toLocaleString()}`);
        logger.info(`   Rows skipped:       ${totalSkipped.toLocaleString()}`);
        logger.info(`   Errors:             ${totalErrors}`);
        logger.info(`   Quote fixes:        ${getFixedCount()}`);
        logger.info(`   Elapsed:            ${elapsed}s`);
        logger.info('═══════════════════════════════════════════════════════════');

        if (errorSamples.length > 0) {
            logger.warn('\n⚠️  Sample errors:');
            errorSamples.slice(0, 10).forEach(e => logger.warn(`   ${e}`));
        }

        // Verify backfill
        const verifyResult = await client.query(`
            SELECT 
                COUNT(*) as total,
                COUNT(journal_approval_status_code) as with_status_code,
                COUNT(journal_approval_status_name) as with_status_name,
                COUNT(journal_approved_by) as with_approved_by,
                COUNT(accrual_rev_status) as with_accrual_status
            FROM manual_journal_entries
        `);
        logger.info('\n📊 Post-backfill column coverage:');
        console.table(verifyResult.rows);

    } catch (error: any) {
        await client.query('ROLLBACK');
        logger.error(`❌ Backfill failed: ${error.message}`);
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

// ─── Main Entry Point ──────────────────────────────────────────────────────────
async function main(): Promise<void> {
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info('   🔄 MJE Approval Columns Backfill Script');
    logger.info(`   Started: ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`);
    logger.info('═══════════════════════════════════════════════════════════');

    let csvPath: string;

    // Check for local file argument or download from Azure
    if (process.argv[2] && fs.existsSync(process.argv[2])) {
        csvPath = process.argv[2];
        logger.info(`📂 Using local CSV: ${csvPath}`);
    } else {
        csvPath = await downloadFromAzure();
    }

    await backfillApprovalColumns(csvPath);

    logger.info('\n📊 Refreshing materialized views...');
    await mjeMatService.refreshAll();

    // Cleanup temp file if downloaded
    if (!process.argv[2] && fs.existsSync(csvPath)) {
        fs.unlinkSync(csvPath);
        logger.info(`🧹 Cleaned up temp file: ${csvPath}`);
    }
}

main().catch((err) => {
    logger.error('Fatal error:', err);
    process.exit(1);
});

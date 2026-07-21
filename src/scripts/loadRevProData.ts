/**
 * Load RevPro-GL Reconciliation Data
 *
 * Loads the RevPro (Zuora RevPro) -> Oracle GL reconciliation status export into
 * the revpro_gl_reconciliation table. This is a full TRUNCATE + reload each run
 * (the source file is a full point-in-time snapshot, not an incremental delta —
 * it contains currently-tracked records across multiple periods at once).
 *
 * Manual/on-demand only — no scheduler registration (per product decision).
 *
 * Usage:
 *   npm run revpro:load-local   # reads misc/data/zoura/NCR_REVPRO_GL_RECON_MAIN_TBL_Export.csv
 *   npm run revpro:load-data    # downloads from Azure Blob container "mje", prefix "zoura/"
 *
 * Local CSV path can be overridden via the REVPRO_CSV_PATH env var.
 */

import fs from 'fs';
import path from 'path';
import { Transform } from 'stream';
import type { TransformCallback } from 'stream';
import { parse } from 'csv-parse';
import type pg from 'pg';
import { BlobServiceClient } from '@azure/storage-blob';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';
import { PostgresWriteConnection } from '../shared/database/postgres.js';
import { dataLoadStatusService } from '../modules/data-load/dataLoadStatusService.js';
import { JobName } from '../modules/data-load/dataLoadStatusTypes.js';
import { revProRepository } from '../modules/revpro/revProRepository.js';

// ─── Mode ───────────────────────────────────────────────────────────────────────
const isLocal = process.argv.includes('--local') || process.env.LOCAL_CSV_MODE === 'true';

// ─── Azure Blob Configuration (reuses the existing "mje" container, new prefix) ─
const AZURE_CONTAINER = 'mje';
const AZURE_BLOB_NAME = 'zoura/NCR_REVPRO_GL_RECON_MAIN_TBL_Export.csv';
const CSV_FILENAME = 'NCR_REVPRO_GL_RECON_MAIN_TBL_Export.csv';

// ─── Local CSV Path ─────────────────────────────────────────────────────────────
const LOCAL_CSV_PATH = process.env.REVPRO_CSV_PATH
    || path.resolve(process.cwd(), '..', 'misc', 'data', 'zoura', CSV_FILENAME);

// ─── Performance Tuning ─────────────────────────────────────────────────────────
const BATCH_SIZE = 500;

// ─── Column Mapping (CSV header -> pg column + type) ───────────────────────────
// NOTE: period_year_month is a GENERATED ALWAYS AS STORED column (derived from
// period_name) and must NOT appear here — Postgres rejects INSERTs into it.
type PgType = 'BIGINT' | 'INTEGER' | 'NUMERIC' | 'TEXT' | 'BOOLEAN' | 'TIMESTAMP';
interface ColumnDef { csv: string; pg: string; type: PgType; }

const COLUMN_MAP: ColumnDef[] = [
    { csv: 'RC_ID',                    pg: 'rc_id',                    type: 'BIGINT'    },
    { csv: 'GROUP_ID',                 pg: 'group_id',                 type: 'INTEGER'   },
    { csv: 'PERIOD_NAME',              pg: 'period_name',              type: 'TEXT'      },
    { csv: 'LEDGER_ID',                pg: 'ledger_id',                type: 'BIGINT'    },
    { csv: 'LEDGER_NAME',              pg: 'ledger_name',              type: 'TEXT'      },
    { csv: 'COMPANY',                  pg: 'company',                  type: 'TEXT'      },
    { csv: 'REVPRO_ENTERED_CURRENCY',  pg: 'revpro_entered_currency',  type: 'TEXT'      },
    { csv: 'REVPRO_LEDGER_CURRENCY',   pg: 'revpro_ledger_currency',   type: 'TEXT'      },
    { csv: 'REVPRO_ENTERED_DR',        pg: 'revpro_entered_dr',        type: 'NUMERIC'   },
    { csv: 'REVPRO_ENTERED_CR',        pg: 'revpro_entered_cr',        type: 'NUMERIC'   },
    { csv: 'REVPRO_ACCOUNTED_DR',      pg: 'revpro_accounted_dr',      type: 'NUMERIC'   },
    { csv: 'REVPRO_ACCOUNTED_CR',      pg: 'revpro_accounted_cr',      type: 'NUMERIC'   },
    { csv: 'STATUS',                   pg: 'status',                   type: 'TEXT'      },
    { csv: 'IS_IN_GL_INTERFACE',       pg: 'is_in_gl_interface',       type: 'BOOLEAN'   },
    { csv: 'GL_INTERFACE_ERROR',       pg: 'gl_interface_error',       type: 'TEXT'      },
    { csv: 'IS_IN_GL_TABLE',           pg: 'is_in_gl_table',           type: 'BOOLEAN'   },
    { csv: 'GL_TABLE_ERROR',           pg: 'gl_table_error',           type: 'TEXT'      },
    { csv: 'GL_ENTERED_DR',            pg: 'gl_entered_dr',            type: 'NUMERIC'   },
    { csv: 'GL_ENTERED_CR',            pg: 'gl_entered_cr',            type: 'NUMERIC'   },
    { csv: 'GL_ACCOUNTED_DR',          pg: 'gl_accounted_dr',          type: 'NUMERIC'   },
    { csv: 'GL_ACCOUNTED_CR',          pg: 'gl_accounted_cr',          type: 'NUMERIC'   },
    { csv: 'RECORD_CREATION_DATE',     pg: 'record_creation_date',     type: 'TIMESTAMP' },
    { csv: 'REPROCESSED_DATE',         pg: 'reprocessed_date',         type: 'TIMESTAMP' },
    { csv: 'REPROCESS_FLAG',           pg: 'reprocess_flag',           type: 'TEXT'      },
    { csv: 'REPROCESS_CNT',            pg: 'reprocess_cnt',            type: 'INTEGER'   },
    { csv: 'BALANCE_VARIANCE',         pg: 'balance_variance',         type: 'NUMERIC'   },
    { csv: 'REVPRO_GL_BAL_MATCHED',    pg: 'revpro_gl_bal_matched',    type: 'BOOLEAN'   },
    { csv: 'ENTERED_CURRENCY',         pg: 'entered_currency',         type: 'TEXT'      },
    { csv: 'LEDGER_CURRENCY',          pg: 'ledger_currency',          type: 'TEXT'      },
];

// ─── Oracle month-name lookup (RECORD_CREATION_DATE / REPROCESSED_DATE format) ──
const MONTH_MAP: Record<string, string> = {
    JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
    JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
};

/** Parses Oracle's default "DD-MON-YYYY HH24:MI:SS" timestamp format, e.g. "03-JUL-2026 13:46:31". */
function parseOracleTimestamp(raw: string | undefined | null): string | null {
    if (!raw) return null;
    const v = raw.trim();
    if (v === '') return null;
    const match = v.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/);
    if (!match) return null;
    const [, day, monAbbr, year, hh, mm, ss] = match;
    const month = MONTH_MAP[monAbbr!.toUpperCase()];
    if (!month) return null;
    const datePart = `${year}-${month}-${day!.padStart(2, '0')}`;
    const timePart = hh ? `${hh.padStart(2, '0')}:${mm}:${ss}` : '00:00:00';
    return `${datePart} ${timePart}`;
}

// ─── Value Parser ──────────────────────────────────────────────────────────────
// ZERO DATA LOSS: for typed columns, aggressively strip formatting before parsing.
// If a value still can't be parsed for its target type, return NULL so the row is
// still inserted (matches the MJE ingestion convention in MjeIncrementalLoadJob.ts).
function parseValue(raw: string | undefined | null, type: PgType): any {
    if (raw === undefined || raw === null) return null;
    const v = typeof raw === 'string' ? raw.trim() : String(raw).trim();
    if (v === '' || v.toUpperCase() === 'NULL') return null;

    try {
        switch (type) {
            case 'INTEGER': {
                const cleaned = v.replace(/[,$\s]/g, '');
                const n = parseFloat(cleaned);
                return isNaN(n) ? null : Math.round(n);
            }
            case 'BIGINT': {
                const cleaned = v.replace(/[,$\s]/g, '');
                if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
                const dot = cleaned.indexOf('.');
                return dot >= 0 ? cleaned.substring(0, dot) : cleaned;
            }
            case 'NUMERIC': {
                const cleaned = v.replace(/[,\s]/g, '');
                if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(cleaned)) return null;
                return cleaned;
            }
            case 'BOOLEAN': {
                const upper = v.toUpperCase();
                if (upper === 'Y') return true;
                if (upper === 'N') return false;
                return null;
            }
            case 'TIMESTAMP': return parseOracleTimestamp(v);
            case 'TEXT':
            default: return v;
        }
    } catch {
        return null;
    }
}

// ─── CSV Quote Fixer (defends against irregular quoting in free-text error columns) ─
// Reused verbatim from MjeIncrementalLoadJob.ts's createCsvQuoteFixer().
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
                    if (qIdx < 0) { parts.push(input.slice(pos)); pos = input.length; }
                    else { parts.push(input.slice(pos, qIdx + 1)); inQuoted = true; pos = qIdx + 1; }
                } else {
                    const qIdx = input.indexOf('"', pos);
                    if (qIdx < 0) { parts.push(input.slice(pos)); pos = input.length; }
                    else {
                        parts.push(input.slice(pos, qIdx));
                        if (qIdx + 1 >= input.length) { carry = input.slice(qIdx); pos = input.length; }
                        else {
                            const nextCh = input[qIdx + 1]!;
                            if (nextCh === ',' || nextCh === '\n' || nextCh === '\r') { parts.push('"'); inQuoted = false; pos = qIdx + 1; }
                            else { parts.push('""'); fixedCount++; pos = qIdx + 1; }
                        }
                    }
                }
            }
            this.push(parts.join(''));
            callback();
        },
        flush(callback: TransformCallback) { if (carry.length > 0) this.push(carry); callback(); },
    });

    return { stream, getFixedCount: () => fixedCount };
}

// ─── CSV Path Resolution (local file vs Azure Blob download) ──────────────────
async function resolveCsvPath(): Promise<{ csvPath: string; cleanup: boolean }> {
    if (isLocal) {
        return { csvPath: LOCAL_CSV_PATH, cleanup: false };
    }

    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) {
        throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
    }

    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const blobClient = blobServiceClient.getContainerClient(AZURE_CONTAINER).getBlobClient(AZURE_BLOB_NAME);

    const exists = await blobClient.exists();
    if (!exists) {
        throw new Error(`Blob not found: ${AZURE_CONTAINER}/${AZURE_BLOB_NAME}`);
    }

    const tmpDir = path.join('/tmp', 'revpro-data');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const localPath = path.join(tmpDir, CSV_FILENAME);
    if (fs.existsSync(localPath)) fs.unlinkSync(localPath);

    logger.info(`📥 Downloading ${AZURE_CONTAINER}/${AZURE_BLOB_NAME}...`);
    await blobClient.downloadToFile(localPath);
    const sizeMB = (fs.statSync(localPath).size / (1024 * 1024)).toFixed(2);
    logger.info(`   Downloaded ${sizeMB} MB`);

    return { csvPath: localPath, cleanup: true };
}

// ─── Batch INSERT with Row-Level SAVEPOINT Retry ──────────────────────────────
// NOTE: the bulk attempt is wrapped in its own SAVEPOINT. Without this, a failed
// bulk INSERT aborts the *entire* outer transaction, and every subsequent
// statement — including the per-row SAVEPOINTs below — fails with "current
// transaction is aborted, commands ignored until end of transaction block" for
// the rest of the load (a savepoint can only be rolled back to if it was
// successfully created *before* the failing statement).
async function insertBatch(
    client: pg.PoolClient,
    batch: any[][],
    colList: string,
    colCount: number,
    singleInsertQuery: string,
    errorSamples: string[],
): Promise<{ ok: number; err: number }> {
    await client.query('SAVEPOINT batch_sp');
    try {
        const rowClauses: string[] = [];
        for (let r = 0; r < batch.length; r++) {
            rowClauses.push(`(${Array.from({ length: colCount }, (_, i) => `$${r * colCount + i + 1}`).join(', ')})`);
        }
        await client.query(
            `INSERT INTO revpro_gl_reconciliation (${colList}) VALUES ${rowClauses.join(', ')}`,
            batch.flat(),
        );
        await client.query('RELEASE SAVEPOINT batch_sp');
        return { ok: batch.length, err: 0 };
    } catch (batchErr: any) {
        await client.query('ROLLBACK TO SAVEPOINT batch_sp').catch(() => { /* ignore */ });
        const detail = batchErr?.detail ? ` (${batchErr.detail})` : '';
        logger.warn(`⚠️  Batch INSERT failed (${batch.length} rows), retrying row-by-row: ${String(batchErr?.message || batchErr).substring(0, 200)}${detail}`);
        let ok = 0;
        let err = 0;
        const rcIdIdx = COLUMN_MAP.findIndex((c) => c.csv === 'RC_ID');
        for (const values of batch) {
            try {
                await client.query('SAVEPOINT row_sp');
                await client.query(singleInsertQuery, values);
                await client.query('RELEASE SAVEPOINT row_sp');
                ok++;
            } catch (rowErr: any) {
                await client.query('ROLLBACK TO SAVEPOINT row_sp').catch(() => { /* ignore */ });
                err++;
                const rcId = rcIdIdx >= 0 ? String(values[rcIdIdx] ?? '?') : '?';
                const rowDetail = rowErr?.detail ? ` | ${rowErr.detail}` : '';
                const errMsg = `${String(rowErr?.message || rowErr)}${rowDetail} | RC_ID: ${rcId}`;
                if (errorSamples.length < 50) errorSamples.push(errMsg);
            }
        }
        return { ok, err };
    }
}

// ─── Main Loader ────────────────────────────────────────────────────────────────
async function loadRevProData(): Promise<void> {
    let jobId: number | null = null;
    let rowsProcessed = 0;
    let localFilePath: string | null = null;
    let cleanupLocalFile = false;
    const startTime = Date.now();

    logger.info('═══════════════════════════════════════════════════════════');
    logger.info('   🔄 RevPro-GL Reconciliation Load — starting              ');
    logger.info(`   Mode: ${isLocal ? 'LOCAL' : 'REMOTE (Azure Blob)'}`);
    logger.info('═══════════════════════════════════════════════════════════');

    try {
        jobId = await dataLoadStatusService.recordJobStart(JobName.REVPRO_LOAD, {
            mode: isLocal ? 'local' : 'remote',
            container: AZURE_CONTAINER,
            blob: AZURE_BLOB_NAME,
        }).catch((err) => {
            logger.warn('⚠️ Failed to record job start status (continuing with load):', err);
            return null;
        });

        const resolved = await resolveCsvPath();
        localFilePath = resolved.csvPath;
        cleanupLocalFile = resolved.cleanup;

        if (!fs.existsSync(localFilePath)) {
            throw new Error(`CSV file not found: ${localFilePath}`);
        }

        rowsProcessed = await loadFromCsv(localFilePath);

        await revProRepository.invalidateRevProQueryCache();

        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info(`✅ RevPro-GL Reconciliation Load completed in ${elapsed}s (${rowsProcessed.toLocaleString()} rows)`);

        if (jobId) {
            await dataLoadStatusService.recordJobSuccess(jobId, rowsProcessed, { elapsed: `${elapsed}s` }).catch((err) => {
                logger.warn('⚠️ Failed to record job success status:', err);
            });
        }
    } catch (error: any) {
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        const errorMessage = String(error?.message || error);
        logger.error(`❌ RevPro-GL Reconciliation Load failed after ${elapsed}s: ${errorMessage}`);

        if (jobId) {
            await dataLoadStatusService.recordJobFailure(jobId, errorMessage, rowsProcessed, { elapsed: `${elapsed}s` }).catch((err) => {
                logger.warn('⚠️ Failed to record job failure status:', err);
            });
        }
        throw error;
    } finally {
        if (cleanupLocalFile && localFilePath && fs.existsSync(localFilePath)) {
            fs.unlinkSync(localFilePath);
            logger.info(`🧹 Cleaned up temp file: ${localFilePath}`);
        }
    }
}

async function loadFromCsv(csvPath: string): Promise<number> {
    const insertColumns = COLUMN_MAP.map((c) => c.pg);
    const colList = insertColumns.map((pg) => `"${pg}"`).join(', ');
    const colCount = insertColumns.length;
    const singleInsertQuery = `INSERT INTO revpro_gl_reconciliation (${colList}) VALUES (${Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ')})`;

    const client = await PostgresWriteConnection.getClient();

    try {
        logger.info('🔗 Connected to PostgreSQL');

        let successCount = 0;
        let errorCount = 0;
        let skippedCount = 0;
        const errorSamples: string[] = [];
        const startTime = Date.now();

        await client.query('BEGIN');

        logger.info('🗑️  Truncating revpro_gl_reconciliation (full snapshot reload)...');
        await client.query('TRUNCATE TABLE revpro_gl_reconciliation');

        logger.info('📖 Streaming & inserting CSV rows as-is (no grouping/deduplication at load time)...');
        const quoteFixer = createCsvQuoteFixer();
        const parser = fs.createReadStream(csvPath, { encoding: 'utf-8' })
            .pipe(quoteFixer.stream)
            .pipe(parse({
                columns: true,
                skip_empty_lines: true,
                trim: true,
                bom: true,
                relax_column_count: true,
                relax_quotes: true,
                skip_records_with_error: true,
                max_record_size: 1_048_576, // 1 MB per record — free-text error columns can be long
            }));

        parser.on('skip', (err: Error) => {
            skippedCount++;
            if (skippedCount <= 50) logger.warn(`⚠️  [CSV_SKIP #${skippedCount}] ${String(err?.message || err)}`);
        });

        let batch: any[][] = [];
        for await (const record of parser) {
            const rec = record as Record<string, string>;
            const values = COLUMN_MAP.map((col) => parseValue(rec[col.csv], col.type));
            batch.push(values);

            if (batch.length >= BATCH_SIZE) {
                const result = await insertBatch(client, batch, colList, colCount, singleInsertQuery, errorSamples);
                successCount += result.ok;
                errorCount += result.err;
                batch = [];
                if (successCount % 50_000 < BATCH_SIZE) {
                    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
                    logger.info(`   📈 ${successCount.toLocaleString()} rows (${elapsed}s, errors: ${errorCount})`);
                }
            }
        }

        if (batch.length > 0) {
            const result = await insertBatch(client, batch, colList, colCount, singleInsertQuery, errorSamples);
            successCount += result.ok;
            errorCount += result.err;
        }

        await client.query('COMMIT');

        const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info('\n✅ RevPro-GL load complete!');
        logger.info(`   Rows inserted: ${successCount.toLocaleString()}`);
        logger.info(`   Errors (DB):   ${errorCount}  |  Skipped (CSV): ${skippedCount}  |  Quotes fixed: ${quoteFixer.getFixedCount().toLocaleString()}`);
        logger.info(`   Total time:    ${totalTime}s`);
        if (errorSamples.length > 0) {
            logger.warn(`⚠️  Sample errors (first ${errorSamples.length}):`);
            for (const s of errorSamples) logger.warn(`   ${s}`);
        }

        return successCount;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => { /* ignore */ });
        throw err;
    } finally {
        client.release();
    }
}

loadRevProData()
    .then(() => {
        logger.info('👋 Done.');
        process.exit(0);
    })
    .catch((err) => {
        logger.error('💥 RevPro-GL load failed:', err);
        process.exit(1);
    });

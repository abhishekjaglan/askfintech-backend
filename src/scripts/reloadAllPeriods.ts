/**
 * MJE Period-by-Period Reload Script
 *
 * Reloads all MJE data period by period in DESCENDING order (most recent first).
 * For each period:
 *   1. DELETE existing rows for that period
 *   2. INSERT all rows from CSV for that period (batch inserts)
 *
 * This is efficient because:
 *   - DELETE is fast (single statement per period)
 *   - INSERT uses multi-row batches (500 rows/INSERT)
 *   - Processes most recent data first
 *
 * Usage:
 *   npm run mje:reload-all-periods
 *   # Or with local file:
 *   npx tsx src/scripts/reloadAllPeriods.ts /path/to/mjefull.csv
 *
 * Expected time: ~30-60 minutes for 9M rows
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
const LOCAL_FILE_NAME = 'mjefull_reload.csv';

// ─── Performance Tuning ────────────────────────────────────────────────────────
const BATCH_SIZE = 500;

// ─── Column Mapping (same as MjeIncrementalLoadJob) ────────────────────────────
type PgType = 'INTEGER' | 'BIGINT' | 'DECIMAL' | 'TIMESTAMP' | 'DATE' | 'TEXT';
interface ColumnDef { csv: string; pg: string; type: PgType; }

const COLUMN_MAP: ColumnDef[] = [
    { csv: 'Accounting Year',                            pg: 'accounting_year',                            type: 'INTEGER'   },
    { csv: 'Accounting Period Year Month',               pg: 'accounting_period_year_month',               type: 'INTEGER'   },
    { csv: 'General Ledger Posted Date',                 pg: 'general_ledger_posted_date',                 type: 'TIMESTAMP' },
    { csv: 'GL Posted Datetime UTC',                     pg: 'gl_posted_datetime_utc',                     type: 'TIMESTAMP' },
    { csv: 'GL Posted Date UTC',                         pg: 'gl_posted_date_utc',                         type: 'DATE'      },
    { csv: 'Ledger Identifier',                          pg: 'ledger_identifier',                          type: 'BIGINT'    },
    { csv: 'Ledger Name',                                pg: 'ledger_name',                                type: 'TEXT'      },
    { csv: 'Seven Segment FML',                          pg: 'seven_segment_fml',                          type: 'TEXT'      },
    { csv: 'Company Code',                               pg: 'company_code',                               type: 'TEXT'      },
    { csv: 'Department Code',                            pg: 'department_code',                            type: 'TEXT'      },
    { csv: 'Natural Account Code',                       pg: 'natural_account_code',                       type: 'TEXT'      },
    { csv: 'Analysis Code',                              pg: 'analysis_code',                              type: 'TEXT'      },
    { csv: 'Industry Code',                              pg: 'industry_code',                              type: 'TEXT'      },
    { csv: 'Geography Code',                             pg: 'geography_code',                             type: 'TEXT'      },
    { csv: 'Intercompany Code',                          pg: 'intercompany_code',                          type: 'TEXT'      },
    { csv: 'Business Segment Code',                      pg: 'business_segment_code',                      type: 'TEXT'      },
    { csv: 'Future2 Code',                               pg: 'future2_code',                               type: 'TEXT'      },
    { csv: 'Company Name',                               pg: 'company_name',                               type: 'TEXT'      },
    { csv: 'Department Name',                            pg: 'department_name',                            type: 'TEXT'      },
    { csv: 'Natural Account Name',                       pg: 'natural_account_name',                       type: 'TEXT'      },
    { csv: 'Analysis Name',                              pg: 'analysis_name',                              type: 'TEXT'      },
    { csv: 'Industry Name',                              pg: 'industry_name',                              type: 'TEXT'      },
    { csv: 'Geography Name',                             pg: 'geography_name',                             type: 'TEXT'      },
    { csv: 'Intercompany Name',                          pg: 'intercompany_name',                          type: 'TEXT'      },
    { csv: 'Business Segment Name',                      pg: 'business_segment_name',                      type: 'TEXT'      },
    { csv: 'FUTURE2 Name',                               pg: 'future2_name',                               type: 'TEXT'      },
    { csv: 'Titan Voucher Number',                       pg: 'titan_voucher_number',                       type: 'TEXT'      },
    { csv: 'Titan Voucher Number OnPrem',                pg: 'titan_voucher_number_onprem',                type: 'TEXT'      },
    { csv: 'Journal Entry ID',                           pg: 'journal_entry_id',                           type: 'TEXT'      },
    { csv: 'General Ledger Account Type Code',           pg: 'general_ledger_account_type_code',           type: 'TEXT'      },
    { csv: 'General Ledger Account Type Name',           pg: 'general_ledger_account_type_name',           type: 'TEXT'      },
    { csv: 'Company Level 1 Code',                       pg: 'company_level_1_code',                       type: 'TEXT'      },
    { csv: 'Company Level 1 Name',                       pg: 'company_level_1_name',                       type: 'TEXT'      },
    { csv: 'Country Code Level 1',                       pg: 'country_code_level_1',                       type: 'TEXT'      },
    { csv: 'Country Name Level 1',                       pg: 'country_name_level_1',                       type: 'TEXT'      },
    { csv: 'Business Level 2 Code',                      pg: 'business_level_2_code',                      type: 'TEXT'      },
    { csv: 'Business Level 2 Name',                      pg: 'business_level_2_name',                      type: 'TEXT'      },
    { csv: 'Geography Level 4 Code',                     pg: 'geography_level_4_code',                     type: 'TEXT'      },
    { csv: 'Geography Level 4 Name',                     pg: 'geography_level_4_name',                     type: 'TEXT'      },
    { csv: 'Natural Account Level 3 Name',               pg: 'natural_account_level_3_name',               type: 'TEXT'      },
    { csv: 'Natural Account Level 4 Name',               pg: 'natural_account_level_4_name',               type: 'TEXT'      },
    { csv: 'Natural Account Level 5 Name',               pg: 'natural_account_level_5_name',               type: 'TEXT'      },
    { csv: 'Department Level 3 Name',                    pg: 'department_level_3_name',                    type: 'TEXT'      },
    { csv: 'Department Level 4 Name',                    pg: 'department_level_4_name',                    type: 'TEXT'      },
    { csv: 'Department Level 5 Name',                    pg: 'department_level_5_name',                    type: 'TEXT'      },
    { csv: 'Journal Entry Line Description',             pg: 'journal_entry_line_description',             type: 'TEXT'      },
    { csv: 'Journal Entry Line Description OnPrem',      pg: 'journal_entry_line_description_onprem',      type: 'TEXT'      },
    { csv: 'Journal Entry Source Name',                  pg: 'journal_entry_source_name',                  type: 'TEXT'      },
    { csv: 'Journal Entry Source Name OnPrem',           pg: 'journal_entry_source_name_onprem',           type: 'TEXT'      },
    { csv: 'HFM Product Revenue Short Name',             pg: 'hfm_product_revenue_short_name',             type: 'TEXT'      },
    { csv: 'HFM Product Revenue Short Name OnPrem',      pg: 'hfm_product_revenue_short_name_onprem',      type: 'TEXT'      },
    { csv: 'HFM Product Revenue Description',            pg: 'hfm_product_revenue_description',            type: 'TEXT'      },
    { csv: 'HFM Product Revenue Description OnPrem',     pg: 'hfm_product_revenue_description_onprem',     type: 'TEXT'      },
    { csv: 'Journal Entry Parsed Description',           pg: 'journal_entry_parsed_description',           type: 'TEXT'      },
    { csv: 'Journal Entry Parsed Description OnPrem',    pg: 'journal_entry_parsed_description_onprem',    type: 'TEXT'      },
    { csv: 'Journal Entry Batch Name',                   pg: 'journal_entry_batch_name',                   type: 'TEXT'      },
    { csv: 'Journal Entry Batch Name OnPrem',            pg: 'journal_entry_batch_name_onprem',            type: 'TEXT'      },
    { csv: 'Journal Entry Header Name',                  pg: 'journal_entry_header_name',                  type: 'TEXT'      },
    { csv: 'Revenue Contract Identifier',                pg: 'revenue_contract_identifier',                type: 'TEXT'      },
    { csv: 'Journal Entry Header Name OnPrem',           pg: 'journal_entry_header_name_onprem',           type: 'TEXT'      },
    { csv: 'Journal Entry Line Number',                  pg: 'journal_entry_line_number',                  type: 'INTEGER'   },
    { csv: 'Journal Entry Created by First Name',        pg: 'journal_entry_created_by_first_name',        type: 'TEXT'      },
    { csv: 'Journal Entry Created by Last Name',         pg: 'journal_entry_created_by_last_name',         type: 'TEXT'      },
    { csv: 'Journal Entry Created by QuicklookID',       pg: 'journal_entry_created_by_quicklook_id',      type: 'TEXT'      },
    { csv: 'Journal Entry Header Identifier',            pg: 'journal_entry_header_identifier',            type: 'DECIMAL'   },
    { csv: 'Supplier Name',                              pg: 'supplier_name',                              type: 'TEXT'      },
    { csv: 'Supplier ID',                                pg: 'supplier_id',                                type: 'TEXT'      },
    { csv: 'Supplier Name OnPrem',                       pg: 'supplier_name_onprem',                       type: 'TEXT'      },
    { csv: 'Supplier ID OnPrem',                         pg: 'supplier_id_onprem',                         type: 'TEXT'      },
    { csv: 'Supplier Invoice Number',                    pg: 'supplier_invoice_number',                    type: 'TEXT'      },
    { csv: 'Supplier Invoice Number OnPrem',             pg: 'supplier_invoice_number_onprem',             type: 'TEXT'      },
    { csv: 'T&E Quicklook ID',                           pg: 'te_quicklook_id',                            type: 'TEXT'      },
    { csv: 'Supplier Invoice Description',               pg: 'supplier_invoice_description',               type: 'TEXT'      },
    { csv: 'Purchase Order Number',                      pg: 'purchase_order_number',                      type: 'TEXT'      },
    { csv: 'Purchase Order Number OnPrem',               pg: 'purchase_order_number_onprem',               type: 'TEXT'      },
    { csv: 'Supplier Payment Document Number',           pg: 'supplier_payment_document_number',           type: 'TEXT'      },
    { csv: 'Supplier Payment Document Number OnPrem',    pg: 'supplier_payment_document_number_onprem',    type: 'TEXT'      },
    { csv: 'Invoice Line Distribution Description',      pg: 'invoice_line_distribution_description',      type: 'TEXT'      },
    { csv: 'Account Number',                             pg: 'account_number',                             type: 'TEXT'      },
    { csv: 'Account Number OnPrem',                      pg: 'account_number_onprem',                      type: 'TEXT'      },
    { csv: 'Account Name',                               pg: 'account_name',                               type: 'TEXT'      },
    { csv: 'Account Name OnPrem',                        pg: 'account_name_onprem',                        type: 'TEXT'      },
    { csv: 'Transaction Currency Code',                  pg: 'transaction_currency_code',                  type: 'TEXT'      },
    { csv: 'Ledger Currency Code',                       pg: 'ledger_currency_code',                       type: 'TEXT'      },
    { csv: 'Global Currency Code',                       pg: 'global_currency_code',                       type: 'TEXT'      },
    { csv: 'Journal Entry Debit Amount (Functional)',     pg: 'journal_entry_debit_amount_functional',      type: 'DECIMAL'   },
    { csv: 'Journal Entry Credit Amount (Functional)',    pg: 'journal_entry_credit_amount_functional',     type: 'DECIMAL'   },
    { csv: 'Journal Entry Debit Amount (USD)',            pg: 'journal_entry_debit_amount_usd',             type: 'DECIMAL'   },
    { csv: 'Journal Entry Credit Amount (USD)',           pg: 'journal_entry_credit_amount_usd',            type: 'DECIMAL'   },
    { csv: 'Journal Entry Debit Amount (Entered)',        pg: 'journal_entry_debit_amount_entered',         type: 'DECIMAL'   },
    { csv: 'Journal Entry Credit Amount (Entered)',       pg: 'journal_entry_credit_amount_entered',        type: 'DECIMAL'   },
    { csv: 'Journal Entry Net Amount (Entered)',          pg: 'journal_entry_net_amount_entered',           type: 'DECIMAL'   },
    { csv: 'Journal Entry Net Amount (Functional)',       pg: 'journal_entry_net_amount_functional',        type: 'DECIMAL'   },
    { csv: 'Journal Entry Net Amount (USD)',              pg: 'journal_entry_net_amount_usd',               type: 'DECIMAL'   },
    { csv: 'Transaction Company Owner Name',             pg: 'transaction_company_owner_name',             type: 'TEXT'      },
    { csv: 'Transaction Business Tag Name',              pg: 'transaction_business_tag_name',              type: 'TEXT'      },
    { csv: 'Environment Tag Name',                       pg: 'environment_tag_name',                       type: 'TEXT'      },
    { csv: 'Quote Number',                               pg: 'quote_number',                               type: 'TEXT'      },
    // ── Journal Approval ───────────────────────────────────────────
    { csv: 'Journal Approval Status Code',               pg: 'journal_approval_status_code',               type: 'TEXT'      },
    { csv: 'Journal Approval Status Name',               pg: 'journal_approval_status_name',               type: 'TEXT'      },
    { csv: 'Journal Approved By',                        pg: 'journal_approved_by',                        type: 'TEXT'      },
    { csv: 'Accrual Rev Status',                         pg: 'accrual_rev_status',                         type: 'TEXT'      },
];

// ─── Value Parser ──────────────────────────────────────────────────────────────
const MOJIBAKE_PATTERN = /Ã[\x80-\xBF]/;
function fixMojibake(str: string): string {
    if (!MOJIBAKE_PATTERN.test(str)) return str;
    try { return Buffer.from(str, 'latin1').toString('utf8'); } catch { return str; }
}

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
            case 'DECIMAL': {
                const cleaned = v.replace(/[,\s]/g, '');
                if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(cleaned)) return null;
                return cleaned;
            }
            case 'TIMESTAMP': {
                const parts = v.split(/\s+/);
                if (parts.length >= 3 && /^\d{4}$/.test(parts[0]!)) {
                    const d = `${parts[0]!}-${parts[1]!.padStart(2,'0')}-${parts[2]!.padStart(2,'0')}`;
                    const t = parts.slice(3).join(' ');
                    return t ? `${d} ${t}` : `${d} 00:00:00`;
                }
                if (/^\d{4}-\d{1,2}-\d{1,2}/.test(v)) return v;
                if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(v)) {
                    const [m, d, y] = v.split(/[\/\s]/);
                    return `${y}-${m!.padStart(2,'0')}-${d!.padStart(2,'0')} 00:00:00`;
                }
                return null;
            }
            case 'DATE': {
                const parts = v.split(/\s+/);
                if (parts.length >= 3 && /^\d{4}$/.test(parts[0]!)) {
                    return `${parts[0]!}-${parts[1]!.padStart(2,'0')}-${parts[2]!.padStart(2,'0')}`;
                }
                if (/^\d{4}-\d{1,2}-\d{1,2}/.test(v)) return v.substring(0, 10);
                if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(v)) {
                    const [m, d, y] = v.split('/');
                    return `${y}-${m!.padStart(2,'0')}-${d!.padStart(2,'0')}`;
                }
                return null;
            }
            case 'TEXT':
            default:
                return fixMojibake(v);
        }
    } catch { return null; }
}

// ─── CSV Quote Fixer ───────────────────────────────────────────────────────────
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
                            if (nextCh === ',' || nextCh === '\n' || nextCh === '\r') {
                                parts.push('"'); inQuoted = false; pos = qIdx + 1;
                            } else { parts.push('""'); fixedCount++; pos = qIdx + 1; }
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

// ─── Header Mapping ────────────────────────────────────────────────────────────
function buildHeaderMapping(csvHeaders: string[]): { csvIndexForColumn: number[]; periodIndex: number } {
    const csvLookup = new Map<string, number>();
    csvHeaders.forEach((h, i) => {
        const clean = i === 0 ? h.replace(/^\ufeff|^\xef\xbb\xbf|^ï»¿/, '') : h;
        csvLookup.set(clean, i);
    });

    const csvIndexForColumn: number[] = [];
    for (const col of COLUMN_MAP) {
        const idx = csvLookup.get(col.csv);
        csvIndexForColumn.push(idx !== undefined ? idx : -1);
    }

    const periodIndex = csvLookup.get('Accounting Period Year Month');
    if (periodIndex === undefined) {
        throw new Error('Column "Accounting Period Year Month" not found in CSV');
    }

    return { csvIndexForColumn, periodIndex };
}

// ─── Azure Download ────────────────────────────────────────────────────────────
async function downloadFromAzure(): Promise<string> {
    logger.info('☁️  Connecting to Azure Blob Storage...');
    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE not configured');

    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const blobClient = blobServiceClient.getContainerClient(CONTAINER_NAME).getBlobClient(BLOB_NAME);
    if (!(await blobClient.exists())) throw new Error(`Blob not found: ${CONTAINER_NAME}/${BLOB_NAME}`);

    const tmpDir = process.env.MJE_TMP_DIR || '/data1/tmp';
    // const tmpDir = process.env.MJE_TMP_DIR || '/tmp';
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const localFilePath = path.join(tmpDir, LOCAL_FILE_NAME);

    if (fs.existsSync(localFilePath)) {
        logger.info(`🧹 Removing existing file: ${localFilePath}`);
        fs.unlinkSync(localFilePath);
    }

    logger.info(`📥 Downloading ${BLOB_NAME}...`);
    await blobClient.downloadToFile(localFilePath);
    const props = await blobClient.getProperties();
    logger.info(`✅ Downloaded ${((props.contentLength || 0) / 1024 / 1024).toFixed(2)} MB`);

    return localFilePath;
}

// ─── Batch INSERT ──────────────────────────────────────────────────────────────
async function insertBatch(
    client: pg.PoolClient,
    batch: any[][],
    colList: string,
    colCount: number,
    singleInsertQuery: string,
): Promise<{ ok: number; err: number }> {
    if (batch.length === 0) return { ok: 0, err: 0 };

    try {
        const rowClauses: string[] = [];
        for (let r = 0; r < batch.length; r++) {
            rowClauses.push(`(${Array.from({ length: colCount }, (_, i) => `$${r * colCount + i + 1}`).join(', ')})`);
        }
        await client.query(`INSERT INTO manual_journal_entries (${colList}) VALUES ${rowClauses.join(', ')}`, batch.flat());
        return { ok: batch.length, err: 0 };
    } catch {
        // Fallback to row-by-row with SAVEPOINT
        let ok = 0, err = 0;
        for (const values of batch) {
            try {
                await client.query('SAVEPOINT row_sp');
                await client.query(singleInsertQuery, values);
                await client.query('RELEASE SAVEPOINT row_sp');
                ok++;
            } catch {
                try { await client.query('ROLLBACK TO SAVEPOINT row_sp'); } catch { /* ignore */ }
                err++;
            }
        }
        return { ok, err };
    }
}

// ─── Main Reload Function ──────────────────────────────────────────────────────
async function reloadAllPeriods(csvPath: string): Promise<void> {
    logger.info(`\n📂 Reading CSV: ${csvPath}`);

    const pool = new Pool({
        host: config.postgres_host,
        port: config.postgres_port,
        database: config.postgres_db,
        user: config.postgres_write_user,
        password: config.postgres_write_password,
        ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
        statement_timeout: 3600_000, // 1 hour
    });

    const startTime = Date.now();

    // Phase 1: Scan CSV to get distinct periods
    logger.info('\n📊 Phase 1: Scanning CSV for periods...');
    const periods = new Set<number>();
    
    // Use wrapper object to avoid TypeScript narrowing issues with async iterators
    const state: { headerMapping: { csvIndexForColumn: number[]; periodIndex: number } | null } = { headerMapping: null };

    const { stream: scanQuoteFixer, getFixedCount: getScanFixedCount } = createCsvQuoteFixer();
    let scanSkipped = 0;
    const scanParser = fs.createReadStream(csvPath, { encoding: 'latin1' })
        .pipe(scanQuoteFixer)
        .pipe(parse({
            columns: (headers: string[]) => {
                state.headerMapping = buildHeaderMapping(headers);
                logger.info(`✅ Found ${COLUMN_MAP.filter((_, i) => state.headerMapping!.csvIndexForColumn[i]! >= 0).length} mapped columns`);
                return headers;
            },
            skip_empty_lines: true,
            relax_column_count: true,
            relax_quotes: true,
            skip_records_with_error: true,
            max_record_size: 10_485_760,
            bom: true,
        }));
    scanParser.on('skip', () => { scanSkipped++; });

    let totalRows = 0;
    for await (const record of scanParser) {
        totalRows++;
        if (state.headerMapping) {
            const keys = Object.keys(record as Record<string, string>);
            const periodVal = (record as Record<string, string>)[keys[state.headerMapping.periodIndex]!];
            const period = parseInt(String(periodVal).trim(), 10);
            if (!isNaN(period) && period > 0) periods.add(period);
        }
        if (totalRows % 1_000_000 === 0) {
            logger.info(`   Scanned ${(totalRows / 1_000_000).toFixed(1)}M rows, ${periods.size} periods found`);
        }
    }

    if (scanSkipped > 0) logger.warn(`⚠️  Scan phase: skipped ${scanSkipped} malformed rows (quote-fixed: ${getScanFixedCount()})`);
    const sortedPeriods = Array.from(periods).sort((a, b) => b - a); // Descending
    logger.info(`\n✅ Found ${sortedPeriods.length} periods, ${totalRows.toLocaleString()} total rows`);
    logger.info(`   Periods (descending): ${sortedPeriods.slice(0, 5).join(', ')}${sortedPeriods.length > 5 ? '...' : ''}`);

    // Phase 2: Process each period
    logger.info('\n📊 Phase 2: Reloading periods (most recent first)...');

    const colList = COLUMN_MAP.map(c => c.pg).join(', ');
    const colCount = COLUMN_MAP.length;
    const placeholders = Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ');
    const singleInsertQuery = `INSERT INTO manual_journal_entries (${colList}) VALUES (${placeholders})`;

    let totalInserted = 0;
    let totalErrors = 0;
    let totalDeleted = 0;

    for (let pi = 0; pi < sortedPeriods.length; pi++) {
        const period = sortedPeriods[pi]!;
        const periodStart = Date.now();
        logger.info(`\n─── Period ${period} (${pi + 1}/${sortedPeriods.length}) ───`);

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            // Delete existing data for this period
            const deleteResult = await client.query(
                'DELETE FROM manual_journal_entries WHERE accounting_period_year_month = $1',
                [period]
            );
            const deletedCount = deleteResult.rowCount || 0;
            totalDeleted += deletedCount;
            logger.info(`   🗑️  Deleted ${deletedCount.toLocaleString()} rows`);

            // Stream CSV and insert rows for this period
            const { stream: quoteFixer } = createCsvQuoteFixer();
            const periodState: { headerMapping: { csvIndexForColumn: number[]; periodIndex: number } | null } = { headerMapping: null };
            let periodSkipped = 0;

            const parser = fs.createReadStream(csvPath, { encoding: 'latin1' })
                .pipe(quoteFixer)
                .pipe(parse({
                    columns: (headers: string[]) => {
                        periodState.headerMapping = buildHeaderMapping(headers);
                        return headers;
                    },
                    skip_empty_lines: true,
                    relax_column_count: true,
                    relax_quotes: true,
                    skip_records_with_error: true,
                    max_record_size: 10_485_760,
                    bom: true,
                }));
            parser.on('skip', () => { periodSkipped++; });

            let periodInserted = 0;
            let periodErrors = 0;
            let batch: any[][] = [];

            for await (const record of parser) {
                if (!periodState.headerMapping) continue;

                const rec = record as Record<string, string>;
                const keys = Object.keys(rec);
                const rowPeriod = parseInt(String(rec[keys[periodState.headerMapping.periodIndex]!]).trim(), 10);
                if (rowPeriod !== period) continue;

                // Build values array
                const values: any[] = [];
                for (let i = 0; i < COLUMN_MAP.length; i++) {
                    const csvIdx = periodState.headerMapping.csvIndexForColumn[i]!;
                    const raw = csvIdx >= 0 ? rec[keys[csvIdx]!] : undefined;
                    values.push(parseValue(raw, COLUMN_MAP[i]!.type));
                }

                batch.push(values);

                if (batch.length >= BATCH_SIZE) {
                    const { ok, err } = await insertBatch(client, batch, colList, colCount, singleInsertQuery);
                    periodInserted += ok;
                    periodErrors += err;
                    batch = [];
                }
            }

            // Flush remaining batch
            if (batch.length > 0) {
                const { ok, err } = await insertBatch(client, batch, colList, colCount, singleInsertQuery);
                periodInserted += ok;
                periodErrors += err;
            }

            await client.query('COMMIT');

            totalInserted += periodInserted;
            totalErrors += periodErrors;

            const periodElapsed = ((Date.now() - periodStart) / 1000).toFixed(1);
            if (periodSkipped > 0) logger.warn(`   ⚠️  Skipped ${periodSkipped} malformed rows for period ${period}`);
            logger.info(`   ✅ Inserted ${periodInserted.toLocaleString()} rows (${periodErrors} errors) in ${periodElapsed}s`);

            // Update ledger_based_region for this period
            await client.query(`
                UPDATE manual_journal_entries m
                SET ledger_based_region = lrm.region
                FROM ledger_region_map lrm
                WHERE m.ledger_name = lrm.ledger_code
                  AND m.accounting_period_year_month = $1
                  AND m.ledger_based_region IS NULL
            `, [period]);

        } catch (err: any) {
            await client.query('ROLLBACK');
            logger.error(`   ❌ Period ${period} failed: ${err.message}`);
        } finally {
            client.release();
        }
    }

    await pool.end();

    const elapsed = ((Date.now() - startTime) / 1000 / 60).toFixed(1);
    logger.info('\n═══════════════════════════════════════════════════════════');
    logger.info('   ✅ RELOAD COMPLETE');
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info(`   Periods processed: ${sortedPeriods.length}`);
    logger.info(`   Rows deleted:      ${totalDeleted.toLocaleString()}`);
    logger.info(`   Rows inserted:     ${totalInserted.toLocaleString()}`);
    logger.info(`   Errors:            ${totalErrors}`);
    logger.info(`   Total time:        ${elapsed} minutes`);
    logger.info('═══════════════════════════════════════════════════════════');
}

// ─── Main Entry Point ──────────────────────────────────────────────────────────
async function main(): Promise<void> {
    logger.info('═══════════════════════════════════════════════════════════');
    logger.info('   🔄 MJE Period-by-Period Reload Script');
    logger.info(`   Started: ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`);
    logger.info('═══════════════════════════════════════════════════════════');

    let csvPath: string;

    if (process.argv[2] && fs.existsSync(process.argv[2])) {
        csvPath = process.argv[2];
        logger.info(`📂 Using local CSV: ${csvPath}`);
    } else {
        csvPath = await downloadFromAzure();
    }

    await reloadAllPeriods(csvPath);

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

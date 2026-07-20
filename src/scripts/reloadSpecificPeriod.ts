/**
 * MJE Specific-Period Reload Script
 *
 * Truncates data for a SINGLE period and reloads from Azure Blob Storage.
 * Designed for testing new ingestion fixes (encoding, quote handling, etc.).
 *
 * Configuration:
 *   TARGET_PERIOD  — the period to reload (YYYYMM integer)
 *   BLOB_NAME      — CSV file in the mje container (default: adle/specificPeriod.csv)
 *
 * Usage:
 *   npx tsx src/scripts/reloadSpecificPeriod.ts
 *
 * Logs are extremely verbose for debugging — every encoding anomaly, parse
 * failure, and row-level error is captured in both the console and a
 * dedicated error-log file under /data1/tmp/.
 */

import { configDotenv } from 'dotenv';
configDotenv();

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

const { Pool } = pg;

// ═══════════════════════════════════════════════════════════════════════════════
// *** CONFIGURATION — change these values to control what gets reloaded ***
// ═══════════════════════════════════════════════════════════════════════════════
const TARGET_PERIOD = 202603;                           // <-- CHANGE ME
const CONTAINER_NAME = 'mje';
const BLOB_NAME = 'adle/specificPeriod.csv';            // <-- CSV file name in blob
const LOCAL_FILE = `mje_specificPeriod_${TARGET_PERIOD}.csv`;
// ═══════════════════════════════════════════════════════════════════════════════

// ─── Performance ───────────────────────────────────────────────────────────────
const BATCH_SIZE = 500;
const COMMIT_INTERVAL = 50_000;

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
                if (parts.length >= 3 && /^\d{4}$/.test(parts[0]!)) return `${parts[0]!}-${parts[1]!.padStart(2,'0')}-${parts[2]!.padStart(2,'0')}`;
                if (/^\d{4}-\d{1,2}-\d{1,2}/.test(v)) return v.substring(0, 10);
                if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(v)) {
                    const [m, d, y] = v.split('/');
                    return `${y}-${m!.padStart(2,'0')}-${d!.padStart(2,'0')}`;
                }
                return null;
            }
            case 'TEXT': default: return v;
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

// ─── CSV Header Mapping ────────────────────────────────────────────────────────
function buildHeaderMapping(csvHeaders: string[]): { csvIndexForColumn: number[]; unmappedCsvIndices: number[] } {
    const csvLookup = new Map<string, number>();
    csvHeaders.forEach((h, i) => {
        // Strip UTF-8 BOM that survives latin1 decoding as the 3-char sequence ï»¿
        // This affects the very first column header when the CSV has a BOM.
        const clean = i === 0 ? h.replace(/^\ufeff|^\xef\xbb\xbf|^ï»¿/, '') : h;
        csvLookup.set(clean, i);
    });
    const csvIndexForColumn: number[] = [];
    const matchedCsvIndices = new Set<number>();
    for (const col of COLUMN_MAP) {
        const idx = csvLookup.get(col.csv);
        if (idx !== undefined) { csvIndexForColumn.push(idx); matchedCsvIndices.add(idx); }
        else { csvIndexForColumn.push(-1); }
    }
    const unmappedCsvIndices = csvHeaders.map((_, i) => i).filter(i => !matchedCsvIndices.has(i));
    return { csvIndexForColumn, unmappedCsvIndices };
}

// ─── Batch INSERT with Row-Level SAVEPOINT Retry ──────────────────────────────
async function insertBatch(
    client: pg.PoolClient,
    batch: any[][],
    colList: string,
    colCount: number,
    singleInsertQuery: string,
    errorSamples: string[],
    errorLogStream: fs.WriteStream,
): Promise<{ ok: number; err: number }> {
    try {
        const rowClauses: string[] = [];
        for (let r = 0; r < batch.length; r++) {
            rowClauses.push(`(${Array.from({ length: colCount }, (_, i) => `$${r * colCount + i + 1}`).join(', ')})`);
        }
        await client.query(`INSERT INTO manual_journal_entries (${colList}) VALUES ${rowClauses.join(', ')}`, batch.flat());
        return { ok: batch.length, err: 0 };
    } catch (batchErr: any) {
        logger.warn(`⚠️  Batch INSERT failed (${batch.length} rows), retrying row-by-row: ${String(batchErr?.message || batchErr).substring(0, 300)}`);
        errorLogStream.write(`[BATCH_FAIL] ${new Date().toISOString()} ${String(batchErr?.message || batchErr)}\n`);

        let ok = 0;
        let err = 0;
        const companyIdx = COLUMN_MAP.findIndex(c => c.csv === 'Company Name');
        const entryIdx = COLUMN_MAP.findIndex(c => c.csv === 'Journal Entry ID');
        const headerIdx = COLUMN_MAP.findIndex(c => c.csv === 'Journal Entry Header Identifier');
        const periodIdx = COLUMN_MAP.findIndex(c => c.csv === 'Accounting Period Year Month');

        for (const values of batch) {
            try {
                await client.query('SAVEPOINT row_sp');
                await client.query(singleInsertQuery, values);
                await client.query('RELEASE SAVEPOINT row_sp');
                ok++;
            } catch (rowErr: any) {
                try { await client.query('ROLLBACK TO SAVEPOINT row_sp'); } catch { /* ignore */ }
                err++;
                const company = companyIdx >= 0 ? String(values[companyIdx] ?? '?') : '?';
                const entry = entryIdx >= 0 ? String(values[entryIdx] ?? '?') : '?';
                const header = headerIdx >= 0 ? String(values[headerIdx] ?? '?') : '?';
                const period = periodIdx >= 0 ? String(values[periodIdx] ?? '?') : '?';
                const errMsg = `${String(rowErr?.message || rowErr)} | Company: ${company}, Entry: ${entry}, Header: ${header}, Period: ${period}`;
                if (errorSamples.length < 200) errorSamples.push(errMsg);
                errorLogStream.write(`[ROW_ERROR] ${new Date().toISOString()} ${errMsg}\n`);
                // Also log the full row values for forensic analysis
                errorLogStream.write(`  [ROW_DATA] ${JSON.stringify(values)}\n`);
            }
        }
        return { ok, err };
    }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Main
// ═══════════════════════════════════════════════════════════════════════════════
async function main(): Promise<void> {
    const startTime = Date.now();

    console.log('═══════════════════════════════════════════════════════════════');
    console.log(`  MJE Specific-Period Reload — Period ${TARGET_PERIOD}`);
    console.log(`  Blob: ${CONTAINER_NAME}/${BLOB_NAME}`);
    console.log(`  Started: ${new Date().toISOString()}`);
    console.log('═══════════════════════════════════════════════════════════════\n');

    // ── 1. Download CSV from Azure ─────────────────────────────────────────────
    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');

    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const blobClient = blobServiceClient.getContainerClient(CONTAINER_NAME).getBlobClient(BLOB_NAME);

    if (!(await blobClient.exists())) {
        throw new Error(`Blob not found: ${CONTAINER_NAME}/${BLOB_NAME}. Upload the CSV first.`);
    }

    const tmpDir = '/tmp';
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const localFilePath = path.join(tmpDir, LOCAL_FILE);
    if (fs.existsSync(localFilePath)) fs.unlinkSync(localFilePath);

    console.log(`☁️  Downloading ${CONTAINER_NAME}/${BLOB_NAME}...`);
    await blobClient.downloadToFile(localFilePath);
    const props = await blobClient.getProperties();
    const sizeMB = ((props.contentLength || 0) / (1024 * 1024)).toFixed(2);
    console.log(`✅ Downloaded ${sizeMB} MB → ${localFilePath}\n`);

    // ── 2. Byte-level encoding analysis (verbose debug) ────────────────────────
    console.log('═══ ENCODING ANALYSIS ═══');
    const rawSample = Buffer.alloc(Math.min(10 * 1024 * 1024, props.contentLength || 0));
    const fd = fs.openSync(localFilePath, 'r');
    const bytesRead = fs.readSync(fd, rawSample, 0, rawSample.length, 0);
    fs.closeSync(fd);

    const sample = rawSample.subarray(0, bytesRead);
    const crlfCount = countOccurrences(sample, Buffer.from('\r\n'));
    const lfCount = countOccurrences(sample, Buffer.from('\n'));
    const crCount = countOccurrences(sample, Buffer.from('\r'));
    console.log(`  File size:     ${((props.contentLength || 0) / (1024 * 1024)).toFixed(2)} MB`);
    console.log(`  Sample bytes:  ${bytesRead.toLocaleString()}`);
    console.log(`  CRLF (\\r\\n):  ${crlfCount}`);
    console.log(`  LF only:       ${lfCount - crlfCount}`);
    console.log(`  CR only:       ${crCount - crlfCount}`);

    // Scan for non-ASCII bytes
    let nonAsciiCount = 0;
    let nonUtf8Count = 0;
    const nonAsciiSamples: string[] = [];
    for (let i = 0; i < bytesRead; i++) {
        const b = sample[i]!;
        if (b > 127) {
            nonAsciiCount++;
            // Check if it's a valid UTF-8 multi-byte start
            const isValidUtf8Start = (b >= 0xC0 && b < 0xFE);
            if (!isValidUtf8Start || (i + 1 < bytesRead && (sample[i+1]! < 0x80 || sample[i+1]! >= 0xC0))) {
                nonUtf8Count++;
                if (nonAsciiSamples.length < 30) {
                    const ctxStart = Math.max(0, i - 20);
                    const ctxEnd = Math.min(bytesRead, i + 20);
                    const ctx = sample.subarray(ctxStart, ctxEnd).toString('latin1');
                    const latin1Char = String.fromCharCode(b);
                    nonAsciiSamples.push(`  Pos ${i}: byte=0x${b.toString(16).toUpperCase()} latin1='${latin1Char}' ctx: "${ctx}"`);
                }
            }
        }
    }
    console.log(`  Non-ASCII bytes:        ${nonAsciiCount}`);
    console.log(`  Non-UTF8 suspect bytes: ${nonUtf8Count}`);
    if (nonAsciiSamples.length > 0) {
        console.log(`  Samples (first ${nonAsciiSamples.length}):`);
        for (const s of nonAsciiSamples) console.log(s);
    }
    console.log('');

    // ── 3. Set up error log ────────────────────────────────────────────────────
    const errorLogPath = path.join(tmpDir, `mje_reload_errors_${TARGET_PERIOD}_${Date.now()}.log`);
    const errorLogStream = fs.createWriteStream(errorLogPath, { flags: 'w' });
    errorLogStream.write(`=== MJE Specific-Period Reload Error Log ===\n`);
    errorLogStream.write(`Period: ${TARGET_PERIOD} | Blob: ${CONTAINER_NAME}/${BLOB_NAME}\n`);
    errorLogStream.write(`Started: ${new Date().toISOString()}\n`);
    errorLogStream.write(`File size: ${sizeMB} MB | Non-ASCII bytes: ${nonAsciiCount} | Non-UTF8: ${nonUtf8Count}\n\n`);
    console.log(`📝 Error log: ${errorLogPath}\n`);

    // ── 4. Connect to PostgreSQL ───────────────────────────────────────────────
    const colCount = COLUMN_MAP.length;
    const colList = COLUMN_MAP.map(c => `"${c.pg}"`).join(', ');
    const singleInsertQuery = `INSERT INTO manual_journal_entries (${colList}) VALUES (${Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ')})`;

    const pool = new Pool({
        host: config.postgres_host,
        port: config.postgres_port,
        database: config.postgres_db,
        user: config.postgres_write_user,
        password: config.postgres_write_password,
        ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
    });
    const client = await pool.connect();

    try {
        console.log('🔗 Connected to PostgreSQL');

        // Count existing rows
        const existingResult = await client.query(
            'SELECT COUNT(*) AS cnt FROM manual_journal_entries WHERE accounting_period_year_month = $1',
            [TARGET_PERIOD],
        );
        const existingCount = parseInt(existingResult.rows[0].cnt, 10);
        console.log(`📊 Existing rows for period ${TARGET_PERIOD}: ${existingCount.toLocaleString()}`);

        // ── 5. BEGIN transaction → DELETE period → INSERT ──────────────────────
        await client.query('BEGIN');

        console.log(`🗑️  Deleting existing rows for period ${TARGET_PERIOD}...`);
        const deleteResult = await client.query(
            'DELETE FROM manual_journal_entries WHERE accounting_period_year_month = $1',
            [TARGET_PERIOD],
        );
        console.log(`✅ Deleted ${(deleteResult.rowCount ?? 0).toLocaleString()} rows\n`);

        // ── 6. Stream-parse CSV ────────────────────────────────────────────────
        let successCount = 0;
        let errorCount = 0;
        let skippedCount = 0;
        let parseErrorCount = 0;
        let lastCommit = 0;
        let headerMappingDone = false;
        let csvIndexForColumn: number[] = [];
        const errorSamples: string[] = [];
        const parseStartTime = Date.now();

        const quoteFixer = createCsvQuoteFixer();

        // Latin-1 decoder: losslessly converts every byte 0x00-0xFF to a string character.
        // This prevents UTF-8 decode errors from corrupting or skipping rows containing
        // non-ASCII chars (CAÍXABANK, ESPAÑA, non-breaking spaces, etc.)
        const latin1Decoder = new Transform({
            transform(chunk: Buffer, _encoding: string, callback: TransformCallback) {
                callback(null, chunk.toString('latin1'));
            },
        });

        const parser = fs.createReadStream(localFilePath)
            .pipe(latin1Decoder)
            .pipe(quoteFixer.stream)
            .pipe(parse({
                columns: true,
                skip_empty_lines: true,
                // Avoid CSV_NON_TRIMABLE_CHAR_AFTER_CLOSING_QUOTE on NBSP-like bytes.
                // Value normalization still happens in parseValue().
                trim: false,
                bom: true,
                relax_column_count: true,
                relax_quotes: true,
                skip_records_with_error: true,
                max_record_size: 10_485_760,
            }));

        parser.on('skip', (err: Error) => {
            skippedCount++;
            const msg = `[CSV_SKIP #${skippedCount}] ${String(err?.message || err)}`;
            errorLogStream.write(`${new Date().toISOString()} ${msg}\n`);
            // Log ALL skips to console (verbose mode for debugging)
            console.warn(`⚠️  ${msg}`);
        });

        let batch: any[][] = [];

        for await (const record of parser) {
            // ── Header validation (first record only) ──────────────────
            if (!headerMappingDone) {
                const csvHeaders = Object.keys(record as Record<string, string>);
                const mapping = buildHeaderMapping(csvHeaders);
                csvIndexForColumn = mapping.csvIndexForColumn;

                const presentCount = csvIndexForColumn.filter(i => i >= 0).length;
                const missingCount = csvIndexForColumn.filter(i => i < 0).length;
                const missingCols = COLUMN_MAP.filter((_, i) => csvIndexForColumn[i] === -1).map(c => c.csv);

                console.log('═══ CSV HEADER MAPPING ═══');
                console.log(`  CSV columns:     ${csvHeaders.length}`);
                console.log(`  Matched to PG:   ${presentCount} / ${colCount}`);
                if (missingCount > 0) console.log(`  Missing (→NULL): ${missingCount}: ${missingCols.join(', ')}`);
                if (mapping.unmappedCsvIndices.length > 0) {
                    const extras = mapping.unmappedCsvIndices.map(i => csvHeaders[i]);
                    console.warn(`  ⚠️  Extra CSV columns (ignored): ${extras.join(', ')}`);
                }
                console.log('');

                errorLogStream.write(`CSV columns: ${csvHeaders.length}, Matched: ${presentCount}, Missing: ${missingCount}\n`);
                if (missingCount > 0) errorLogStream.write(`Missing columns: ${missingCols.join(', ')}\n`);
                errorLogStream.write('\n');

                headerMappingDone = true;
            }

            // ── Map record → values array ──────────────────────────────
            try {
                const rec = record as Record<string, string>;
                const csvHeaders = Object.keys(rec);
                const values: any[] = [];

                for (let c = 0; c < COLUMN_MAP.length; c++) {
                    const csvIdx = csvIndexForColumn[c]!;
                    values.push(csvIdx < 0 ? null : parseValue(rec[csvHeaders[csvIdx]!], COLUMN_MAP[c]!.type));
                }

                batch.push(values);

                if (batch.length >= BATCH_SIZE) {
                    const result = await insertBatch(client, batch, colList, colCount, singleInsertQuery, errorSamples, errorLogStream);
                    successCount += result.ok;
                    errorCount += result.err;
                    batch = [];

                    if (successCount - lastCommit >= COMMIT_INTERVAL) {
                        await client.query('COMMIT');
                        await client.query('BEGIN');
                        lastCommit = successCount;
                    }

                    // Progress every 10k rows (verbose mode)
                    if (successCount % 10_000 < BATCH_SIZE) {
                        const elapsed = ((Date.now() - parseStartTime) / 1000).toFixed(1);
                        const rate = elapsed !== '0.0' ? Math.round(successCount / parseFloat(elapsed)) : 0;
                        console.log(
                            `   📈 ${successCount.toLocaleString()} rows ` +
                            `(${elapsed}s, ~${rate}/s, DB errors: ${errorCount}, CSV skipped: ${skippedCount}, parse errors: ${parseErrorCount})`,
                        );
                    }
                }
            } catch (mapErr: any) {
                parseErrorCount++;
                const msg = `[PARSE_ERROR #${parseErrorCount}] ${String(mapErr?.message || mapErr)}`;
                errorLogStream.write(`${new Date().toISOString()} ${msg}\n`);
                if (parseErrorCount <= 50) console.warn(`⚠️  ${msg}`);
            }
        }

        // Flush remaining
        if (batch.length > 0) {
            const result = await insertBatch(client, batch, colList, colCount, singleInsertQuery, errorSamples, errorLogStream);
            successCount += result.ok;
            errorCount += result.err;
        }

        await client.query('COMMIT');

        // ── 7. Summary ─────────────────────────────────────────────────────────
        const totalTime = ((Date.now() - parseStartTime) / 1000).toFixed(1);
        const totalLoss = errorCount + skippedCount + parseErrorCount;
        const totalProcessed = successCount + totalLoss;

        console.log('\n═══════════════════════════════════════════════════════════════');
        console.log('  RELOAD COMPLETE');
        console.log('═══════════════════════════════════════════════════════════════');
        console.log(`  Period:          ${TARGET_PERIOD}`);
        console.log(`  Rows deleted:    ${(deleteResult.rowCount ?? 0).toLocaleString()}`);
        console.log(`  Rows inserted:   ${successCount.toLocaleString()}`);
        console.log(`  DB errors:       ${errorCount}`);
        console.log(`  CSV skipped:     ${skippedCount}`);
        console.log(`  Parse errors:    ${parseErrorCount}`);
        console.log(`  TOTAL LOSS:      ${totalLoss} / ${totalProcessed} (${totalProcessed > 0 ? ((totalLoss / totalProcessed) * 100).toFixed(3) : 0}%)`);
        console.log(`  Quotes fixed:    ${quoteFixer.getFixedCount().toLocaleString()}`);
        console.log(`  Time:            ${totalTime}s (~${(parseFloat(totalTime) / 60).toFixed(1)} min)`);
        console.log(`  Avg rate:        ~${totalTime !== '0.0' ? Math.round(successCount / parseFloat(totalTime)) : 0} rows/s`);
        console.log(`  Error log:       ${errorLogPath}`);

        if (errorSamples.length > 0) {
            console.log(`\n  ⚠️  Sample errors (first ${Math.min(errorSamples.length, 50)}):`);
            for (const s of errorSamples.slice(0, 50)) console.log(`    ${s}`);
        }

        // ── Populate ledger_based_region from ledger_region_map ──────────────
        console.log('\n🗺️  Populating ledger_based_region for loaded period...');
        const regionMapResult = await client.query(`
            UPDATE manual_journal_entries m
            SET ledger_based_region = lrm.region
            FROM ledger_region_map lrm
            WHERE m.ledger_name = lrm.ledger_code
              AND m.ledger_based_region IS NULL
              AND m.accounting_period_year_month = $1
        `, [TARGET_PERIOD]);
        const regionFallbackResult = await client.query(`
            UPDATE manual_journal_entries
            SET ledger_based_region = 'ATM Consol Hybrid'
            WHERE ledger_based_region IS NULL
              AND accounting_period_year_month = $1
        `, [TARGET_PERIOD]);
        console.log(`   Mapped: ${regionMapResult.rowCount} rows | Fallback: ${regionFallbackResult.rowCount} rows`);

        // Validate final count in DB
        const finalResult = await client.query(
            'SELECT COUNT(*) AS cnt FROM manual_journal_entries WHERE accounting_period_year_month = $1',
            [TARGET_PERIOD],
        );
        const finalCount = parseInt(finalResult.rows[0].cnt, 10);
        console.log(`\n  🔍 Validation: ${finalCount.toLocaleString()} rows in DB for period ${TARGET_PERIOD}`);
        if (finalCount !== successCount) {
            console.warn(`  ⚠️  MISMATCH: inserted ${successCount.toLocaleString()} but DB shows ${finalCount.toLocaleString()}`);
        } else {
            console.log(`  ✅ Row count matches.`);
        }

        console.log('\n📊 Refreshing materialized views...');
        await mjeMatService.refreshAll();

        // Write summary to error log
        errorLogStream.write(`\n=== SUMMARY ===\n`);
        errorLogStream.write(`Inserted: ${successCount} | DB Errors: ${errorCount} | CSV Skipped: ${skippedCount} | Parse Errors: ${parseErrorCount}\n`);
        errorLogStream.write(`Quotes Fixed: ${quoteFixer.getFixedCount()} | Non-ASCII bytes: ${nonAsciiCount}\n`);
        errorLogStream.write(`Final DB count: ${finalCount} | Expected: ${successCount}\n`);
        errorLogStream.end();

        console.log('\n═══════════════════════════════════════════════════════════════\n');

    } catch (error: any) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error(`\n❌ FATAL ERROR — transaction rolled back. Original data preserved.`);
        console.error(String(error?.message || error));
        errorLogStream.write(`\n[FATAL] ${new Date().toISOString()} ${String(error?.message || error)}\n`);
        errorLogStream.end();
        throw error;
    } finally {
        client.release();
        await pool.end();
        // Clean up temp file
        if (fs.existsSync(localFilePath)) {
            fs.unlinkSync(localFilePath);
            console.log(`🧹 Cleaned up: ${localFilePath}`);
        }
        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
        console.log(`⏱️  Total wall time: ${elapsed}s`);
    }
}

// ─── Utility ───────────────────────────────────────────────────────────────────
function countOccurrences(buf: Buffer, pattern: Buffer): number {
    let count = 0;
    let idx = 0;
    while (true) {
        idx = buf.indexOf(pattern, idx);
        if (idx === -1) break;
        count++;
        idx += pattern.length;
    }
    return count;
}

// ─── Run ───────────────────────────────────────────────────────────────────────
main().catch((err) => {
    console.error('❌ Script failed:', err);
    process.exit(1);
});

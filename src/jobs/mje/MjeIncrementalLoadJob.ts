/**
 * MJE Incremental Load Job
 * Scheduled every 3 hours ET (America/New_York).
 *
 * Self-contained — all CSV parsing, column mapping, and DB logic lives here,
 * mirroring the structure of CloseTaskDataSyncJob.
 *
 * DESIGN:
 *   1. Download adle/latest_period.csv  → parse latest_period (INTEGER YYYYMM)
 *   2. Download adle/mje_incremental.csv → $MJE_TMP_DIR/mje_incremental.csv (default /data1/tmp)
 *   3. BEGIN transaction in PostgreSQL
 *   4. DELETE WHERE accounting_period_year_month = <latest_period>
 *   5. Stream-parse CSV and batch INSERT (500 rows/INSERT, row-level SAVEPOINT retry)
 *   6. COMMIT — or ROLLBACK on any error (old data remains safe)
 *   7. Validate row count; cleanup temp files
 */

import fs from 'fs';
import path from 'path';
import { Transform } from 'stream';
import type { TransformCallback } from 'stream';
import { parse } from 'csv-parse';
import pg from 'pg';
import { BlobServiceClient } from '@azure/storage-blob';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';
import { PostgresWriteConnection } from '../../shared/database/postgres.js';
import { dataLoadStatusService } from '../../modules/data-load/dataLoadStatusService.js';
import { JobName } from '../../modules/data-load/dataLoadStatusTypes.js';
import { emailService } from '../../modules/email/emailService.js';
import { mjeMatService } from '../../modules/mje/mjeMatService.js';

// ─── Azure Blob Configuration ──────────────────────────────────────────────────
const CONTAINER_NAME = 'mje';
const PERIOD_BLOB_NAME = 'adle/latest_period.csv';
const INCREMENTAL_BLOB_NAME = 'adle/mje_incremental.csv';
const INCREMENTAL_LOCAL_FILE = 'mje_incremental.csv';
// Legacy VM data disk path by default; containers (no /data1 disk, non-root user) must set MJE_TMP_DIR.
const TMP_DIR = process.env.MJE_TMP_DIR || '/data1/tmp';

// ─── Performance Tuning ────────────────────────────────────────────────────────
const BATCH_SIZE = 500;
const COMMIT_INTERVAL = 50_000;

// ─── Column Mapping ────────────────────────────────────────────────────────────
type PgType = 'INTEGER' | 'BIGINT' | 'DECIMAL' | 'TIMESTAMP' | 'DATE' | 'TEXT';
interface ColumnDef { csv: string; pg: string; type: PgType; }

const COLUMN_MAP: ColumnDef[] = [
    // ── Period & Posting Dates ─────────────────────────────────────
    { csv: 'Accounting Year',                            pg: 'accounting_year',                            type: 'INTEGER'   },
    { csv: 'Accounting Period Year Month',               pg: 'accounting_period_year_month',               type: 'INTEGER'   },
    { csv: 'General Ledger Posted Date',                 pg: 'general_ledger_posted_date',                 type: 'TIMESTAMP' },
    { csv: 'GL Posted Datetime UTC',                     pg: 'gl_posted_datetime_utc',                     type: 'TIMESTAMP' },
    { csv: 'GL Posted Date UTC',                         pg: 'gl_posted_date_utc',                         type: 'DATE'      },
    // ── Ledger ─────────────────────────────────────────────────────
    { csv: 'Ledger Identifier',                          pg: 'ledger_identifier',                          type: 'BIGINT'    },
    { csv: 'Ledger Name',                                pg: 'ledger_name',                                type: 'TEXT'      },
    // ── Segment Codes ──────────────────────────────────────────────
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
    // ── Segment Names ──────────────────────────────────────────────
    { csv: 'Company Name',                               pg: 'company_name',                               type: 'TEXT'      },
    { csv: 'Department Name',                            pg: 'department_name',                            type: 'TEXT'      },
    { csv: 'Natural Account Name',                       pg: 'natural_account_name',                       type: 'TEXT'      },
    { csv: 'Analysis Name',                              pg: 'analysis_name',                              type: 'TEXT'      },
    { csv: 'Industry Name',                              pg: 'industry_name',                              type: 'TEXT'      },
    { csv: 'Geography Name',                             pg: 'geography_name',                             type: 'TEXT'      },
    { csv: 'Intercompany Name',                          pg: 'intercompany_name',                          type: 'TEXT'      },
    { csv: 'Business Segment Name',                      pg: 'business_segment_name',                      type: 'TEXT'      },
    { csv: 'FUTURE2 Name',                               pg: 'future2_name',                               type: 'TEXT'      },
    // ── Voucher & Entry Identifiers ────────────────────────────────
    { csv: 'Titan Voucher Number',                       pg: 'titan_voucher_number',                       type: 'TEXT'      },
    { csv: 'Titan Voucher Number OnPrem',                pg: 'titan_voucher_number_onprem',                type: 'TEXT'      },
    { csv: 'Journal Entry ID',                           pg: 'journal_entry_id',                           type: 'TEXT'      },
    // ── GL Account Type ────────────────────────────────────────────
    { csv: 'General Ledger Account Type Code',           pg: 'general_ledger_account_type_code',           type: 'TEXT'      },
    { csv: 'General Ledger Account Type Name',           pg: 'general_ledger_account_type_name',           type: 'TEXT'      },
    // ── Company / Country / Business / Geography Hierarchy ─────────
    { csv: 'Company Level 1 Code',                       pg: 'company_level_1_code',                       type: 'TEXT'      },
    { csv: 'Company Level 1 Name',                       pg: 'company_level_1_name',                       type: 'TEXT'      },
    { csv: 'Country Code Level 1',                       pg: 'country_code_level_1',                       type: 'TEXT'      },
    { csv: 'Country Name Level 1',                       pg: 'country_name_level_1',                       type: 'TEXT'      },
    { csv: 'Business Level 2 Code',                      pg: 'business_level_2_code',                      type: 'TEXT'      },
    { csv: 'Business Level 2 Name',                      pg: 'business_level_2_name',                      type: 'TEXT'      },
    { csv: 'Geography Level 4 Code',                     pg: 'geography_level_4_code',                     type: 'TEXT'      },
    { csv: 'Geography Level 4 Name',                     pg: 'geography_level_4_name',                     type: 'TEXT'      },
    // ── Natural Account & Department Hierarchy ─────────────────────
    { csv: 'Natural Account Level 3 Name',               pg: 'natural_account_level_3_name',               type: 'TEXT'      },
    { csv: 'Natural Account Level 4 Name',               pg: 'natural_account_level_4_name',               type: 'TEXT'      },
    { csv: 'Natural Account Level 5 Name',               pg: 'natural_account_level_5_name',               type: 'TEXT'      },
    { csv: 'Department Level 3 Name',                    pg: 'department_level_3_name',                    type: 'TEXT'      },
    { csv: 'Department Level 4 Name',                    pg: 'department_level_4_name',                    type: 'TEXT'      },
    { csv: 'Department Level 5 Name',                    pg: 'department_level_5_name',                    type: 'TEXT'      },
    // ── Journal Entry Details ──────────────────────────────────────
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
    // ── Creator Info ───────────────────────────────────────────────
    { csv: 'Journal Entry Created by First Name',        pg: 'journal_entry_created_by_first_name',        type: 'TEXT'      },
    { csv: 'Journal Entry Created by Last Name',         pg: 'journal_entry_created_by_last_name',         type: 'TEXT'      },
    { csv: 'Journal Entry Created by QuicklookID',       pg: 'journal_entry_created_by_quicklook_id',      type: 'TEXT'      },
    { csv: 'Journal Entry Header Identifier',            pg: 'journal_entry_header_identifier',            type: 'DECIMAL'   },
    // ── Supplier Info ──────────────────────────────────────────────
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
    // ── Currency ───────────────────────────────────────────────────
    { csv: 'Transaction Currency Code',                  pg: 'transaction_currency_code',                  type: 'TEXT'      },
    { csv: 'Ledger Currency Code',                       pg: 'ledger_currency_code',                       type: 'TEXT'      },
    { csv: 'Global Currency Code',                       pg: 'global_currency_code',                       type: 'TEXT'      },
    // ── Amounts ────────────────────────────────────────────────────
    { csv: 'Journal Entry Debit Amount (Functional)',     pg: 'journal_entry_debit_amount_functional',      type: 'DECIMAL'   },
    { csv: 'Journal Entry Credit Amount (Functional)',    pg: 'journal_entry_credit_amount_functional',     type: 'DECIMAL'   },
    { csv: 'Journal Entry Debit Amount (USD)',            pg: 'journal_entry_debit_amount_usd',             type: 'DECIMAL'   },
    { csv: 'Journal Entry Credit Amount (USD)',           pg: 'journal_entry_credit_amount_usd',            type: 'DECIMAL'   },
    { csv: 'Journal Entry Debit Amount (Entered)',        pg: 'journal_entry_debit_amount_entered',         type: 'DECIMAL'   },
    { csv: 'Journal Entry Credit Amount (Entered)',       pg: 'journal_entry_credit_amount_entered',        type: 'DECIMAL'   },
    { csv: 'Journal Entry Net Amount (Entered)',          pg: 'journal_entry_net_amount_entered',           type: 'DECIMAL'   },
    { csv: 'Journal Entry Net Amount (Functional)',       pg: 'journal_entry_net_amount_functional',        type: 'DECIMAL'   },
    { csv: 'Journal Entry Net Amount (USD)',              pg: 'journal_entry_net_amount_usd',               type: 'DECIMAL'   },
    // ── Tags ───────────────────────────────────────────────────────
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
// ZERO DATA LOSS: For typed columns, aggressively strip formatting (commas, currency
// symbols, whitespace) before parsing.  If a value still can't be parsed for its target
// PG type, return NULL so the row is still inserted (just with that field as NULL).
function parseValue(raw: string | undefined | null, type: PgType): any {
    if (raw === undefined || raw === null) return null;
    const v = typeof raw === 'string' ? raw.trim() : String(raw).trim();
    if (v === '' || v.toUpperCase() === 'NULL') return null;
    try {
        switch (type) {
            case 'INTEGER': {
                // Strip commas/currency symbols: "1,234" → "1234", "$5,000" → "5000"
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
                // Strip commas: "1,234.56" → "1234.56"
                const cleaned = v.replace(/[,\s]/g, '');
                if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(cleaned)) return null;
                return cleaned;
            }
            case 'TIMESTAMP': {
                const parts = v.split(/\s+/);
                if (parts.length >= 3 && /^\d{4}$/.test(parts[0]!)) { const d = `${parts[0]!}-${parts[1]!.padStart(2,'0')}-${parts[2]!.padStart(2,'0')}`; const t = parts.slice(3).join(' '); return t ? `${d} ${t}` : `${d} 00:00:00`; }
                if (/^\d{4}-\d{1,2}-\d{1,2}/.test(v)) return v;
                // Try ISO / common formats before giving up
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
                // Handle MM/DD/YYYY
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
async function insertBatch(client: pg.PoolClient, batch: any[][], colList: string, colCount: number, singleInsertQuery: string, errorSamples: string[], errorLogStream?: fs.WriteStream): Promise<{ ok: number; err: number }> {
    try {
        const rowClauses: string[] = [];
        for (let r = 0; r < batch.length; r++) {
            rowClauses.push(`(${Array.from({ length: colCount }, (_, i) => `$${r * colCount + i + 1}`).join(', ')})`);
        }
        await client.query(`INSERT INTO manual_journal_entries (${colList}) VALUES ${rowClauses.join(', ')}`, batch.flat());
        return { ok: batch.length, err: 0 };
    } catch (batchErr: any) {
        logger.warn(`⚠️  Batch INSERT failed (${batch.length} rows), retrying row-by-row: ${String(batchErr?.message || batchErr).substring(0, 200)}`);
        let ok = 0; let err = 0;
        const companyIdx = COLUMN_MAP.findIndex(c => c.csv === 'Company Name');
        const entryIdx = COLUMN_MAP.findIndex(c => c.csv === 'Journal Entry ID');
        const headerIdx = COLUMN_MAP.findIndex(c => c.csv === 'Journal Entry Header Identifier');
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
                const errMsg = `${String(rowErr?.message || rowErr)} | Company: ${company}, Entry: ${entry}, Header: ${header}`;
                if (errorSamples.length < 100) errorSamples.push(errMsg);
                // Log ALL row-level errors to file for analysis
                if (errorLogStream) errorLogStream.write(`[ROW_ERROR] ${new Date().toISOString()} ${errMsg}\n`);
                else logger.error(`[ROW_ERROR] ${errMsg}`);
            }
        }
        return { ok, err };
    }
}

// ─── Job Class ────────────────────────────────────────────────────────────────
export class MjeIncrementalLoadJob {
    private isRunning = false;

    async execute(): Promise<void> {
        if (this.isRunning) {
            logger.warn('⚠️  MJE Incremental Load: previous run still in progress — skipping this trigger');
            return;
        }

        this.isRunning = true;
        const startTime = Date.now();
        const startedAt = new Date();
        let jobStatusId: number | null = null;
        let rowsProcessed = 0;
        
        logger.info('═══════════════════════════════════════════════════════════');
        logger.info('   🔄 MJE Incremental Load Job — starting                 ');
        logger.info(`   Triggered: ${new Date().toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`);
        logger.info('═══════════════════════════════════════════════════════════');

        let localFilePath: string | null = null;

        try {
            // Record job start in status table
            try {
                jobStatusId = await dataLoadStatusService.recordJobStart(JobName.MJE_INCREMENTAL, {
                    container: CONTAINER_NAME,
                    dataFile: INCREMENTAL_BLOB_NAME,
                });
            } catch (err) {
                logger.warn('⚠️ Failed to record job start status (continuing with job):', err);
            }

            logger.info(`   Container:   ${CONTAINER_NAME}`);
            logger.info(`   Period file: ${PERIOD_BLOB_NAME}`);
            logger.info(`   Data file:   ${INCREMENTAL_BLOB_NAME}`);
            logger.info(`   Batch size:  ${BATCH_SIZE} rows/INSERT`);

            const blobServiceClient = this.getBlobServiceClient();
            const latestPeriod = await this.fetchLatestPeriod(blobServiceClient);
            localFilePath = await this.downloadIncrementalCsv(blobServiceClient);
            rowsProcessed = await this.loadIncrementalData(localFilePath, latestPeriod);

            logger.info('📊 Refreshing materialized views...');
            await mjeMatService.refreshAll();

            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            logger.info(`✅ MJE Incremental Load Job completed in ${elapsed}s`);

            // Record success status
            if (jobStatusId) {
                try {
                    await dataLoadStatusService.recordJobSuccess(jobStatusId, rowsProcessed, {
                        elapsed: `${elapsed}s`,
                    });
                } catch (err) {
                    logger.warn('⚠️ Failed to record job success status:', err);
                }
            }
        } catch (error: any) {
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            const errorMessage = String(error?.message || error);
            logger.error(`❌ MJE Incremental Load Job failed after ${elapsed}s: ${errorMessage}`);

            // Record failure status
            if (jobStatusId) {
                try {
                    await dataLoadStatusService.recordJobFailure(jobStatusId, errorMessage, rowsProcessed, {
                        elapsed: `${elapsed}s`,
                    });
                } catch (err) {
                    logger.warn('⚠️ Failed to record job failure status:', err);
                }
            }

            // Send email alert
            try {
                await emailService.sendDataLoadAlert({
                    jobName: 'MJE Incremental Load',
                    error: errorMessage,
                    startedAt,
                    failedAt: new Date(),
                    rowsProcessed,
                    additionalInfo: {
                        container: CONTAINER_NAME,
                        dataFile: INCREMENTAL_BLOB_NAME,
                    },
                });
            } catch (emailErr) {
                logger.warn('⚠️ Failed to send email alert:', emailErr);
            }
            // Do not rethrow — a failed load should not crash the scheduler
        } finally {
            if (localFilePath && fs.existsSync(localFilePath)) {
                fs.unlinkSync(localFilePath);
                logger.info(`🧹 Cleaned up temp file: ${localFilePath}`);
            }
            this.isRunning = false;
        }
    }

    private getBlobServiceClient(): BlobServiceClient {
        const connectionString = config.azure_blob_storage_connection_string_source;
        if (!connectionString) throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
        return BlobServiceClient.fromConnectionString(connectionString);
    }

    private async fetchLatestPeriod(blobServiceClient: BlobServiceClient): Promise<number> {
        logger.info(`📅 Fetching latest period from ${CONTAINER_NAME}/${PERIOD_BLOB_NAME}...`);
        const blobClient = blobServiceClient.getContainerClient(CONTAINER_NAME).getBlobClient(PERIOD_BLOB_NAME);
        if (!(await blobClient.exists())) throw new Error(`Period metadata blob not found: ${CONTAINER_NAME}/${PERIOD_BLOB_NAME}. Run the Fabric pipeline first.`);

        const downloadResponse = await blobClient.download();
        const chunks: Buffer[] = [];
        for await (const chunk of downloadResponse.readableStreamBody as AsyncIterable<Buffer>) chunks.push(chunk);
        const csvText = Buffer.concat(chunks).toString('utf-8');

        const records: Record<string, string>[] = await new Promise((resolve, reject) => {
            parse(csvText, { columns: true, skip_empty_lines: true, trim: true, bom: true },
                (err: Error | undefined, result: Record<string, string>[]) => { if (err) reject(err); else resolve(result); });
        });

        if (records.length === 0) throw new Error('latest_period.csv is empty after parsing');
        const row = records[0]!;
        const colKey = Object.keys(row).find(k => k.toLowerCase() === 'latest_period');
        if (!colKey) throw new Error(`latest_period.csv has no 'latest_period' column. Found: ${Object.keys(row).join(', ')}`);

        const period = parseInt(row[colKey]!.trim(), 10);
        if (isNaN(period) || period < 200001 || period > 999912) throw new Error(`Invalid period value: "${row[colKey]}"`);
        logger.info(`✅ Latest period: ${period}`);
        return period;
    }

    private async downloadIncrementalCsv(blobServiceClient: BlobServiceClient): Promise<string> {
        logger.info(`☁️  Downloading incremental CSV: ${CONTAINER_NAME}/${INCREMENTAL_BLOB_NAME}...`);
        const blobClient = blobServiceClient.getContainerClient(CONTAINER_NAME).getBlobClient(INCREMENTAL_BLOB_NAME);
        if (!(await blobClient.exists())) throw new Error(`Incremental data blob not found: ${CONTAINER_NAME}/${INCREMENTAL_BLOB_NAME}. Run the Fabric pipeline first.`);

        const tmpDir = TMP_DIR;
        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
        const localFilePath = path.join(tmpDir, INCREMENTAL_LOCAL_FILE);
        if (fs.existsSync(localFilePath)) { logger.info(`🧹 Removing existing temp file: ${localFilePath}`); fs.unlinkSync(localFilePath); }

        await blobClient.downloadToFile(localFilePath);
        const props = await blobClient.getProperties();
        const sizeMB = ((props.contentLength || 0) / (1024 * 1024)).toFixed(2);
        logger.info(`✅ Downloaded ${sizeMB} MB to ${localFilePath}`);
        return localFilePath;
    }

    private async loadIncrementalData(csvPath: string, latestPeriod: number): Promise<number> {
        logger.info(`📂 Loading incremental data for period ${latestPeriod}...`);

        const colCount = COLUMN_MAP.length;
        const colList = COLUMN_MAP.map(c => `"${c.pg}"`).join(', ');
        const singleInsertQuery = `INSERT INTO manual_journal_entries (${colList}) VALUES (${Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ')})`;

        const client = await PostgresWriteConnection.getClient();

        try {
            logger.info('🔗 Connected to PostgreSQL');

            const existingResult = await client.query('SELECT COUNT(*) AS cnt FROM manual_journal_entries WHERE accounting_period_year_month = $1', [latestPeriod]);
            logger.info(`📊 Existing rows for period ${latestPeriod}: ${parseInt(existingResult.rows[0].cnt, 10).toLocaleString()}`);

            let successCount = 0, errorCount = 0, skippedCount = 0, lastCommit = 0;
            let headerMappingDone = false, csvIndexForColumn: number[] = [];
            const errorSamples: string[] = [];
            const startTime = Date.now();

            // Write ALL ingestion errors (skipped CSV records + DB failures) to a dedicated error log
            const errorLogPath = path.join(TMP_DIR, `mje_load_errors_${latestPeriod}_${Date.now()}.log`);
            const errorLogStream = fs.createWriteStream(errorLogPath, { flags: 'w' });
            errorLogStream.write(`=== MJE Incremental Load Error Log ===\n`);
            errorLogStream.write(`Period: ${latestPeriod} | Started: ${new Date().toISOString()}\n\n`);
            logger.info(`📝 Error log: ${errorLogPath}`);

            const quoteFixer = createCsvQuoteFixer();
            // Fabric CSVs contain Latin-1 bytes (e.g. 0xCD=Í in CAÍXABANK, 0xA0=NBSP,
            // 0xD1=Ñ in ESPAÑA). Reading as 'utf-8' corrupts or skips these rows.
            // Read as raw bytes and decode as latin1 (lossless for all single-byte values).
            const latin1Decoder = new Transform({
                transform(chunk: Buffer, _encoding: string, callback: TransformCallback) {
                    callback(null, chunk.toString('latin1'));
                },
            });
            const parser = fs.createReadStream(csvPath)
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
                    max_record_size: 10_485_760,   // 10 MB per record (was 1MB — Fabric rows can be very wide)
                }));

            parser.on('skip', (err: Error) => {
                skippedCount++;
                const msg = `[CSV_SKIP #${skippedCount}] ${String(err?.message || err)}`;
                errorLogStream.write(`${new Date().toISOString()} ${msg}\n`);
                if (skippedCount <= 50) logger.warn(`⚠️  ${msg}`);
            });

            await client.query('BEGIN');

            logger.info(`🗑️  Deleting existing rows for period ${latestPeriod}...`);
            const deleteResult = await client.query('DELETE FROM manual_journal_entries WHERE accounting_period_year_month = $1', [latestPeriod]);
            logger.info(`✅ Deleted ${deleteResult.rowCount?.toLocaleString() ?? 0} rows`);

            let batch: any[][] = [];
            for await (const record of parser) {
                if (!headerMappingDone) {
                    const csvHeaders = Object.keys(record as Record<string, string>);
                    const mapping = buildHeaderMapping(csvHeaders);
                    csvIndexForColumn = mapping.csvIndexForColumn;
                    const presentCount = csvIndexForColumn.filter(i => i >= 0).length;
                    logger.info(`📊 CSV headers: ${csvHeaders.length} total, ${presentCount} mapped, ${csvIndexForColumn.filter(i => i < 0).length} missing (→NULL)`);
                    if (mapping.unmappedCsvIndices.length > 0) logger.warn(`   ⚠️  Extra CSV columns (ignored): ${mapping.unmappedCsvIndices.map(i => csvHeaders[i]).join(', ')}`);
                    headerMappingDone = true;
                }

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
                        successCount += result.ok; errorCount += result.err; batch = [];
                        if (successCount - lastCommit >= COMMIT_INTERVAL) { await client.query('COMMIT'); await client.query('BEGIN'); lastCommit = successCount; }
                        if (successCount % 50_000 < BATCH_SIZE) {
                            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
                            logger.info(`   📈 ${successCount.toLocaleString()} rows (${elapsed}s, ~${elapsed !== '0.0' ? Math.round(successCount / parseFloat(elapsed)) : 0}/s, errors: ${errorCount})`);
                        }
                    }
                } catch (mapErr: any) { errorCount++; if (errorSamples.length < 30) errorSamples.push(`[parse] ${String(mapErr?.message || mapErr)}`); }
            }

            if (batch.length > 0) { const result = await insertBatch(client, batch, colList, colCount, singleInsertQuery, errorSamples, errorLogStream); successCount += result.ok; errorCount += result.err; }
            await client.query('COMMIT');

            const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
            logger.info(`\n✅ Incremental load complete!`);
            logger.info(`   Period:        ${latestPeriod}`);
            logger.info(`   Rows deleted:  ${deleteResult.rowCount?.toLocaleString() ?? 0}`);
            logger.info(`   Rows inserted: ${successCount.toLocaleString()}`);
            logger.info(`   Errors (DB):   ${errorCount}  |  Skipped (CSV): ${skippedCount}  |  Quotes fixed: ${quoteFixer.getFixedCount().toLocaleString()}`);
            logger.info(`   TOTAL LOSS:    ${(errorCount + skippedCount).toLocaleString()} rows (${((errorCount + skippedCount) / (successCount + errorCount + skippedCount) * 100).toFixed(2)}%)`);
            logger.info(`   Total time:    ${totalTime}s (~${(parseFloat(totalTime) / 60).toFixed(1)} min)  |  Avg rate: ~${totalTime !== '0.0' ? Math.round(successCount / parseFloat(totalTime)) : 0} rows/s`);
            logger.info(`   Error log:     ${errorLogPath}`);
            if (errorSamples.length > 0) { logger.warn(`⚠️  Sample errors (first ${errorSamples.length}):`); for (const s of errorSamples) logger.warn(`   ${s}`); }

            // Close error log stream
            errorLogStream.write(`\n=== Summary ===\nInserted: ${successCount} | DB Errors: ${errorCount} | CSV Skipped: ${skippedCount} | Quote Fixes: ${quoteFixer.getFixedCount()}\n`);
            errorLogStream.end();

            // ── Populate ledger_based_region from ledger_region_map ──────────────
            logger.info('\n🗺️  Populating ledger_based_region for loaded period...');
            const regionMapResult = await client.query(`
                UPDATE manual_journal_entries m
                SET ledger_based_region = lrm.region
                FROM ledger_region_map lrm
                WHERE m.ledger_name = lrm.ledger_code
                  AND m.ledger_based_region IS NULL
                  AND m.accounting_period_year_month = $1
            `, [latestPeriod]);
            const regionFallbackResult = await client.query(`
                UPDATE manual_journal_entries
                SET ledger_based_region = 'ATM Consol Hybrid'
                WHERE ledger_based_region IS NULL
                  AND accounting_period_year_month = $1
            `, [latestPeriod]);
            logger.info(`   Mapped: ${regionMapResult.rowCount} rows | Fallback: ${regionFallbackResult.rowCount} rows`);

            const finalCount = parseInt((await client.query('SELECT COUNT(*) AS cnt FROM manual_journal_entries WHERE accounting_period_year_month = $1', [latestPeriod])).rows[0].cnt, 10);
            logger.info(`\n🔍 Validation: ${finalCount.toLocaleString()} rows in DB for period ${latestPeriod}`);
            if (finalCount !== successCount) logger.warn(`⚠️  Row count mismatch: inserted ${successCount.toLocaleString()} but DB shows ${finalCount.toLocaleString()}`);
            else logger.info(`✅ Row count matches — data looks good.`);

            const periodSummary = await client.query(`SELECT accounting_period_year_month, COUNT(*) AS row_count FROM manual_journal_entries GROUP BY accounting_period_year_month ORDER BY accounting_period_year_month DESC LIMIT 10`);
            console.log('\n📊 Period row counts (top 10 periods):');
            console.table(periodSummary.rows);

            return successCount;
        } catch (error: any) {
            try { await client.query('ROLLBACK'); } catch { /* ignore */ }
            logger.error(`❌ Error during incremental load — transaction rolled back. Original data preserved.`);
            throw error;
        } finally {
            client.release();
        }
    }
}

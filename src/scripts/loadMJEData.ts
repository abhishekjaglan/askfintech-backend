/**
 * Data Loader Script for Manual Journal Entries (MJE) from Azure Storage
 * Downloads CSV from Azure Blob Storage and loads into PostgreSQL manual_journal_entries table.
 *
 * DESIGN PRINCIPLES:
 *   1. FIXED SCHEMA — The PostgreSQL table is defined in 02-mje-schema.sql with all 97 columns.
 *      The script does NOT alter the table at runtime. No dynamic ADD/ALTER COLUMN.
 *   2. STATIC MAPPING — A compile-time array maps every Fabric CSV column name to its PG column
 *      name and type. If a CSV column is missing → NULL. If CSV has extra columns → ignored.
 *   3. MULTI-ROW INSERT — 500 rows per INSERT (97 cols × 500 = 48,500 params; PG limit 65,535).
 *      For 8.4M rows this means ~16,800 queries instead of 8.4M.
 *   4. ROW-LEVEL RETRY — If a batch INSERT fails, retries each row individually with SAVEPOINTs
 *      so only the bad row is lost, not the whole batch.
 *
 * Source table:
 *   [pub_generalledger_certified_data_cubes_v].[General Ledger - GL Detail Transaction Details]
 *   WHERE [Accounting Year] IN ('2026','2025')
 *     AND [Journal Entry Source Name] IN ('Spreadsheet','Manual')
 *
 * Expected performance (~8.4M rows, ~9.5 GB CSV):
 *   Azure download:  ~2.5 min
 *   CSV + INSERT:    ~10-15 min
 *   Total:           ~13-18 min
 *
 * Usage:
 *   npm run mje:load-data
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
const LOCAL_FILE_NAME = 'mjefull.csv';

// ─── Performance Tuning ────────────────────────────────────────────────────────
/** Rows per multi-row INSERT statement. 97 cols × 500 = 48,500 params (PG max 65,535) */
const BATCH_SIZE = 500;
/** COMMIT every N successful rows to limit WAL size and allow partial recovery */
const COMMIT_INTERVAL = 50_000;

// ─── Static Column Mapping ─────────────────────────────────────────────────────
// This is the SINGLE SOURCE OF TRUTH for how CSV columns map to PostgreSQL columns.
// Derived from the Fabric table schema + firstrow.json query results.
//
// If Fabric adds a new column:
//   1. Add a row to 02-mje-schema.sql
//   2. Add an entry to COLUMN_MAP below
//   3. Rebuild & redeploy — done.

type PgType = 'INTEGER' | 'BIGINT' | 'DECIMAL' | 'TIMESTAMP' | 'DATE' | 'TEXT';

interface ColumnDef {
    /** Exact CSV header name from Fabric */
    csv: string;
    /** Snake_case PostgreSQL column name */
    pg: string;
    /** PostgreSQL data type */
    type: PgType;
}

/**
 * Complete 97-column mapping: Fabric CSV → PostgreSQL
 * Order does not matter — the script matches by CSV header name.
 */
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

    // ── Amounts (all DECIMAL(38,6) in PG) ──────────────────────────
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

// ─── Value Parsers ─────────────────────────────────────────────────────────────

/**
 * Parse a CSV cell value into the appropriate JS value for PostgreSQL.
 * Returns null for empty / "NULL" / undefined cells.  Never throws.
 */
// ─── Mojibake Fix ──────────────────────────────────────────────────────────────
// Fabric CSV exports sometimes double-encode UTF-8: original UTF-8 bytes are
// misread as Latin-1, then re-encoded to UTF-8. This produces mojibake like
// "szÃ¡mlÃ¡k" instead of "számlák". The regex detects the characteristic
// Ã+Latin-1-byte pattern and reverses it via Buffer round-trip.
const MOJIBAKE_PATTERN = /Ã[\x80-\xBF]/;
function fixMojibake(str: string): string {
    if (!MOJIBAKE_PATTERN.test(str)) return str;
    try {
        return Buffer.from(str, 'latin1').toString('utf8');
    } catch {
        return str; // If conversion fails, keep original
    }
}

// ZERO DATA LOSS: Aggressively strip formatting (commas, currency symbols) before
// parsing typed columns. If a value still can't be parsed, return NULL so the row
// is inserted (just with that field as NULL) rather than losing the entire row.
function parseValue(raw: string | undefined | null, type: PgType): any {
    if (raw === undefined || raw === null) return null;
    const v = typeof raw === 'string' ? raw.trim() : String(raw).trim();
    if (v === '' || v.toUpperCase() === 'NULL') return null;

    try {
        switch (type) {
            case 'INTEGER': {
                // Strip commas/currency: "1,234" → "1234", "$5,000" → "5000"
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
                if (parts.length >= 3 && /^\d{4}$/.test(parts[0]!)) {
                    const d = `${parts[0]!}-${parts[1]!.padStart(2, '0')}-${parts[2]!.padStart(2, '0')}`;
                    const t = parts.slice(3).join(' ');
                    return t ? `${d} ${t}` : `${d} 00:00:00`;
                }
                if (/^\d{4}-\d{1,2}-\d{1,2}/.test(v)) return v;
                // Handle MM/DD/YYYY
                if (/^\d{1,2}\/\d{1,2}\/\d{4}/.test(v)) {
                    const [m, d, y] = v.split(/[\/\s]/);
                    return `${y}-${m!.padStart(2,'0')}-${d!.padStart(2,'0')} 00:00:00`;
                }
                return null;
            }
            case 'DATE': {
                const parts = v.split(/\s+/);
                if (parts.length >= 3 && /^\d{4}$/.test(parts[0]!)) {
                    return `${parts[0]!}-${parts[1]!.padStart(2, '0')}-${parts[2]!.padStart(2, '0')}`;
                }
                if (/^\d{4}-\d{1,2}-\d{1,2}/.test(v)) return v.substring(0, 10);
                // Handle MM/DD/YYYY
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
    } catch {
        return null;
    }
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

    const tmpDir = process.env.MJE_TMP_DIR || '/tmp/az';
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

// ─── CSV Quote Fixer (Fabric CSV Pre-processor) ───────────────────────────────

/**
 * Fabric's CSV export wraps fields in quotes but does NOT escape internal quotes.
 * Example:  "Brand(s) "Best Buy""  instead of  "Brand(s) ""Best Buy"""
 *
 * This causes csv-parse to lose sync at the unescaped quote, consume multiple
 * subsequent rows as part of the broken "record", and skip them all.
 * Result: 150K+ skip events eating 8M+ rows.
 *
 * This Transform stream sits between fs.createReadStream and csv-parse.
 * It scans for quotes inside quoted fields and doubles them (" → "") so
 * csv-parse receives valid RFC-4180 CSV.
 *
 * Rules (Fabric CSV model — Fabric NEVER produces "" escapes):
 *   - A " after , or \n or \r or start-of-file = opening quote → enter quoted mode
 *   - Inside a quoted field, Fabric uses \" for embedded quotes and \\ for
 *     literal backslashes.  Count consecutive trailing backslashes before a ":
 *       ODD  (1,3,…) → last \ escapes the " → strip \, double " for csv-parse
 *       EVEN (2,4,…) → each \\ is a literal \ → " is a real closing quote
 *     e.g. "AOD \"Lazarevic\", Beograd"  →  1 bs (odd)  → escaped
 *     e.g. "Feb'25\\"                    →  2 bs (even) → closing
 *   - Inside a quoted field, a " followed by , or \n or \r or EOF = closing quote
 *   - Inside a quoted field, a " followed by whitespace then , or \n or \r = closing quote
 *     (handles trailing spaces / NBSP between closing quote and delimiter)
 *   - Any other " inside a quoted field = unescaped content → double it
 *   - Each " is processed INDIVIDUALLY — Fabric never produces "", so there are
 *     no pre-existing escape sequences to preserve.
 */
function createCsvQuoteFixer(): { stream: Transform; getFixedCount: () => number } {
    let inQuoted = false;
    let carry = '';
    let fixedCount = 0;

    // Characters that may appear between a closing quote and the delimiter
    // in Fabric CSVs. Includes space, tab, AND any non-ASCII byte (0x80+) or
    // control char (0x00-0x1F excluding \n/\r which are handled as delimiters).
    // Fabric's latin1-decoded export can place bytes like 0xCD (Í), 0xA0 (NBSP),
    // 0xC2 (Â) etc. as artifacts between the closing " and the comma.
    const isGarbageOrWs = (ch: string) => {
        const code = ch.charCodeAt(0);
        // Space (0x20), Tab (0x09), any non-ASCII (0x80+), any control char except \n(0x0A)/\r(0x0D)
        return code === 0x20 || code === 0x09 || code >= 0x80
            || (code < 0x20 && code !== 0x0A && code !== 0x0D);
    };

    const stream = new Transform({
        decodeStrings: false, // receive strings directly from the utf-8 readable stream

        transform(chunk: string, _encoding: string, callback: TransformCallback) {
            const input = carry + chunk;
            carry = '';
            const parts: string[] = [];
            let pos = 0;

            while (pos < input.length) {
                if (!inQuoted) {
                    // ── Not inside a quoted field: scan for the next opening quote ──
                    const qIdx = input.indexOf('"', pos);
                    if (qIdx < 0) {
                        parts.push(input.slice(pos));
                        pos = input.length;
                    } else {
                        // Include everything up to and including this opening quote
                        parts.push(input.slice(pos, qIdx + 1));
                        inQuoted = true;
                        pos = qIdx + 1;
                    }
                } else {
                    // ── Inside a quoted field: find the next quote ──
                    const qIdx = input.indexOf('"', pos);
                    if (qIdx < 0) {
                        // No quote in remainder of chunk — output content, wait for more
                        parts.push(input.slice(pos));
                        pos = input.length;
                    } else {
                        // Content between current position and this quote
                        const content = input.slice(pos, qIdx);

                        // ── Check for backslash-escaped quote: \" ──────────
                        // Fabric fields use \" to escape internal quotes, and \\
                        // to escape literal backslashes.  We must count consecutive
                        // trailing backslashes to decide:
                        //   ODD  (1,3,…) → last \ escapes the " → internal quote
                        //   EVEN (2,4,…) → each \\ is a literal \ → " is closing
                        // Examples:
                        //   \"Lazarevic\", Beograd"  → 1 bs  → escaped → internal
                        //   Feb'25\\"                → 2 bs  → literal → closing
                        if (content.length > 0 && content[content.length - 1] === '\\') {
                            let bsCount = 0;
                            for (let i = content.length - 1; i >= 0 && content[i] === '\\'; i--) {
                                bsCount++;
                            }
                            if (bsCount % 2 === 1) {
                                // ODD backslashes: last one escapes the quote
                                // Strip the escaping backslash, double the quote for csv-parse
                                parts.push(content.slice(0, content.length - 1));
                                parts.push('""');
                                fixedCount++;
                                pos = qIdx + 1;
                                continue;
                            }
                            // EVEN backslashes: all literal — quote is NOT escaped.
                            // Fall through to the normal closing-quote logic below.
                        }

                        parts.push(content);

                        if (qIdx + 1 >= input.length) {
                            // Quote is at the very end of this chunk — we need the next
                            // byte to decide if it's a closing quote or internal quote.
                            // Save it for the next transform() call.
                            carry = input.slice(qIdx);
                            pos = input.length;
                        } else {
                            const nextCh = input[qIdx + 1]!;
                            if (nextCh === ',' || nextCh === '\n' || nextCh === '\r') {
                                // ── Closing quote (followed directly by delimiter/newline) ──
                                parts.push('"');
                                inQuoted = false;
                                pos = qIdx + 1; // leave pos at the comma/newline
                            } else if (isGarbageOrWs(nextCh)) {
                                // ── Quote followed by non-ASCII/whitespace byte — peek ahead
                                //    to see if a delimiter follows within a few bytes ──
                                let peek = qIdx + 2;
                                while (peek < input.length && isGarbageOrWs(input[peek]!)) {
                                    peek++;
                                }
                                if (peek >= input.length) {
                                    // Whitespace extends to end of chunk — need more data
                                    carry = input.slice(qIdx);
                                    pos = input.length;
                                } else if (input[peek] === ',' || input[peek] === '\n' || input[peek] === '\r') {
                                    // ── Closing quote + garbage/ws bytes + delimiter ──
                                    // Output the closing quote and STRIP the garbage
                                    // so csv-parse sees <">< ,> directly.
                                    parts.push('"');
                                    inQuoted = false;
                                    pos = peek; // jump past garbage, land on delimiter
                                } else {
                                    // Non-delimiter content follows — internal quote
                                    parts.push('""');
                                    fixedCount++;
                                    pos = qIdx + 1;
                                }
                            } else {
                                // ── Internal unescaped quote — escape it ──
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
            if (carry.length > 0) {
                // Remaining carry is a trailing " at EOF — treat as closing quote
                this.push(carry);
            }
            callback();
        },
    });

    return { stream, getFixedCount: () => fixedCount };
}

// ─── CSV Header Validation ─────────────────────────────────────────────────────

/**
 * Read CSV headers, match against COLUMN_MAP, report mismatches.
 * Returns a lookup: csvHeaderIndex → COLUMN_MAP index (or -1 if unmapped).
 * Also returns the set of COLUMN_MAP indices that are present in the CSV.
 */
function buildHeaderMapping(csvHeaders: string[]): {
    /** For each COLUMN_MAP entry: the CSV header index, or -1 if not in CSV (→ NULL) */
    csvIndexForColumn: number[];
    /** CSV header indices that have no match in COLUMN_MAP (extra/unknown columns) */
    unmappedCsvIndices: number[];
} {
    // Build a lookup: csv header name → csv index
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
        if (idx !== undefined) {
            csvIndexForColumn.push(idx);
            matchedCsvIndices.add(idx);
        } else {
            csvIndexForColumn.push(-1); // This column is missing from CSV → will be NULL
        }
    }

    const unmappedCsvIndices = csvHeaders
        .map((_, i) => i)
        .filter(i => !matchedCsvIndices.has(i));

    return { csvIndexForColumn, unmappedCsvIndices };
}

// ─── Batch INSERT with Row-Level Retry ─────────────────────────────────────────

async function insertBatch(
    client: pg.PoolClient,
    batch: any[][],
    colList: string,
    colCount: number,
    singleInsertQuery: string,
    errorSamples: string[],
): Promise<{ ok: number; err: number }> {
    // ── Fast path: single multi-row INSERT for the whole batch ──
    try {
        const rowClauses: string[] = [];
        for (let r = 0; r < batch.length; r++) {
            const placeholders = Array.from(
                { length: colCount },
                (_, i) => `$${r * colCount + i + 1}`,
            );
            rowClauses.push(`(${placeholders.join(', ')})`);
        }
        const query = `INSERT INTO manual_journal_entries (${colList}) VALUES ${rowClauses.join(', ')}`;
        await client.query(query, batch.flat());
        return { ok: batch.length, err: 0 };
    } catch (batchErr: any) {
        // Log first batch-level error immediately so we can diagnose 100%-fail scenarios
        if (errorSamples.length === 0) {
            logger.error(`❌ First batch INSERT failed: ${String(batchErr?.message || batchErr)}`);
        }
        // ── Slow path: retry each row individually with SAVEPOINT ──
        let ok = 0;
        let err = 0;
        // Find company/entry indices for error reporting
        const companyIdx = COLUMN_MAP.findIndex(c => c.csv === 'Company Name');
        const entryIdx = COLUMN_MAP.findIndex(c => c.csv === 'Journal Entry ID');

        for (const values of batch) {
            try {
                await client.query('SAVEPOINT row_sp');
                await client.query(singleInsertQuery, values);
                await client.query('RELEASE SAVEPOINT row_sp');
                ok++;
            } catch (rowErr: any) {
                try { await client.query('ROLLBACK TO SAVEPOINT row_sp'); } catch { /* ignore */ }
                err++;
                const msg = String(rowErr?.message || rowErr);
                if (errorSamples.length < 100) {
                    const company = companyIdx >= 0 ? String(values[companyIdx] ?? '?') : '?';
                    const entry = entryIdx >= 0 ? String(values[entryIdx] ?? '?') : '?';
                    errorSamples.push(`${msg} | Company: ${company}, Entry: ${entry}`);
                }
                // Log first 3 individual row errors immediately
                if (errorSamples.length <= 3) {
                    logger.error(`❌ Row error #${errorSamples.length}: ${msg}`);
                }
            }
        }
        return { ok, err };
    }
}

// ─── Main Loader ───────────────────────────────────────────────────────────────

async function loadDataFromCSV(csvPath: string, truncate: boolean = true): Promise<void> {
    logger.info('📂 Preparing to load CSV data...');

    // 1. Build the fixed INSERT query from COLUMN_MAP (no dynamic schema changes)
    const colCount = COLUMN_MAP.length;
    const colList = COLUMN_MAP.map(c => `"${c.pg}"`).join(', ');
    const singlePlaceholders = Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ');
    const singleInsertQuery = `INSERT INTO manual_journal_entries (${colList}) VALUES (${singlePlaceholders})`;

    logger.info(`📋 Schema: ${colCount} columns mapped from COLUMN_MAP`);

    // 2. Connect to PostgreSQL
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
        logger.info('🔗 Connected to PostgreSQL');

        // 3. Clear existing data
        if (truncate) {
            logger.info('🧹 Clearing existing data...');
            try {
                await client.query('TRUNCATE TABLE manual_journal_entries RESTART IDENTITY');
                logger.info('✅ Table truncated');
            } catch (e: any) {
                logger.warn(`⚠️  TRUNCATE failed (${e.code}): ${String(e.message)}`);
                logger.info('🔄 Falling back to DELETE...');
                await client.query('DELETE FROM manual_journal_entries');
                try {
                    await client.query('ALTER SEQUENCE manual_journal_entries_id_seq RESTART WITH 1');
                } catch { /* ignore */ }
            }
        }

        // 4. Stream CSV and load
        let successCount = 0;
        let errorCount = 0;
        let skippedCount = 0;
        let lastCommit = 0;
        let headerMappingDone = false;
        let csvIndexForColumn: number[] = [];
        const errorSamples: string[] = [];
        const startTime = Date.now();

        // Pre-process the CSV stream to fix Fabric's unescaped internal quotes
        // BEFORE csv-parse sees them. Without this, csv-parse loses sync at each
        // bad quote and consumes millions of subsequent rows as giant skip events.
        const quoteFixer = createCsvQuoteFixer();

        // Fabric CSVs contain Latin-1 bytes (e.g. 0xCD=Í in CAÍXABANK, 0xA0=NBSP,
        // 0xD1=Ñ in ESPAÑA). Reading as 'utf-8' corrupts or skips these rows.
        // Read as raw bytes and decode as latin1 (lossless for all single-byte values).
        const latin1Decoder = new Transform({
            transform(chunk: Buffer, _encoding: string, callback: TransformCallback) {
                callback(null, chunk.toString('latin1'));
            },
        });
        // Diagnostic ring buffer: capture the last chunk fed into csv-parse
        // so we can hex-dump it when a skip event fires.
        let lastChunkForDiag = '';
        const diagCapture = new Transform({
            decodeStrings: false,
            transform(chunk: string, _encoding: string, callback: TransformCallback) {
                lastChunkForDiag = chunk.length > 2000 ? chunk.slice(-2000) : chunk;
                callback(null, chunk);
            },
        });

        const parser = fs.createReadStream(csvPath)
            .pipe(latin1Decoder)
            .pipe(quoteFixer.stream)
            .pipe(diagCapture)
            .pipe(parse({
                columns: true,              // Parse header row → record objects
                skip_empty_lines: true,
                // Avoid CSV_NON_TRIMABLE_CHAR_AFTER_CLOSING_QUOTE on NBSP-like bytes.
                // Value normalization still happens in parseValue().
                trim: false,
                bom: true,                  // Strip UTF-8 BOM
                relax_column_count: true,   // Handle rows with more/fewer cols than header
                relax_quotes: true,            // Tolerate Fabric's inconsistent quoting
                skip_records_with_error: true,  // Skip malformed rows, don't abort
                max_record_size: 524_288,   // 512 KB — limits cascade damage (real rows are <5 KB)
            }));

        parser.on('skip', (err: Error) => {
            skippedCount++;
            if (skippedCount <= 20) {
                const msg = String(err?.message || err);
                logger.warn(`⚠️  [CSV_SKIP #${skippedCount}] ${msg}`);
                // Hex-dump the area around the problem so we can see exact bytes
                const snippet = String(lastChunkForDiag).slice(0, 500);
                const hexBytes = [...snippet].map(c => {
                    const s = String(c);
                    const code = s.charCodeAt(0);
                    const hex = code.toString(16).padStart(2, '0');
                    const display = (code >= 0x20 && code <= 0x7e) ? s : '.';
                    return `${hex}(${display})`;
                }).join(' ');
                logger.warn(`   🔬 Hex near skip: ${hexBytes}`);
            }
            if (skippedCount % 10_000 === 0) {
                logger.warn(`⚠️  [CSV_SKIP] ${skippedCount.toLocaleString()} records skipped so far`);
            }
        });

        // When columns: true, csv-parse gives us column names on the 'columns' property
        // of the first record. We'll do header validation on the first record.

        await client.query('BEGIN');
        let batch: any[][] = [];

        for await (const record of parser) {
            // ── Header validation (first record only) ──────────────────
            if (!headerMappingDone) {
                const csvHeaders = Object.keys(record as Record<string, string>);
                const mapping = buildHeaderMapping(csvHeaders);
                csvIndexForColumn = mapping.csvIndexForColumn;

                // Report what we found
                const presentCount = csvIndexForColumn.filter(i => i >= 0).length;
                const missingCount = csvIndexForColumn.filter(i => i < 0).length;
                const missingCols = COLUMN_MAP
                    .filter((_, i) => csvIndexForColumn[i] === -1)
                    .map(c => c.csv);

                logger.info(`📊 CSV header analysis:`);
                logger.info(`   CSV columns:     ${csvHeaders.length}`);
                logger.info(`   Matched to PG:   ${presentCount} / ${colCount}`);
                if (missingCount > 0) {
                    logger.info(`   Missing (→NULL): ${missingCount}: ${missingCols.join(', ')}`);
                }
                if (mapping.unmappedCsvIndices.length > 0) {
                    const extras = mapping.unmappedCsvIndices.map(i => csvHeaders[i]);
                    logger.warn(`   ⚠️  Extra CSV columns (ignored): ${extras.join(', ')}`);
                }

                headerMappingDone = true;
            }

            // ── Map record to values array ─────────────────────────────
            try {
                const rec = record as Record<string, string>;
                const csvHeaders = Object.keys(rec);
                const values: any[] = [];

                for (let c = 0; c < COLUMN_MAP.length; c++) {
                    const csvIdx = csvIndexForColumn[c]!;
                    if (csvIdx < 0) {
                        values.push(null); // Column missing from CSV
                    } else {
                        const csvName = csvHeaders[csvIdx]!;
                        values.push(parseValue(rec[csvName], COLUMN_MAP[c]!.type));
                    }
                }

                batch.push(values);

                // ── Flush batch when full ──────────────────────────────────
                if (batch.length >= BATCH_SIZE) {
                    const result = await insertBatch(
                        client, batch, colList, colCount,
                        singleInsertQuery, errorSamples,
                    );
                    successCount += result.ok;
                    errorCount += result.err;
                    batch = [];

                    // Bail out early if first 5000 rows all failed
                    if (successCount === 0 && errorCount >= 5000) {
                        logger.error(`❌ ABORTING: First ${errorCount} rows ALL failed. Sample errors:`);
                        for (const s of errorSamples.slice(0, 5)) logger.error(`   ${s}`);
                        throw new Error(`100% error rate after ${errorCount} rows — check error samples above`);
                    }

                    // Periodic COMMIT
                    if (successCount - lastCommit >= COMMIT_INTERVAL) {
                        await client.query('COMMIT');
                        await client.query('BEGIN');
                        lastCommit = successCount;
                    }

                    // Progress log every ~50k rows
                    if (successCount % 50_000 < BATCH_SIZE) {
                        const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
                        const rate = elapsed !== '0.0' ? Math.round(successCount / parseFloat(elapsed)) : 0;
                        logger.info(
                            `   📈 ${successCount.toLocaleString()} rows ` +
                            `(${elapsed}s, ~${rate}/s, errors: ${errorCount}, skipped: ${skippedCount})`,
                        );
                    }
                }
            } catch (mapErr: any) {
                // Re-throw abort errors so they escape the for-await loop
                if (mapErr?.message?.includes('100% error rate')) throw mapErr;
                errorCount++;
                if (errorSamples.length < 100) {
                    errorSamples.push(`[parse] ${String(mapErr?.message || mapErr)}`);
                }
            }
        }

        // ── Flush remaining rows ───────────────────────────────────────
        if (batch.length > 0) {
            const result = await insertBatch(
                client, batch, colList, colCount,
                singleInsertQuery, errorSamples,
            );
            successCount += result.ok;
            errorCount += result.err;
        }

        await client.query('COMMIT');

        // 5. Summary
        const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
        const avgRate = totalTime !== '0.0' ? Math.round(successCount / parseFloat(totalTime)) : 0;

        logger.info(`\n✅ Data loading complete!`);
        logger.info(`   Successful:  ${successCount.toLocaleString()}`);
        logger.info(`   Insert errors: ${errorCount}`);
        logger.info(`   Skipped (malformed CSV): ${skippedCount}`);
        logger.info(`   Quotes fixed (pre-processor): ${quoteFixer.getFixedCount().toLocaleString()}`);
        logger.info(`   Total time: ${totalTime}s (~${(parseFloat(totalTime) / 60).toFixed(1)} min)`);
        logger.info(`   Avg rate:   ~${avgRate} rows/s`);

        if (errorSamples.length > 0) {
            logger.warn(`⚠️  Sample errors (first ${errorSamples.length}):`);
            for (const s of errorSamples) logger.warn(`   ${s}`);
        }

        // 6. Quick stats
        try {
            const sampleResult = await client.query(
                `SELECT company_name, journal_entry_source_name, general_ledger_account_type_name,
                        journal_entry_net_amount_usd, transaction_currency_code
                 FROM manual_journal_entries LIMIT 5`,
            );
            console.log('\n📋 Sample data:');
            console.table(sampleResult.rows);

            const statsResult = await client.query(`
                SELECT
                    COUNT(*) as total_entries,
                    COUNT(DISTINCT company_code) as unique_companies,
                    COUNT(DISTINCT journal_entry_source_name) as unique_sources,
                    COUNT(DISTINCT general_ledger_account_type_name) as unique_gl_types,
                    COUNT(DISTINCT transaction_currency_code) as unique_currencies,
                    COALESCE(SUM(journal_entry_debit_amount_usd), 0)::text as total_debits_usd,
                    COALESCE(SUM(journal_entry_credit_amount_usd), 0)::text as total_credits_usd
                FROM manual_journal_entries
            `);
            console.log('\n📊 Statistics:');
            console.table(statsResult.rows);
        } catch (statsErr: any) {
            logger.warn(`Could not fetch stats: ${String(statsErr?.message || statsErr)}`);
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
    // Accept optional local CSV path: node build/scripts/loadMJEData.js [/path/to/file.csv]
    const cliPath = process.argv[2];
    const useLocalFile = !!cliPath;
    let localFilePath: string | null = null;

    try {
        logger.info('🏦 MJE Data Loader - Manual Journal Entries');
        logger.info(`📋 Configuration:`);
        logger.info(`   Schema: ${COLUMN_MAP.length} columns (static)`);
        logger.info(`   Batch size: ${BATCH_SIZE} rows/INSERT`);

        if (useLocalFile) {
            // Use provided local file — skip Azure download
            if (!fs.existsSync(cliPath)) {
                throw new Error(`Local CSV not found: ${cliPath}`);
            }
            const sizeMB = (fs.statSync(cliPath).size / (1024 * 1024)).toFixed(2);
            logger.info(`📂 Using local CSV: ${cliPath} (${sizeMB} MB)`);
            localFilePath = cliPath;
        } else {
            // Download from Azure
            logger.info(`   Container: ${CONTAINER_NAME}`);
            logger.info(`   Blob: ${BLOB_NAME}`);
            localFilePath = await downloadFromAzure();
        }

        // Load into PostgreSQL (truncate + reload)
        await loadDataFromCSV(localFilePath, true);

        // Populate ledger_based_region from ledger_region_map
        logger.info('\n🗺️  Populating ledger_based_region...');
        const regionPool = new pg.Pool({
            host: config.postgres_host,
            port: config.postgres_port,
            database: config.postgres_db,
            user: config.postgres_write_user,
            password: config.postgres_write_password,
            ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
        });
        try {
            const regionMapResult = await regionPool.query(`
                UPDATE manual_journal_entries m
                SET ledger_based_region = lrm.region
                FROM ledger_region_map lrm
                WHERE m.ledger_name = lrm.ledger_code
                  AND m.ledger_based_region IS NULL
            `);
            const regionFallbackResult = await regionPool.query(`
                UPDATE manual_journal_entries
                SET ledger_based_region = 'ATM Consol Hybrid'
                WHERE ledger_based_region IS NULL
            `);
            logger.info(`   Mapped: ${regionMapResult.rowCount} rows | Fallback: ${regionFallbackResult.rowCount} rows`);
        } finally {
            await regionPool.end();
        }

        // Refresh materialized views with new data
        logger.info('\n📊 Refreshing materialized views...');
        await mjeMatService.refreshAll();

        logger.info('\n🎉 MJE data load complete!');

    } catch (error: any) {
        logger.error(`❌ Fatal error: ${String(error?.message || error)}`);
        throw error;
    } finally {
        // Only clean up files downloaded from Azure, not user-provided local files
        if (!useLocalFile && localFilePath && fs.existsSync(localFilePath)) {
            fs.unlinkSync(localFilePath);
            logger.info(`🧹 Cleaned up temporary file: ${localFilePath}`);
        }
    }
}

main()
    .then(() => {
        logger.info('✨ MJE load script completed successfully');
        process.exit(0);
    })
    .catch((error) => {
        logger.error(`MJE load script failed: ${String(error?.message || error)}`);
        process.exit(1);
    });

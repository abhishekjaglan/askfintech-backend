/**
 * Local Data Loader Script for Manual Journal Entries (MJE)
 * Reads CSV from local filesystem and loads into Docker PostgreSQL (localhost).
 * 
 * Usage: 
 *   npm run mje:load-local
 * 
 * Expects the CSV file at the project root (same level as backend/):
 *   ../2026MJEs 1.csv
 * 
 * Connects to local Docker PostgreSQL:
 *   host: localhost, port: 5432, user: rag_user, password: rag_password123, db: rag_analytics
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse';
import pg from 'pg';
import { logger } from '../shared/utils/logger.js';
import { mjeMatService } from '../modules/mje/mjeMatService.js';

configDotenv();

const { Pool } = pg;

// -------------------------------------------------------------------
// Local Docker PostgreSQL connection (matches docker-compose.yml)
// -------------------------------------------------------------------
const LOCAL_PG_CONFIG = {
    host: 'localhost',
    port: 5432,
    database: 'rag_analytics',
    user: 'rag_user',
    password: 'rag_password123',
};

// CSV file path — default: project root sibling
// Supports appending new monthly CSVs (e.g., mjefeb.csv) without truncating existing data
const CSV_PATH = path.resolve(process.cwd(), '..', 'mjefeb.csv');

const BATCH_SIZE = 500;

// -------------------------------------------------------------------
// Parsers (same as loadMJEData.ts)
// -------------------------------------------------------------------

function parseDatetime(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const trimmed = value.trim();
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 3) {
        const datePart = `${parts[0]}-${parts[1]}-${parts[2]}`;
        const timePart = parts.slice(3).join(' ');
        const result = timePart ? `${datePart} ${timePart}` : datePart;
        const date = new Date(result);
        if (isNaN(date.getTime())) { logger.warn(`Invalid datetime: ${value}`); return null; }
        return result;
    }
    return null;
}

function parseDate(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const trimmed = value.trim();
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 3) return `${parts[0]}-${parts[1]}-${parts[2]}`;
    return null;
}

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

function cleanString(value: string | undefined): string | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    return fixMojibake(value.trim());
}

function parseInteger(value: string | undefined): number | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const num = parseInt(value.trim(), 10);
    return isNaN(num) ? null : num;
}

function parseDecimal(value: string | undefined): number | null {
    if (!value || value.trim() === '' || value.trim() === 'NULL') return null;
    const num = parseFloat(value.trim());
    return isNaN(num) ? null : num;
}

// -------------------------------------------------------------------
// Row → values mapper (same column order as loadMJEData.ts)
// -------------------------------------------------------------------

function mapRecordToValues(record: Record<string, string>): any[] {
    return [
        parseInteger(record['Accounting Year']),
        parseInteger(record['Accounting Period Year Month']),
        cleanString(record['General Ledger Posted Date']),
        parseDatetime(record['GL Posted Datetime UTC']),
        parseDate(record['GL Posted Date UTC']),
        cleanString(record['Ledger Identifier']),
        cleanString(record['Ledger Name']),
        cleanString(record['Seven Segment FML']),
        cleanString(record['Company Code']),
        cleanString(record['Department Code']),
        cleanString(record['Natural Account Code']),
        cleanString(record['Analysis Code']),
        cleanString(record['Industry Code']),
        cleanString(record['Geography Code']),
        cleanString(record['Intercompany Code']),
        cleanString(record['Business Segment Code']),
        cleanString(record['Future2 Code']),
        cleanString(record['Company Name']),
        cleanString(record['Department Name']),
        cleanString(record['Natural Account Name']),
        cleanString(record['Analysis Name']),
        cleanString(record['Industry Name']),
        cleanString(record['Geography Name']),
        cleanString(record['Intercompany Name']),
        cleanString(record['Business Segment Name']),
        cleanString(record['FUTURE2 Name']),
        cleanString(record['Titan Voucher Number']),
        cleanString(record['Journal Entry ID']),
        cleanString(record['General Ledger Account Type Code']),
        cleanString(record['Company Level 1 Code']),
        cleanString(record['Company Level 1 Name']),
        cleanString(record['Country Code Level 1']),
        cleanString(record['Country Name Level 1']),
        cleanString(record['Business Level 2 Code']),
        cleanString(record['Business Level 2 Name']),
        cleanString(record['Geography Level 4 Code']),
        cleanString(record['Geography Level 4 Name']),
        cleanString(record['Natural Account Level 3 Name']),
        cleanString(record['Natural Account Level 4 Name']),
        cleanString(record['Natural Account Level 5 Name']),
        cleanString(record['Department Level 3 Name']),
        cleanString(record['Department Level 4 Name']),
        cleanString(record['Department Level 5 Name']),
        cleanString(record['General Ledger Account Type Name']),
        cleanString(record['Journal Entry Line Description']),
        cleanString(record['Journal Entry Source Name']),
        cleanString(record['HFM Product Revenue Short Name']),
        cleanString(record['HFM Product Revenue Description']),
        cleanString(record['Journal Entry Parsed Description']),
        cleanString(record['Journal Entry Batch Name']),
        cleanString(record['Journal Entry Header Name']),
        cleanString(record['Revenue Contract Identifier']),
        parseInteger(record['Journal Entry Line Number']),
        cleanString(record['Journal Entry Created by First Name']),
        cleanString(record['Journal Entry Created by Last Name']),
        cleanString(record['Journal Entry Created by QuicklookID']),
        cleanString(record['Journal Entry Header Identifier']),
        cleanString(record['Supplier Name']),
        cleanString(record['Supplier ID']),
        cleanString(record['Supplier Invoice Number']),
        cleanString(record['T&E Quicklook ID']),
        cleanString(record['Supplier Invoice Description']),
        cleanString(record['Purchase Order Number']),
        cleanString(record['Supplier Payment Document Number']),
        cleanString(record['Invoice Line Distribution Description']),
        cleanString(record['Account Number']),
        cleanString(record['Account Name']),
        cleanString(record['Transaction Currency Code']),
        cleanString(record['Ledger Currency Code']),
        cleanString(record['Global Currency Code']),
        parseDecimal(record['Journal Entry Debit Amount (Functional)']),
        parseDecimal(record['Journal Entry Credit Amount (Functional)']),
        parseDecimal(record['Journal Entry Debit Amount (USD)']),
        parseDecimal(record['Journal Entry Credit Amount (USD)']),
        parseDecimal(record['Journal Entry Debit Amount (Entered)']),
        parseDecimal(record['Journal Entry Credit Amount (Entered)']),
        parseDecimal(record['Journal Entry Net Amount (Entered)']),
        parseDecimal(record['Journal Entry Net Amount (Functional)']),
        parseDecimal(record['Journal Entry Net Amount (USD)']),
        cleanString(record['Transaction Company Owner Name']),
        cleanString(record['Transaction Business Tag Name']),
        cleanString(record['Environment Tag Name']),
        // Journal Approval columns
        cleanString(record['Journal Approval Status Code']),
        cleanString(record['Journal Approval Status Name']),
        cleanString(record['Journal Approved By']),
        cleanString(record['Accrual Rev Status']),
    ];
}

// -------------------------------------------------------------------
// Main loading logic
// -------------------------------------------------------------------

async function loadDataFromCSV(csvPath: string): Promise<void> {
    logger.info(`📂 Loading from local CSV: ${csvPath}`);

    const pool = new Pool(LOCAL_PG_CONFIG);
    const client = await pool.connect();

    try {
        logger.info('🔗 Connected to local Docker PostgreSQL');

        // Count existing rows
        const existingCount = await client.query('SELECT COUNT(*) as cnt FROM manual_journal_entries');
        logger.info(`📊 Existing rows in table: ${existingCount.rows[0].cnt}`);
        logger.info('📥 Appending new data (no truncation)');

        const columns = `
            accounting_year, accounting_period_year_month, general_ledger_posted_date,
            gl_posted_datetime_utc, gl_posted_date_utc, ledger_identifier, ledger_name,
            seven_segment_fml, company_code, department_code, natural_account_code,
            analysis_code, industry_code, geography_code, intercompany_code,
            business_segment_code, future2_code, company_name, department_name,
            natural_account_name, analysis_name, industry_name, geography_name,
            intercompany_name, business_segment_name, future2_name, titan_voucher_number,
            journal_entry_id, general_ledger_account_type_code, company_level_1_code,
            company_level_1_name, country_code_level_1, country_name_level_1,
            business_level_2_code, business_level_2_name, geography_level_4_code,
            geography_level_4_name, natural_account_level_3_name, natural_account_level_4_name,
            natural_account_level_5_name, department_level_3_name, department_level_4_name,
            department_level_5_name, general_ledger_account_type_name,
            journal_entry_line_description, journal_entry_source_name,
            hfm_product_revenue_short_name, hfm_product_revenue_description,
            journal_entry_parsed_description, journal_entry_batch_name,
            journal_entry_header_name, revenue_contract_identifier,
            journal_entry_line_number, journal_entry_created_by_first_name,
            journal_entry_created_by_last_name, journal_entry_created_by_quicklook_id,
            journal_entry_header_identifier, supplier_name, supplier_id,
            supplier_invoice_number, te_quicklook_id, supplier_invoice_description,
            purchase_order_number, supplier_payment_document_number,
            invoice_line_distribution_description, account_number, account_name,
            transaction_currency_code, ledger_currency_code, global_currency_code,
            journal_entry_debit_amount_functional, journal_entry_credit_amount_functional,
            journal_entry_debit_amount_usd, journal_entry_credit_amount_usd,
            journal_entry_debit_amount_entered, journal_entry_credit_amount_entered,
            journal_entry_net_amount_entered, journal_entry_net_amount_functional,
            journal_entry_net_amount_usd, transaction_company_owner_name,
            transaction_business_tag_name, environment_tag_name,
            journal_approval_status_code, journal_approval_status_name,
            journal_approved_by, accrual_rev_status
        `.replace(/\s+/g, ' ').trim();

        const PARAM_COUNT = 86;
        const placeholders = Array.from({ length: PARAM_COUNT }, (_, i) => `$${i + 1}`).join(', ');
        const insertQuery = `INSERT INTO manual_journal_entries (${columns}) VALUES (${placeholders})`;

        await client.query('BEGIN');

        let successCount = 0;
        let errorCount = 0;
        const startTime = Date.now();

        const parser = fs.createReadStream(csvPath)
            .pipe(parse({
                columns: true,
                skip_empty_lines: true,
                trim: true,
                relax_column_count: true,
            }));

        for await (const record of parser) {
            try {
                const values = mapRecordToValues(record as Record<string, string>);
                await client.query(insertQuery, values);
                successCount++;

                if (successCount % 10000 === 0) {
                    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
                    const rate = Math.round(successCount / parseFloat(elapsed));
                    logger.info(`   📈 Progress: ${successCount.toLocaleString()} rows (${elapsed}s, ~${rate} rows/s)`);
                }
            } catch (error: any) {
                if (errorCount < 5) {
                    logger.error(`Error inserting record (line ~${successCount + errorCount + 1}): ${error.message}`);
                }
                errorCount++;
            }
        }

        await client.query('COMMIT');

        const totalTime = ((Date.now() - startTime) / 1000).toFixed(1);
        logger.info(`\n✅ Data loading complete!`);
        logger.info(`   Successful: ${successCount.toLocaleString()}`);
        logger.info(`   Errors: ${errorCount}`);
        logger.info(`   Total time: ${totalTime}s`);

        // Show sample + stats
        const sample = await client.query(
            'SELECT company_name, general_ledger_account_type_name, journal_entry_header_identifier, journal_entry_net_amount_usd, transaction_currency_code FROM manual_journal_entries LIMIT 5'
        );
        console.log('\n📋 Sample data:');
        console.table(sample.rows);

        const stats = await client.query(`
            SELECT 
                COUNT(*) as total_rows,
                COUNT(DISTINCT journal_entry_header_identifier) as unique_journal_entries,
                COUNT(DISTINCT company_code) as unique_companies,
                COUNT(DISTINCT general_ledger_account_type_name) as unique_gl_types,
                COUNT(DISTINCT transaction_currency_code) as unique_currencies,
                COUNT(DISTINCT geography_level_4_name) as unique_regions,
                COUNT(DISTINCT department_level_5_name) as unique_departments
            FROM manual_journal_entries
        `);
        console.log('\n📊 Statistics:');
        console.table(stats.rows);

    } catch (error: any) {
        await client.query('ROLLBACK');
        logger.error('❌ Error loading data:', error.message);
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

async function main(): Promise<void> {
    // Allow override via CLI arg
    const csvPath = process.argv[2] || CSV_PATH;

    if (!fs.existsSync(csvPath)) {
        logger.error(`❌ CSV file not found: ${csvPath}`);
        logger.info('   Usage: npm run mje:load-local [path/to/csv]');
        logger.info(`   Default path: ${CSV_PATH}`);
        process.exit(1);
    }

    const sizeMB = (fs.statSync(csvPath).size / (1024 * 1024)).toFixed(2);
    logger.info('🏦 MJE Local Data Loader');
    logger.info(`   CSV: ${csvPath} (${sizeMB} MB)`);
    logger.info(`   Target: ${LOCAL_PG_CONFIG.host}:${LOCAL_PG_CONFIG.port}/${LOCAL_PG_CONFIG.database}`);

    await loadDataFromCSV(csvPath);

    // Populate ledger_based_region from ledger_region_map
    logger.info('\n🗺️  Populating ledger_based_region...');
    const regionPool = new pg.Pool(LOCAL_PG_CONFIG);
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

    logger.info('\n📊 Refreshing materialized views...');
    await mjeMatService.refreshAll();

    logger.info('\n🎉 Local MJE data load complete!');
}

main()
    .then(() => { process.exit(0); })
    .catch((error) => {
        logger.error('Fatal error:', error);
        process.exit(1);
    });

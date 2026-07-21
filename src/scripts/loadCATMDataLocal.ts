/**
 * Local Data Loader Script for CATM Manual Journal Entries (MJE)
 * Reads all CSVs from data/catm directory and loads into Docker PostgreSQL (localhost).
 * 
 * Usage: 
 *   npm run mje:load-catm-local
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse';
import pg from 'pg';

configDotenv();

const { Pool } = pg;

const LOCAL_PG_CONFIG = {
    host: 'localhost',
    port: 5432,
    database: 'rag_analytics',
    user: 'rag_user',
    password: 'rag_password123',
};

const CATM_DIR = path.resolve(process.cwd(), '..', 'data', 'catm');
const BATCH_SIZE = 500;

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
    return Array.from({ length: 7 }, (_, idx) => cleanString(parts[idx]));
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
        cleanString(record['LEDGER_ID']),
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
        parseDecimal(record['FOREIGN_EXCHANGE_RATE'])
    ];
}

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

const INSERT_QUERY = `
    INSERT INTO catm_manual_journal_entries (${CATM_COLUMNS.join(', ')})
    VALUES (${Array.from({ length: CATM_COLUMNS.length }, (_, i) => `$${i + 1}`).join(', ')})
`;

async function loadDataFromCSV(pool: pg.Pool, filePath: string) {
    console.log(`Starting data load from ${filePath}...`);

    return new Promise<void>((resolve, reject) => {
        let batch: any[] = [];
        let totalRows = 0;
        let insertedRows = 0;

        const parser = fs.createReadStream(filePath)
            .pipe(parse({
                columns: normalizeHeaders,
                skip_empty_lines: true,
                bom: true,
            }));

        parser.on('data', async (record) => {
            totalRows++;
            batch.push(mapRecordToValues(record));

            if (batch.length >= BATCH_SIZE) {
                parser.pause();
                try {
                    await insertBatch(pool, batch);
                    insertedRows += batch.length;
                    console.log(`${filePath}: Inserted ${insertedRows} rows...`);
                    batch = [];
                    parser.resume();
                } catch (error) {
                    console.error(`${filePath}: Error inserting batch:`, error);
                    reject(error);
                }
            }
        });

        parser.on('end', async () => {
            if (batch.length > 0) {
                try {
                    await insertBatch(pool, batch);
                    insertedRows += batch.length;
                } catch (error) {
                    reject(error);
                }
            }
            console.log(`${filePath}: Data load complete.`);
            console.log(`${filePath}: Total Rows Processed: ${totalRows}`);
            console.log(`${filePath}: Total Rows Inserted: ${insertedRows}`);
            resolve();
        });

        parser.on('error', (error) => {
            console.error(`${filePath}: Error parsing CSV:`, error);
            reject(error);
        });
    });
}

async function insertBatch(pool: pg.Pool, batch: any[]) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        for (const values of batch) {
            await client.query(INSERT_QUERY, values);
        }
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

async function main() {
    console.log('Connecting to local PostgreSQL database...');
    const pool = new Pool(LOCAL_PG_CONFIG);

    try {
        await pool.query('SELECT 1');
        console.log('Successfully connected to local database.');

        if (!fs.existsSync(CATM_DIR)) {
            console.log(`CATM directory not found at ${CATM_DIR}`);
            return;
        }

        const files = fs.readdirSync(CATM_DIR).filter(f => f.endsWith('.csv'));
        if (files.length === 0) {
            console.log(`No CSV files found in ${CATM_DIR}`);
            return;
        }

        for (const file of files) {
            const filePath = path.join(CATM_DIR, file);
            await loadDataFromCSV(pool, filePath);
        }
        
    } catch (error) {
        console.error('Database connection or data load failed:', error);
    } finally {
        await pool.end();
        console.log('Disconnected from local database.');
    }
}


main().catch(console.error);

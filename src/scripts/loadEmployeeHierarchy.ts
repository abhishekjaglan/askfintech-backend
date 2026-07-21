/**
 * Data Loader Script for Employee Hierarchy from Azure Storage or Local File
 * Downloads CSV from Azure Blob Storage OR uses local CSV file and loads into PostgreSQL employee_hierarchy table.
 *
 * Source: Workday AIM export (Manager hierarchy data)
 * Target: employee_hierarchy lookup table
 *
 * This is a small table (~120 rows) so we use simple single-row inserts.
 *
 * Usage:
 *   npm run load-employee-hierarchy           # Download from Azure Blob
 *   npm run load-employee-hierarchy:local     # Use local CSV file
 *   npm run load-employee-hierarchy -- --local /path/to/file.csv
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse';
import pg from 'pg';
import { BlobServiceClient } from '@azure/storage-blob';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';

configDotenv();
const { Pool } = pg;

// ─── Azure Blob Configuration ──────────────────────────────────────────────────
const CONTAINER_NAME = 'mje';
const BLOB_DIR = 'workdayAim';
const BLOB_NAME = `${BLOB_DIR}/Manager hir data Updated Version.csv`;
const LOCAL_FILE_NAME = 'employee_hierarchy.csv';

// ─── Local CSV Default Path (for Docker/local testing) ────────────────────────
const DEFAULT_LOCAL_CSV = path.join(process.cwd(), 'data', 'Manager hir data Updated Version.csv');

// ─── Static Column Mapping ─────────────────────────────────────────────────────

interface ColumnDef {
    /** Exact CSV header name */
    csv: string;
    /** Snake_case PostgreSQL column name */
    pg: string;
}

/**
 * CSV to PostgreSQL column mapping
 */
const COLUMN_MAP: ColumnDef[] = [
    { csv: 'QUICKLOOK_ID',              pg: 'quicklook_id' },
    { csv: 'NAME',                       pg: 'employee_name' },
    { csv: 'USR_STATUS',                 pg: 'employee_status' },
    { csv: 'USR_EMP_TYPE',               pg: 'employee_type' },
    { csv: 'USR_COUNTRY',                pg: 'country' },
    { csv: 'USR_UDF_REG_HIR_LVL4_DSCR', pg: 'hr_department' },
    { csv: 'MANAGER_LEVEL_03',           pg: 'manager_level_03' },
];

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

    // Use OS temp directory for local environments, /data1/tmp for production VM
    let tmpDir = '/data1/tmp';
    if (!fs.existsSync('/data1')) {
        tmpDir = path.join(process.cwd(), 'tmp');
    }
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const localFilePath = path.join(tmpDir, LOCAL_FILE_NAME);

    if (fs.existsSync(localFilePath)) {
        logger.info(`🧹 Removing existing file: ${localFilePath}`);
        fs.unlinkSync(localFilePath);
    }

    logger.info(`📥 Downloading ${BLOB_NAME} from container "${CONTAINER_NAME}"...`);
    await blobClient.downloadToFile(localFilePath);

    const props = await blobClient.getProperties();
    const sizeKB = ((props.contentLength || 0) / 1024).toFixed(2);
    logger.info(`✅ Downloaded ${sizeKB} KB to ${localFilePath}`);

    return localFilePath;
}

// ─── Main Loader ───────────────────────────────────────────────────────────────

async function loadDataFromCSV(csvPath: string): Promise<void> {
    logger.info('📂 Preparing to load employee hierarchy data...');

    // Build the INSERT query from COLUMN_MAP
    const colCount = COLUMN_MAP.length;
    const colList = COLUMN_MAP.map(c => `"${c.pg}"`).join(', ');
    const placeholders = Array.from({ length: colCount }, (_, i) => `$${i + 1}`).join(', ');
    const insertQuery = `INSERT INTO employee_hierarchy (${colList}) VALUES (${placeholders})`;

    logger.info(`📋 Schema: ${colCount} columns mapped from COLUMN_MAP`);

    // Connect to PostgreSQL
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

        // Clear existing data
        logger.info('🧹 Clearing existing data...');
        await client.query('TRUNCATE TABLE employee_hierarchy');
        logger.info('✅ Table truncated');

        // Stream CSV and load
        let successCount = 0;
        let errorCount = 0;
        const errorSamples: string[] = [];
        const startTime = Date.now();

        // Build a header name to index lookup
        let headerMap: Map<string, number> | null = null;

        const parser = fs.createReadStream(csvPath, { encoding: 'utf-8' })
            .pipe(parse({
                columns: true,
                skip_empty_lines: true,
                trim: true,
                bom: true,
                relax_column_count: true,
                skip_records_with_error: true,
            }));

        await client.query('BEGIN');

        for await (const record of parser) {
            const rec = record as Record<string, string>;

            // First record: validate headers
            if (!headerMap) {
                headerMap = new Map<string, number>();
                const csvHeaders = Object.keys(rec);
                csvHeaders.forEach((h, i) => headerMap!.set(h, i));

                // Check that all required columns exist
                const missing = COLUMN_MAP.filter(c => !headerMap!.has(c.csv)).map(c => c.csv);
                if (missing.length > 0) {
                    throw new Error(`Missing required CSV columns: ${missing.join(', ')}`);
                }
                logger.info(`📊 CSV headers validated: ${csvHeaders.length} columns`);
            }

            // Map record to values array
            try {
                const values: (string | null)[] = [];
                for (const col of COLUMN_MAP) {
                    const rawValue = rec[col.csv];
                    values.push(rawValue?.trim() || null);
                }

                // Skip rows with null quicklook_id
                if (!values[0]) {
                    errorCount++;
                    if (errorSamples.length < 10) {
                        errorSamples.push(`Skipped row with null QUICKLOOK_ID: ${JSON.stringify(rec).substring(0, 100)}`);
                    }
                    continue;
                }

                await client.query(insertQuery, values);
                successCount++;

            } catch (err: any) {
                errorCount++;
                if (errorSamples.length < 10) {
                    errorSamples.push(`${String(err?.message || err)} | Row: ${JSON.stringify(rec).substring(0, 100)}`);
                }
            }
        }

        await client.query('COMMIT');

        // Summary
        const totalTime = ((Date.now() - startTime) / 1000).toFixed(2);
        logger.info(`\n✅ Employee hierarchy loading complete!`);
        logger.info(`   Successful: ${successCount}`);
        logger.info(`   Errors: ${errorCount}`);
        logger.info(`   Total time: ${totalTime}s`);

        if (errorSamples.length > 0) {
            logger.warn(`⚠️  Sample errors:`);
            for (const s of errorSamples) logger.warn(`   ${s}`);
        }

        // Quick stats
        try {
            const countResult = await client.query('SELECT COUNT(*) as total FROM employee_hierarchy');
            logger.info(`   Total rows in table: ${countResult.rows[0].total}`);

            const sampleResult = await client.query(`
                SELECT quicklook_id, employee_name, hr_department, manager_level_03
                FROM employee_hierarchy LIMIT 5
            `);
            console.log('\n📋 Sample data:');
            console.table(sampleResult.rows);

            const managerStats = await client.query(`
                SELECT manager_level_03, COUNT(*) as employee_count
                FROM employee_hierarchy
                WHERE manager_level_03 IS NOT NULL
                GROUP BY manager_level_03
                ORDER BY employee_count DESC
            `);
            console.log('\n📊 Employees per Manager:');
            console.table(managerStats.rows);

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

function parseArgs(): { localMode: boolean; localPath: string | undefined } {
    const args = process.argv.slice(2);
    
    // Check for --local flag or --local=/path/to/file.csv
    const localFlagIndex = args.findIndex(a => a === '--local' || a.startsWith('--local='));
    
    if (localFlagIndex !== -1) {
        const localArg = args[localFlagIndex]!;
        if (localArg.startsWith('--local=')) {
            const pathPart = localArg.split('=')[1];
            return { localMode: true, localPath: pathPart || undefined };
        }
        // Check if next arg is a path
        const nextArg = args[localFlagIndex + 1];
        if (nextArg && !nextArg.startsWith('--')) {
            return { localMode: true, localPath: nextArg };
        }
        return { localMode: true, localPath: undefined };
    }
    
    // Also check LOCAL_CSV_MODE env var (for npm scripts)
    if (process.env.LOCAL_CSV_MODE === 'true') {
        const envPath = process.env.LOCAL_CSV_PATH;
        return { localMode: true, localPath: envPath || undefined };
    }
    
    return { localMode: false, localPath: undefined };
}

async function main(): Promise<void> {
    let localFilePath: string | null = null;
    let shouldCleanup = false;
    const { localMode, localPath } = parseArgs();

    try {
        logger.info('👥 Employee Hierarchy Data Loader');
        logger.info(`📋 Configuration:`);
        logger.info(`   Mode: ${localMode ? 'LOCAL CSV' : 'Azure Blob'}`);
        
        if (localMode) {
            // Use local CSV file
            const csvPath = localPath || DEFAULT_LOCAL_CSV;
            logger.info(`   Local CSV: ${csvPath}`);
            
            if (!fs.existsSync(csvPath)) {
                throw new Error(`Local CSV file not found: ${csvPath}\n` +
                    `   Expected location: ${DEFAULT_LOCAL_CSV}\n` +
                    `   Or specify path: npm run load-employee-hierarchy -- --local /path/to/file.csv`);
            }
            
            localFilePath = csvPath;
            shouldCleanup = false; // Don't delete user's source file
        } else {
            // Download from Azure
            logger.info(`   Container: ${CONTAINER_NAME}`);
            logger.info(`   Blob: ${BLOB_NAME}`);
            localFilePath = await downloadFromAzure();
            shouldCleanup = true; // Delete temp file after load
        }
        
        logger.info(`   Columns: ${COLUMN_MAP.length}`);

        // Load into PostgreSQL
        await loadDataFromCSV(localFilePath);

        logger.info('\n🎉 Employee hierarchy data load complete!');

    } catch (error: any) {
        logger.error(`❌ Fatal error: ${String(error?.message || error)}`);
        throw error;
    } finally {
        if (shouldCleanup && localFilePath && fs.existsSync(localFilePath)) {
            fs.unlinkSync(localFilePath);
            logger.info(`🧹 Cleaned up temporary file: ${localFilePath}`);
        }
    }
}

main()
    .then(() => {
        logger.info('✨ Employee hierarchy load script completed successfully');
        process.exit(0);
    })
    .catch((error) => {
        logger.error(`Employee hierarchy load script failed: ${String(error?.message || error)}`);
        process.exit(1);
    });

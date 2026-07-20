/**
 * Load Ledger Region Map
 * Reads ATM Ledger Sets CSV and loads into the ledger_region_map table.
 *
 * Usage (local Docker):   npm run ledger:load-local
 * Usage (prod / remote):  npm run ledger:load-data
 *
 * Local mode reads from data/ATM Ledger Sets Prod 0415.csv.
 * Remote mode downloads from Azure Blob Storage container "mje", prefix "ledgerSet/".
 *
 * CSV columns expected:
 *   Ledger Set Name, Ledger or Ledger Set, Type, Ledger Type, Description
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { parse } from 'csv-parse';
import pg from 'pg';
import { BlobServiceClient } from '@azure/storage-blob';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';

configDotenv();

const { Pool } = pg;

// -------------------------------------------------------------------
// Region normalisation (Ledger Set Name → short display label)
// -------------------------------------------------------------------
const REGION_MAP: Record<string, string> = {
    'ATM APAC ledger Set':   'APAC',
    'ATM CALA ledger Set':   'CLA',
    'ATM MEA ledger Set':    'MEA',
    'ATM Europe Ledger Set': 'Europe',
    'ATM NAMER ledger Set':  'NAMER',
};

function resolveRegion(ledgerSetName: string): string {
    return REGION_MAP[ledgerSetName] ?? ledgerSetName;
}

// -------------------------------------------------------------------
// Connection config
// -------------------------------------------------------------------
const isLocal = process.argv.includes('--local') || process.env.LOCAL_CSV_MODE === 'true';

function getPool(): pg.Pool {
    if (isLocal) {
        return new Pool({
            host: 'localhost',
            port: 5432,
            database: 'rag_analytics',
            user: 'rag_user',
            password: 'rag_password123',
        });
    }
    // Remote / prod — use config utility env vars
    return new Pool({
        host: config.postgres_host,
        port: config.postgres_port,
        database: config.postgres_db,
        user: config.postgres_write_user,
        password: config.postgres_write_password,
        ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
    });
}

// -------------------------------------------------------------------
// CSV path — local vs Azure Blob
// -------------------------------------------------------------------
const LOCAL_CSV_PATH = process.env.LEDGER_CSV_PATH
    || path.resolve(process.cwd(), '..', 'data', 'ATM Ledger Sets Prod 0415.csv');

// Azure Blob settings
const AZURE_CONTAINER = 'mje';
const AZURE_BLOB_PREFIX = 'ledgerSet/';
const AZURE_BLOB_FILENAME = 'ATM Ledger Sets Prod 0415.csv';

/**
 * Resolve CSV path — downloads from Azure Blob in remote mode;
 * returns local path in local mode.
 */
async function resolveCSVPath(): Promise<{ csvPath: string; cleanup: boolean }> {
    if (isLocal) {
        return { csvPath: LOCAL_CSV_PATH, cleanup: false };
    }

    // Remote mode: download from Azure Blob Storage
    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) {
        throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
    }

    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER);
    const blobName = `${AZURE_BLOB_PREFIX}${AZURE_BLOB_FILENAME}`;
    const blobClient = containerClient.getBlobClient(blobName);

    const exists = await blobClient.exists();
    if (!exists) {
        throw new Error(`Blob not found: ${AZURE_CONTAINER}/${blobName}`);
    }

    const tmpDir = path.join(os.tmpdir(), 'ledger-data');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    const localPath = path.join(tmpDir, AZURE_BLOB_FILENAME);
    if (fs.existsSync(localPath)) fs.unlinkSync(localPath);

    logger.info(`📥 Downloading ${AZURE_CONTAINER}/${blobName}...`);
    await blobClient.downloadToFile(localPath);
    const sizeMB = (fs.statSync(localPath).size / (1024 * 1024)).toFixed(2);
    logger.info(`   Downloaded ${sizeMB} MB`);

    return { csvPath: localPath, cleanup: true };
}

// -------------------------------------------------------------------
// Main loader
// -------------------------------------------------------------------
async function loadLedgerRegionMap(): Promise<void> {
    const pool = getPool();
    const { csvPath, cleanup } = await resolveCSVPath();
    logger.info(`[Ledger] Loading ledger region map from: ${csvPath}`);
    logger.info(`[Ledger] Mode: ${isLocal ? 'LOCAL' : 'REMOTE (Azure Blob)'}`);

    if (!fs.existsSync(csvPath)) {
        throw new Error(`CSV file not found: ${csvPath}`);
    }

    const client = await pool.connect();

    try {
        // Create table if not present (idempotent)
        await client.query(`
            CREATE TABLE IF NOT EXISTS ledger_region_map (
                id              SERIAL PRIMARY KEY,
                ledger_set_name TEXT NOT NULL,
                ledger_code     TEXT NOT NULL UNIQUE,
                ledger_type     TEXT NOT NULL,
                description     TEXT,
                region          TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_ledger_region_map_code   ON ledger_region_map (ledger_code);
            CREATE INDEX IF NOT EXISTS idx_ledger_region_map_region ON ledger_region_map (region);
        `);

        // Delete + reload (small reference table — safe to replace every time)
        // TRUNCATE requires table ownership; DELETE + setval only requires DELETE/UPDATE privilege
        await client.query('DELETE FROM ledger_region_map');
        await client.query(`SELECT setval('ledger_region_map_id_seq', 1, false)`);

        const records: Array<{
            ledgerSetName: string;
            ledgerCode: string;
            ledgerType: string;
            description: string;
            region: string;
        }> = [];

        await new Promise<void>((resolve, reject) => {
            fs.createReadStream(csvPath)
                .pipe(parse({ columns: true, skip_empty_lines: true, trim: true, bom: true, relax_column_count: true }))
                .on('data', (row: Record<string, string>) => {
                    // Normalise keys — CSV may have \r in column names (Windows line endings)
                    const clean: Record<string, string> = {};
                    for (const [k, v] of Object.entries(row)) {
                        clean[k.replace(/\r/g, '').trim()] = (v ?? '').replace(/\r/g, '').trim();
                    }

                    const ledgerSetName = clean['Ledger Set Name'];
                    const ledgerCode = clean['Ledger or Ledger Set'];
                    const type = clean['Ledger Type'];     // "Primary"
                    const description = clean['Description'];

                    if (!ledgerSetName || !ledgerCode) return; // skip invalid rows

                    records.push({
                        ledgerSetName,
                        ledgerCode,
                        ledgerType: type || 'Primary',
                        description: description || '',
                        region: resolveRegion(ledgerSetName),
                    });
                })
                .on('end', () => resolve())
                .on('error', (err: Error) => reject(err));
        });

        logger.info(`[Ledger] Parsed ${records.length} rows from CSV`);

        // Insert all rows in a single transaction
        await client.query('BEGIN');
        for (const r of records) {
            await client.query(
                `INSERT INTO ledger_region_map (ledger_set_name, ledger_code, ledger_type, description, region)
                 VALUES ($1, $2, $3, $4, $5)
                 ON CONFLICT (ledger_code) DO UPDATE SET
                   ledger_set_name = EXCLUDED.ledger_set_name,
                   ledger_type     = EXCLUDED.ledger_type,
                   description     = EXCLUDED.description,
                   region          = EXCLUDED.region`,
                [r.ledgerSetName, r.ledgerCode, r.ledgerType, r.description, r.region],
            );
        }
        await client.query('COMMIT');

        logger.info(`[Ledger] Successfully loaded ${records.length} ledger→region mappings`);

        // Quick verification
        const check = await client.query('SELECT region, COUNT(*)::int AS cnt FROM ledger_region_map GROUP BY region ORDER BY region');
        logger.info('[Ledger] Region distribution:');
        for (const row of check.rows) {
            logger.info(`  ${row.region}: ${row.cnt} ledgers`);
        }
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
        await pool.end();
        // Cleanup downloaded temp file
        if (cleanup && fs.existsSync(csvPath)) {
            try { fs.unlinkSync(csvPath); } catch { /* ignore */ }
        }
    }
}

loadLedgerRegionMap()
    .then(() => {
        logger.info('[Ledger] Done.');
        process.exit(0);
    })
    .catch((err) => {
        logger.error('[Ledger] Failed:', err);
        process.exit(1);
    });

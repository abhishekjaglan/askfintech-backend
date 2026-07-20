/**
 * Load ATR FX rates used by key-callouts threshold conversion.
 *
 * Local mode:
 *   npm run fx:load-local
 *   node --loader ts-node/esm src/scripts/loadFXRates.ts --local --path ../data/arcs/FxRates
 *
 * Azure mode (default):
 *   npm run fx:load-data
 *
 * Azure source:
 *   container: arcs
 *   prefix: FxRates/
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

const AZURE_CONTAINER = 'arcs';
const AZURE_PREFIX = 'FxRates/';
const TMP_DIR = path.join(os.tmpdir(), 'atr-fx-rates');

const isLocal = process.argv.includes('--local') || process.env.LOCAL_CSV_MODE === 'true';

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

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

  return new Pool({
    host: config.postgres_host,
    port: config.postgres_port,
    database: config.postgres_db,
    user: config.postgres_write_user,
    password: config.postgres_write_password,
    ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
  });
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
}

function parseYearMonth(value: string | undefined): number | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;

  // Format: YYYYMM (e.g., 202604)
  if (/^\d{6}$/.test(raw)) return Number(raw);

  // Format: YYYY-MM or YYYY/MM or YYYY_MM (e.g., 2026-04)
  const yyyymmMatch = raw.match(/^(\d{4})[-_/]?(\d{2})$/);
  if (yyyymmMatch?.[1] && yyyymmMatch?.[2]) {
    return Number(`${yyyymmMatch[1]}${yyyymmMatch[2]}`);
  }

  // Format: Mon-YY (e.g., Apr-26) - New format from user's CSV
  const MONTHS: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
  };
  const monYYMatch = raw.match(/^([a-zA-Z]{3})[-_/]?(\d{2})$/i);
  if (monYYMatch?.[1] && monYYMatch?.[2]) {
    const monthNum = MONTHS[monYYMatch[1].toLowerCase()];
    if (monthNum) {
      // Assume 20XX for 2-digit year
      const year = 2000 + Number(monYYMatch[2]);
      return year * 100 + monthNum;
    }
  }

  // Fallback: try to parse as a date
  const date = new Date(raw);
  if (!isNaN(date.getTime())) {
    return date.getUTCFullYear() * 100 + (date.getUTCMonth() + 1);
  }

  return null;
}

function parseRate(value: string | undefined): number | null {
  if (!value) return null;
  const n = Number(value.toString().replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

function parseDate(value: string | undefined): string | null {
  if (!value) return null;
  const raw = value.trim();
  if (!raw) return null;
  const date = new Date(raw);
  if (isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

interface FXRow {
  period_year_month: number;
  from_currency: string;
  to_currency: string;
  rate: number;
  rate_date: string | null;
  rate_type: string | null;
  last_updated_by: string | null;
  last_updated_date: string | null;
}

function getStringField(row: Record<string, string>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = row[key];
    if (val && val.trim()) return val.trim();
  }
  return undefined;
}

function mapFXRow(row: Record<string, string>): FXRow | null {
  const periodRaw = getStringField(row, ['period_year_month', 'period', 'month', 'effective_month', 'yyyymm']);
  const fromRaw = getStringField(row, ['from_currency', 'currency', 'functional_currency', 'from_curr', 'from']);
  const toRaw = getStringField(row, ['to_currency', 'reporting_currency', 'to_curr', 'to']);
  const rateRaw = getStringField(row, ['rate', 'fx_rate', 'conversion_rate', 'exchange_rate']);
  const rateDateRaw = getStringField(row, ['rate_date', 'effective_date', 'date']);
  const rateTypeRaw = getStringField(row, ['rate_type', 'type']);
  const lastUpdatedByRaw = getStringField(row, ['last_updated_by', 'updated_by', 'modified_by']);
  const lastUpdatedDateRaw = getStringField(row, ['last_updated_date', 'updated_date', 'modified_date', 'last_updated']);

  // Try period columns first, fall back to deriving from rate_date
  let period = parseYearMonth(periodRaw);
  if (!period && rateDateRaw) {
    period = parseYearMonth(rateDateRaw);
  }
  const rate = parseRate(rateRaw);

  if (!period || !fromRaw || !rate || rate <= 0) {
    return null;
  }

  return {
    period_year_month: period,
    from_currency: fromRaw.toUpperCase(),
    to_currency: (toRaw || 'USD').toUpperCase(),
    rate,
    rate_date: parseDate(rateDateRaw),
    rate_type: rateTypeRaw || null,
    last_updated_by: lastUpdatedByRaw || null,
    last_updated_date: parseDate(lastUpdatedDateRaw),
  };
}

async function ensureSchema(client: pg.PoolClient): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS atr_fx_rates (
      id SERIAL PRIMARY KEY,
      period_year_month INTEGER NOT NULL,
      from_currency TEXT NOT NULL,
      to_currency TEXT NOT NULL DEFAULT 'USD',
      rate NUMERIC(20,10) NOT NULL,
      rate_date DATE,
      source_file TEXT,
      loaded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_atr_fx_rates_period_pair
      ON atr_fx_rates(period_year_month, UPPER(from_currency), UPPER(to_currency));
  `);
}

/**
 * Find the actual data header row in NCR Exchange Rate Report CSVs.
 * The NCR format has ~10 metadata rows before the header row.
 * Returns the 0-based line index of the header row, or -1 if not found.
 */
function findHeaderRow(lines: string[]): number {
  const headerPatterns = ['from_currency', 'from currency', 'rate', 'to_currency', 'to currency'];
  for (let i = 0; i < Math.min(lines.length, 20); i++) {
    const line = lines[i];
    if (!line) continue;
    const lower = line.toLowerCase();
    // Check if this line looks like a header (contains multiple expected column names)
    const matchCount = headerPatterns.filter(p => lower.includes(p)).length;
    if (matchCount >= 2) {
      return i;
    }
  }
  return -1;
}

async function parseCSVFile(filePath: string): Promise<FXRow[]> {
  const rows: FXRow[] = [];

  // Read entire file to find header row (NCR reports have metadata rows before data)
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split(/\r?\n/);

  const headerIdx = findHeaderRow(lines);
  if (headerIdx < 0) {
    logger.warn(`[FX] Could not find header row in ${path.basename(filePath)}, using first row`);
  }

  // Rejoin lines starting from the header row
  const dataContent = headerIdx > 0 ? lines.slice(headerIdx).join('\n') : content;

  await new Promise<void>((resolve, reject) => {
    const parser = parse({
      columns: (headers: string[]) => headers.map(normalizeHeader),
      skip_empty_lines: true,
      trim: true,
      bom: true,
      relax_column_count: true,
    });

    parser.on('data', (raw: Record<string, string>) => {
      const row = mapFXRow(raw);
      if (row) rows.push(row);
    });
    parser.on('end', () => resolve());
    parser.on('error', (err: Error) => reject(err));

    parser.write(dataContent);
    parser.end();
  });

  return rows;
}

async function loadRows(client: pg.PoolClient, rows: FXRow[], sourceFile: string): Promise<number> {
  let upserted = 0;

  for (const row of rows) {
    await client.query(
      `
        INSERT INTO atr_fx_rates (
          period_year_month,
          from_currency,
          to_currency,
          rate,
          rate_date,
          rate_type,
          last_updated_by,
          last_updated_date,
          source_file,
          loaded_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
        ON CONFLICT (period_year_month, UPPER(from_currency), UPPER(to_currency))
        DO UPDATE SET
          rate = EXCLUDED.rate,
          rate_date = EXCLUDED.rate_date,
          rate_type = COALESCE(EXCLUDED.rate_type, atr_fx_rates.rate_type),
          last_updated_by = COALESCE(EXCLUDED.last_updated_by, atr_fx_rates.last_updated_by),
          last_updated_date = COALESCE(EXCLUDED.last_updated_date, atr_fx_rates.last_updated_date),
          source_file = EXCLUDED.source_file,
          loaded_at = NOW()
      `,
      [
        row.period_year_month,
        row.from_currency,
        row.to_currency,
        row.rate,
        row.rate_date,
        row.rate_type,
        row.last_updated_by,
        row.last_updated_date,
        sourceFile,
      ],
    );
    upserted += 1;
  }

  return upserted;
}

async function getLocalFiles(): Promise<string[]> {
  const customPath = argValue('--path') || process.env.FX_RATES_PATH;
  const baseDir = customPath
    ? path.resolve(process.cwd(), customPath)
    : path.resolve(process.cwd(), '..', 'data', 'arcs', 'FxRates');

  if (!fs.existsSync(baseDir)) {
    throw new Error(`FxRates directory not found: ${baseDir}`);
  }

  const files = fs
    .readdirSync(baseDir)
    .filter((name) => name.toLowerCase().endsWith('.csv'))
    .map((name) => path.join(baseDir, name));

  if (files.length === 0) {
    throw new Error(`No CSV files found in ${baseDir}`);
  }

  return files;
}

async function getAzureFiles(): Promise<string[]> {
  const connectionString = config.azure_blob_storage_connection_string_source;
  if (!connectionString) {
    throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
  }

  const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
  const containerClient = blobServiceClient.getContainerClient(AZURE_CONTAINER);

  if (!fs.existsSync(TMP_DIR)) {
    fs.mkdirSync(TMP_DIR, { recursive: true });
  }

  const downloaded: string[] = [];

  for await (const item of containerClient.listBlobsByHierarchy('/', { prefix: AZURE_PREFIX })) {
    if (item.kind !== 'blob') continue;
    if (!item.name.toLowerCase().endsWith('.csv')) continue;

    const localPath = path.join(TMP_DIR, path.basename(item.name));
    const blobClient = containerClient.getBlobClient(item.name);

    logger.info(`Downloading ${AZURE_CONTAINER}/${item.name}`);
    await blobClient.downloadToFile(localPath);
    downloaded.push(localPath);
  }

  if (downloaded.length === 0) {
    throw new Error(`No FX CSV files found in ${AZURE_CONTAINER}/${AZURE_PREFIX}`);
  }

  return downloaded;
}

async function main(): Promise<void> {
  logger.info(`[FX] Mode: ${isLocal ? 'LOCAL' : 'AZURE'}`);

  const pool = getPool();
  const client = await pool.connect();
  let files: string[] = [];

  try {
    await ensureSchema(client);
    files = isLocal ? await getLocalFiles() : await getAzureFiles();

    logger.info(`[FX] Found ${files.length} file(s)`);

    let totalRows = 0;
    await client.query('BEGIN');

    for (const filePath of files) {
      const rows = await parseCSVFile(filePath);
      const upserted = await loadRows(client, rows, path.basename(filePath));
      totalRows += upserted;
      logger.info(`[FX] ${path.basename(filePath)}: upserted ${upserted} rows`);
    }

    await client.query('COMMIT');
    logger.info(`[FX] Completed successfully. Total rows upserted: ${totalRows}`);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('[FX] Load failed', error);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();

    if (!isLocal) {
      for (const filePath of files) {
        if (filePath.startsWith(TMP_DIR) && fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
          } catch {
            // ignore cleanup errors
          }
        }
      }
    }
  }
}

main().catch((err) => {
  logger.error('[FX] Unexpected failure', err);
  process.exit(1);
});

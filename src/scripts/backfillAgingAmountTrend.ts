/**
 * Backfill ATR Snapshot agingAmountTrend (Account Reconciliation Trend Analysis)
 *
 * The Account Reconciliation Trend Analysis visual was added to the Key Callouts
 * snapshot payload after many snapshots already existed, so those older snapshots
 * don't have an `agingAmountTrend` array stored in their `payload` column.
 *
 * IMPORTANT: this must NOT run a live ATR4 query to fill the gap. ATR4 is fully
 * truncated and reloaded on every data load, so a live query run long after a
 * snapshot was taken reflects today's item population (and today's item ages),
 * not the one that was frozen into that snapshot's own agingRegionSummary /
 * itemsByRegionAmount arrays at creation time. Doing so previously made an old
 * April snapshot show today's live dashboard counts (e.g. 2,321) instead of the
 * real snapshot counts (e.g. 2,176, matching keyCallouts.count_rec_items).
 *
 * Instead, this script derives agingAmountTrend purely from each snapshot's own
 * already-stored agingRegionSummary + itemsByRegionAmount payload data (see
 * ATRRepository.deriveAgingAmountTrendFromSnapshot) and writes the result
 * directly into the `payload` column, so it never needs to be recomputed again.
 *
 * Usage:
 *   npx tsx src/scripts/backfillAgingAmountTrend.ts
 *
 *   # Force-recompute specific snapshot ids even if agingAmountTrend is already
 *   # present (e.g. to correct rows populated by an earlier, buggy version of
 *   # this script that queried ATR4 live):
 *   ATR_TREND_REFORCE_IDS=7,8 npx tsx src/scripts/backfillAgingAmountTrend.ts
 *
 * This script opens its own standalone Postgres pool rather than reusing the
 * PostgresConnection/PostgresWriteConnection singletons from
 * shared/database/postgres.ts, and connects with the rag_user (write) role for
 * both the SELECT and the UPDATE - the same pattern every other one-off script
 * in this folder uses (see loadFXRates.ts), reading POSTGRES_WRITE_USER /
 * POSTGRES_WRITE_PASSWORD directly. This deliberately avoids the read-only
 * (rag_readonly) role's credentials, which are resolved via
 * shared/utils/config.ts's NODE_ENV-based branching (dev vs test/prod use a
 * different password env var) - that branching picked the wrong password on
 * the production VM because its .env has NODE_ENV=development even though
 * it's the production server, causing "password authentication failed for
 * user rag_readonly" while every write-role script kept working fine.
 *
 * Override ATR_BACKFILL_DB_HOST / ATR_BACKFILL_DB_PORT below if this script
 * needs a different network path to Postgres than the rest of the app.
 */

import pg from 'pg';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';
import { atrRepository } from '../modules/atr/atrRepository.js';
import type { KeyCalloutsSnapshotData } from '../modules/atr/atrTypes.js';

const dbHost = process.env.ATR_BACKFILL_DB_HOST || config.postgres_host || 'localhost';
const dbPort = parseInt(process.env.ATR_BACKFILL_DB_PORT || String(config.postgres_port), 10);
const dbName = config.postgres_db;
const dbUser = process.env.POSTGRES_WRITE_USER || 'rag_user';
const dbPassword = process.env.POSTGRES_WRITE_PASSWORD || 'rag_password123';

async function main() {
  logger.info('═══════════════════════════════════════════════════════════');
  logger.info('    🔧 Backfill Snapshot agingAmountTrend');
  logger.info('═══════════════════════════════════════════════════════════');
  logger.info(`📦 Database: ${dbName}`);
  logger.info(`🔗 Host: ${dbHost}:${dbPort}`);
  logger.info('');

  const pool = new pg.Pool({
    host: dbHost,
    port: dbPort,
    database: dbName,
    user: dbUser,
    password: dbPassword,
    max: 2,
    connectionTimeoutMillis: 10000,
  });

  try {
    const client = await pool.connect();
    await client.query('SELECT 1');
    client.release();
    logger.info(`✅ PostgreSQL connection verified (as "${dbUser}")`);

    const { rows: snapshots } = await pool.query<{
      id: number;
      snapshot_date: string;
      snapshot_type: string;
      current_period: number;
      payload: KeyCalloutsSnapshotData;
    }>(`
      SELECT id, snapshot_date::text, snapshot_type, current_period, payload
      FROM atr_key_callout_snapshots
      WHERE payload->'agingAmountTrend' IS NULL OR id = ANY($1::int[])
      ORDER BY snapshot_date ASC, created_at ASC
    `, [(process.env.ATR_TREND_REFORCE_IDS ?? '').split(',').filter(Boolean).map(Number)]);

    logger.info(`📊 Found ${snapshots.length} snapshot(s) missing agingAmountTrend`);

    let updatedCount = 0;

    for (const snapshot of snapshots) {
      const agingAmountTrend = atrRepository.deriveAgingAmountTrendFromSnapshot(
        {
          agingRegionSummary: snapshot.payload.agingRegionSummary,
          itemsByRegionAmount: snapshot.payload.itemsByRegionAmount,
        },
        snapshot.current_period,
      );

      const payload: KeyCalloutsSnapshotData = { ...snapshot.payload, agingAmountTrend };

      await pool.query(
        `UPDATE atr_key_callout_snapshots SET payload = $1::jsonb WHERE id = $2`,
        [JSON.stringify(payload), snapshot.id],
      );
      updatedCount++;
      logger.info(
        `  ✅ Updated snapshot #${snapshot.id} (${snapshot.snapshot_date}, ${snapshot.snapshot_type}, period ${snapshot.current_period})`,
      );
    }

    logger.info('');
    logger.info(`✅ Backfill complete: ${updatedCount}/${snapshots.length} snapshots updated`);
  } catch (error: any) {
    logger.error(`❌ Backfill failed: ${error.message}`);
    logger.error(error.stack);
    await pool.end().catch(() => {});
    process.exit(1);
  }

  await pool.end().catch(() => {});
  setTimeout(() => process.exit(0), 1000);
}

main();

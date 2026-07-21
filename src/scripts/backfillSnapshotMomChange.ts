/**
 * Backfill ATR Snapshot MoM Change
 * 
 * Updates all existing snapshots (automatic and manual) to include:
 * 1. mom_change field on agingRegionSummary rows
 * 2. improvement flags on keyCallouts
 * 3. baseline_periods on keyCallouts
 * 
 * Targets:
 * - The automatic snapshot taken on BD15
 * - All subsequent automatic and manual snapshots
 * 
 * Usage:
 *   npx tsx src/scripts/backfillSnapshotMomChange.ts
 */

import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from '../shared/database/postgres.js';

interface AgingRow {
  region: string;
  aging_bucket: string;
  period_year_month: number;
  item_count: number;
  pct_aged_60_plus: number | null;
  mom_change?: number | null;
}

interface KeyCalloutsPayload {
  count_recons_pct_change: number | null;
  count_late_recons_pct_change: number | null;
  avg_days_late_pct_change: number | null;
  count_rec_items_pct_change: number | null;
  items_aged_60_plus_pct_change: number | null;
  count_recons_is_improvement?: boolean;
  count_late_recons_is_improvement?: boolean;
  avg_days_late_is_improvement?: boolean;
  count_rec_items_is_improvement?: boolean;
  items_aged_60_plus_is_improvement?: boolean;
  baseline_periods?: number[];
  [key: string]: any;
}

interface SnapshotPayload {
  keyCallouts: KeyCalloutsPayload;
  historical: any[];
  targetProgress: any[];
  itemsByRegionAmount: any[];
  agingRegionSummary: AgingRow[];
}

function computeAgingMomChange(rows: AgingRow[]): AgingRow[] {
  const regionPctMap = new Map<string, Map<number, number>>();
  for (const row of rows) {
    if (!regionPctMap.has(row.region)) {
      regionPctMap.set(row.region, new Map());
    }
    const periodMap = regionPctMap.get(row.region)!;
    if (!periodMap.has(row.period_year_month)) {
      periodMap.set(row.period_year_month, Number(row.pct_aged_60_plus) || 0);
    }
  }

  const regionSortedPeriods = new Map<string, number[]>();
  for (const [region, periodMap] of regionPctMap) {
    regionSortedPeriods.set(region, [...periodMap.keys()].sort((a, b) => a - b));
  }

  return rows.map((row) => {
    const sortedPeriods = regionSortedPeriods.get(row.region) ?? [];
    const periodIdx = sortedPeriods.indexOf(row.period_year_month);
    let momChange: number | null = null;

    if (periodIdx > 0) {
      const prevPeriod = sortedPeriods[periodIdx - 1]!;
      const prevPct = regionPctMap.get(row.region)!.get(prevPeriod) ?? 0;
      const curPct = Number(row.pct_aged_60_plus) || 0;
      momChange = Math.round((curPct - prevPct) * 100) / 100;
    }

    return { ...row, mom_change: momChange };
  });
}

function patchKeyCallouts(kc: KeyCalloutsPayload): KeyCalloutsPayload {
  return {
    ...kc,
    baseline_periods: [202511, 202512],
    count_recons_is_improvement: (kc.count_recons_pct_change ?? 0) <= 0,
    count_late_recons_is_improvement: (kc.count_late_recons_pct_change ?? 0) <= 0,
    avg_days_late_is_improvement: (kc.avg_days_late_pct_change ?? 0) <= 0,
    count_rec_items_is_improvement: (kc.count_rec_items_pct_change ?? 0) <= 0,
    items_aged_60_plus_is_improvement: (kc.items_aged_60_plus_pct_change ?? 0) <= 0,
  };
}

async function main() {
  logger.info('═══════════════════════════════════════════════════════════');
  logger.info('    🔧 Backfill Snapshot MoM Change + Improvement Flags');
  logger.info('═══════════════════════════════════════════════════════════');
  logger.info(`📍 Environment: ${config.env}`);
  logger.info(`📦 Database: ${config.postgres_db}`);
  logger.info(`🔗 Host: ${config.postgres_host}:${config.postgres_port}`);
  logger.info('');

  try {
    await PostgresConnection.testConnection();
    logger.info('✅ PostgreSQL connection verified');

    // Fetch all snapshots (read from readonly pool)
    const readPool = PostgresConnection.getInstance();
    const writePool = PostgresWriteConnection.getInstance();
    const { rows: snapshots } = await readPool.query<{
      id: number;
      snapshot_date: string;
      snapshot_type: string;
      payload: SnapshotPayload;
    }>(`
      SELECT id, snapshot_date::text, snapshot_type, payload
      FROM atr_key_callout_snapshots
      ORDER BY snapshot_date ASC, created_at ASC
    `);

    logger.info(`📊 Found ${snapshots.length} snapshots to process`);

    let updatedCount = 0;

    for (const snapshot of snapshots) {
      const payload = snapshot.payload;
      let modified = false;

      // 1. Patch agingRegionSummary with mom_change
      if (payload.agingRegionSummary && payload.agingRegionSummary.length > 0) {
        const hasMom = payload.agingRegionSummary.some((r: AgingRow) => r.mom_change !== undefined && r.mom_change !== null);
        if (!hasMom) {
          payload.agingRegionSummary = computeAgingMomChange(payload.agingRegionSummary);
          modified = true;
        }
      }

      // 2. Patch keyCallouts with improvement flags and baseline_periods
      if (payload.keyCallouts && !payload.keyCallouts.baseline_periods) {
        payload.keyCallouts = patchKeyCallouts(payload.keyCallouts);
        modified = true;
      }

      if (modified) {
        await writePool.query(
          `UPDATE atr_key_callout_snapshots SET payload = $1::jsonb WHERE id = $2`,
          [JSON.stringify(payload), snapshot.id],
        );
        updatedCount++;
        logger.info(`  ✅ Updated snapshot #${snapshot.id} (${snapshot.snapshot_date}, ${snapshot.snapshot_type})`);
      } else {
        logger.info(`  ⏭️  Snapshot #${snapshot.id} (${snapshot.snapshot_date}) already up-to-date`);
      }
    }

    logger.info('');
    logger.info(`✅ Backfill complete: ${updatedCount}/${snapshots.length} snapshots updated`);
  } catch (error: any) {
    logger.error(`❌ Backfill failed: ${error.message}`);
    logger.error(error.stack);
    process.exit(1);
  }

  setTimeout(() => process.exit(0), 1000);
}

main();

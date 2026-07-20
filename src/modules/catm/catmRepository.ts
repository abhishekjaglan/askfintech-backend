import { BaseRepository } from '../../shared/repositories/baseRepository.js';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';
import { CACHE_TTL } from '../../shared/cache/cacheService.js';
import type { Granularity, ThresholdColumn, CATMFilters } from './catmTypes.js';

/**
 * CATM Analytics Service
 * Provides SQL queries for the CATM Oracle ERP manual journal entries dashboard.
 * 
 * CATM Schema (Oracle ERP General Ledger):
 *   - je_header_id: Unique journal entry header identifier
 *   - je_source: Source system (e.g., 'Manual', 'Spreadsheet')
 *   - je_category: Category classification
 *   - segment1-10: Oracle Chart of Accounts segments
 *   - accounted_dr/cr: Debit/Credit amounts in ledger currency
 *   - accounting_period: Computed YYYYMM period
 *   - poster_id: Extracted from created_by email
 *   - is_reversal: Computed boolean flag
 * 
 * GRANULARITY:
 *   - "header": COUNT(DISTINCT je_header_id)
 *   - "line": COUNT(*)
 *   - "batch": COUNT(DISTINCT batch_name)
 */


const TABLE = 'catm_manual_journal_entries';

// -------------------------------------------------------------------
// Types
// -------------------------------------------------------------------




export class CATMRepository extends BaseRepository {
    constructor() {
        super(
            'catm_table',
            'catm',
            config.postgres_catm_analytics_timeout || 120000,
        );
    }

    // -------------------------------------------------------------------
    // Cache helpers
    // -------------------------------------------------------------------





    // -------------------------------------------------------------------
    // Granularity helpers
    // -------------------------------------------------------------------

    private entryCountExpr(granularity: Granularity): string {
        if (granularity === 'line') return `COUNT(*)::int`;
        if (granularity === 'batch') return `COUNT(DISTINCT batch_name)::int`;
        return `COUNT(DISTINCT je_header_id)::int`;
    }

    // -------------------------------------------------------------------
    // Filter helpers
    // -------------------------------------------------------------------

    private buildWhereClause(filters: CATMFilters, paramOffset = 0, tableAlias = ''): { clause: string; params: any[] } {
        const prefix = tableAlias ? `${tableAlias}.` : '';
        const conditions: string[] = [];
        const params: any[] = [];
        let idx = paramOffset + 1;

        if (filters.dateFrom) {
            conditions.push(`${prefix}posted_date >= $${idx++}`);
            params.push(filters.dateFrom);
        }
        if (filters.dateTo) {
            conditions.push(`${prefix}posted_date <= $${idx++}`);
            params.push(filters.dateTo);
        }
        if (filters.ledgerName) {
            const vals = filters.ledgerName.split('|');
            conditions.push(`${prefix}ledger_name = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.ledgerCurrency) {
            const vals = filters.ledgerCurrency.split('|');
            conditions.push(`${prefix}ledger_currency = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.jeSource) {
            const vals = filters.jeSource.split('|');
            conditions.push(`${prefix}je_source = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.jeCategory) {
            const vals = filters.jeCategory.split('|');
            conditions.push(`${prefix}je_category = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.segment1) {
            const vals = filters.segment1.split('|');
            conditions.push(`${prefix}segment1 = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.segment3) {
            const vals = filters.segment3.split('|');
            conditions.push(`${prefix}segment3 = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.actType) {
            const vals = filters.actType.split('|');
            conditions.push(`${prefix}act_type = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.createdBy) {
            const vals = filters.createdBy.split('|');
            conditions.push(`(${prefix}created_by = ANY($${idx}) OR ${prefix}poster_id = ANY($${idx++}))`);
            params.push(vals);
        }
        if (filters.period) {
            const vals = filters.period.split('|').map(Number);
            conditions.push(`${prefix}accounting_period = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.periodName) {
            const vals = filters.periodName.split('|');
            conditions.push(`${prefix}period_name = ANY($${idx++})`);
            params.push(vals);
        }
        if (filters.periodYear) {
            const vals = filters.periodYear.split('|').map(Number);
            conditions.push(`${prefix}period_year = ANY($${idx++})`);
            params.push(vals);
        }

        // Reversal filter
        if (filters.includeReversals === 'exclude') {
            conditions.push(`${prefix}is_reversal = false`);
        } else if (filters.includeReversals === 'only') {
            conditions.push(`${prefix}is_reversal = true`);
        }

        const clause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
        return { clause, params };
    }

    // -------------------------------------------------------------------
    // Filter Options (for dropdown menus)
    // -------------------------------------------------------------------

    async getFilterOptions(): Promise<{
        ledgerNames: string[];
        ledgerCurrencies: string[];
        jeSources: string[];
        jeCategories: string[];
        segment1Values: string[];
        segment3Values: string[];
        actTypes: string[];
        periods: number[];
        periodNames: string[];
        periodYears: number[];
        posterIds: string[];
    }> {
        const cacheKeyStr = this.cache.key('catm_filters');

        return this.cache.getOrSet(
            cacheKeyStr,
            async () => {
                const sql = `
                    SELECT
                        array_agg(DISTINCT ledger_name ORDER BY ledger_name) FILTER (WHERE ledger_name IS NOT NULL) AS ledger_names,
                        array_agg(DISTINCT ledger_currency ORDER BY ledger_currency) FILTER (WHERE ledger_currency IS NOT NULL) AS ledger_currencies,
                        array_agg(DISTINCT je_source ORDER BY je_source) FILTER (WHERE je_source IS NOT NULL) AS je_sources,
                        array_agg(DISTINCT je_category ORDER BY je_category) FILTER (WHERE je_category IS NOT NULL) AS je_categories,
                        array_agg(DISTINCT segment1 ORDER BY segment1) FILTER (WHERE segment1 IS NOT NULL) AS segment1_values,
                        array_agg(DISTINCT segment3 ORDER BY segment3) FILTER (WHERE segment3 IS NOT NULL) AS segment3_values,
                        array_agg(DISTINCT act_type ORDER BY act_type) FILTER (WHERE act_type IS NOT NULL) AS act_types,
                        array_agg(DISTINCT accounting_period ORDER BY accounting_period DESC) FILTER (WHERE accounting_period IS NOT NULL) AS periods,
                        array_agg(DISTINCT period_name ORDER BY period_name) FILTER (WHERE period_name IS NOT NULL) AS period_names,
                        array_agg(DISTINCT period_year ORDER BY period_year DESC) FILTER (WHERE period_year IS NOT NULL) AS period_years,
                        array_agg(DISTINCT poster_id ORDER BY poster_id) FILTER (WHERE poster_id IS NOT NULL) AS poster_ids
                    FROM ${TABLE}
                `;
                const result = await this.queryCached<any>(sql);
                const row = result[0] || {};
                return {
                    ledgerNames: row.ledger_names || [],
                    ledgerCurrencies: row.ledger_currencies || [],
                    jeSources: row.je_sources || [],
                    jeCategories: row.je_categories || [],
                    segment1Values: row.segment1_values || [],
                    segment3Values: row.segment3_values || [],
                    actTypes: row.act_types || [],
                    periods: row.periods || [],
                    periodNames: row.period_names || [],
                    periodYears: row.period_years || [],
                    posterIds: row.poster_ids || [],
                };
            },
            CACHE_TTL.FILTER_OPTIONS
        );
    }

    // -------------------------------------------------------------------
    // KPI Summary
    // -------------------------------------------------------------------

    async getKPIs(filters: CATMFilters, granularity: Granularity = 'header'): Promise<{
        total_journals: number;
        total_accounted_dr: number;
        total_accounted_cr: number;
        net_amount: number;
        unique_users: number;
        unique_ledgers: number;
        unique_sources: number;
    }> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                ${countExpr} AS total_journals,
                COALESCE(SUM(accounted_dr), 0)::numeric AS total_accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS total_accounted_cr,
                COALESCE(SUM(net_amount), 0)::numeric AS net_amount,
                COUNT(DISTINCT poster_id)::int AS unique_users,
                COUNT(DISTINCT ledger_name)::int AS unique_ledgers,
                COUNT(DISTINCT je_source)::int AS unique_sources
            FROM ${TABLE}
            ${clause}
        `;

        const result = await this.queryCached<any>(sql, params);
        return result[0] || {
            total_journals: 0,
            total_accounted_dr: 0,
            total_accounted_cr: 0,
            net_amount: 0,
            unique_users: 0,
            unique_ledgers: 0,
            unique_sources: 0,
        };
    }

    async getKPIsByPeriod(filters: CATMFilters, granularity: Granularity = 'header'): Promise<{
        period: number;
        journal_count: number;
        accounted_dr: number;
        accounted_cr: number;
        unique_users: number;
    }[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                accounting_period AS period,
                ${countExpr} AS journal_count,
                COALESCE(SUM(accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS accounted_cr,
                COUNT(DISTINCT poster_id)::int AS unique_users
            FROM ${TABLE}
            ${clause}
            GROUP BY accounting_period
            ORDER BY accounting_period DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // Source Breakdown (by JE Source)
    // -------------------------------------------------------------------

    async getSourceBreakdown(filters: CATMFilters, granularity: Granularity = 'header'): Promise<{
        source: string;
        journal_count: number;
        accounted_dr: number;
        accounted_cr: number;
    }[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                je_source AS source,
                ${countExpr} AS journal_count,
                COALESCE(SUM(accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS accounted_cr
            FROM ${TABLE}
            ${clause}
            GROUP BY je_source
            ORDER BY journal_count DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // Segment Breakdown (by Segment1 or Segment3)
    // -------------------------------------------------------------------

    async getSegmentBreakdown(
        filters: CATMFilters,
        segmentNumber: 1 | 3 = 1,
        granularity: Granularity = 'header'
    ): Promise<{
        segment: string;
        segment_value: string;
        journal_count: number;
        accounted_dr: number;
        accounted_cr: number;
    }[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);
        const segmentCol = segmentNumber === 1 ? 'segment1' : 'segment3';

        const sql = `
            SELECT
                '${segmentCol}' AS segment,
                ${segmentCol} AS segment_value,
                ${countExpr} AS journal_count,
                COALESCE(SUM(accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS accounted_cr
            FROM ${TABLE}
            ${clause}
            GROUP BY ${segmentCol}
            ORDER BY journal_count DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // User Activity
    // -------------------------------------------------------------------

    async getUserActivity(
        filters: CATMFilters,
        limit: number = 50,
        granularity: Granularity = 'header'
    ): Promise<{
        user_id: string;
        email: string;
        employee_name: string | null;
        employee_type: string | null;
        hr_department: string | null;
        journal_count: number;
        accounted_dr: number;
        accounted_cr: number;
        unique_ledgers: number;
        unique_segments: number;
        active_periods: number;
    }[]> {
        const { clause, params } = this.buildWhereClause(filters, 0, 'c');
        const countExpr = granularity === 'line' ? `COUNT(*)::int`
            : granularity === 'batch' ? `COUNT(DISTINCT c.batch_name)::int`
            : `COUNT(DISTINCT c.je_header_id)::int`;
        const limitClause = limit > 0 ? `LIMIT ${limit}` : '';

        const sql = `
            SELECT
                c.poster_id AS user_id,
                c.created_by AS email,
                eh.employee_name,
                eh.employee_type,
                eh.hr_department,
                ${countExpr} AS journal_count,
                COALESCE(SUM(c.accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(c.accounted_cr), 0)::numeric AS accounted_cr,
                COUNT(DISTINCT c.ledger_name)::int AS unique_ledgers,
                COUNT(DISTINCT c.segment1)::int AS unique_segments,
                COUNT(DISTINCT c.accounting_period)::int AS active_periods
            FROM ${TABLE} c
            LEFT JOIN employee_hierarchy eh ON UPPER(c.poster_id) = UPPER(eh.quicklook_id)
            ${clause}
            GROUP BY c.poster_id, c.created_by, eh.employee_name, eh.employee_type, eh.hr_department
            ORDER BY journal_count DESC
            ${limitClause}
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // Account Types Breakdown (by act_type)
    // -------------------------------------------------------------------

    async getAccountTypes(filters: CATMFilters, granularity: Granularity = 'header'): Promise<{
        act_type: string;
        journal_count: number;
        accounted_dr: number;
        accounted_cr: number;
    }[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                act_type,
                ${countExpr} AS journal_count,
                COALESCE(SUM(accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS accounted_cr
            FROM ${TABLE}
            ${clause}
            GROUP BY act_type
            ORDER BY journal_count DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // Ledger Breakdown
    // -------------------------------------------------------------------

    async getLedgerBreakdown(filters: CATMFilters, granularity: Granularity = 'header'): Promise<{
        ledger_name: string;
        ledger_currency: string;
        journal_count: number;
        accounted_dr: number;
        accounted_cr: number;
    }[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                ledger_name,
                ledger_currency,
                ${countExpr} AS journal_count,
                COALESCE(SUM(accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS accounted_cr
            FROM ${TABLE}
            ${clause}
            GROUP BY ledger_name, ledger_currency
            ORDER BY journal_count DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // User Trends (Top N users over time with employee names)
    // -------------------------------------------------------------------

    async getUserTrends(
        filters: CATMFilters,
        limit = 10,
        granularity: Granularity = 'header'
    ): Promise<any[]> {
        const { clause, params } = this.buildWhereClause(filters, 0, 'c');
        const countExpr = granularity === 'line' ? `COUNT(*)::int`
            : granularity === 'batch' ? `COUNT(DISTINCT c.batch_name)::int`
            : `COUNT(DISTINCT c.je_header_id)::int`;

        const sql = `
            WITH top_users AS (
                SELECT c.poster_id AS user_id, ${countExpr} AS cnt
                FROM ${TABLE} c
                ${clause}
                AND c.poster_id IS NOT NULL
                GROUP BY c.poster_id
                ORDER BY cnt DESC
                LIMIT ${limit}
            ),
            trend_agg AS (
                SELECT
                    c.accounting_period AS period,
                    c.poster_id AS user_id,
                    ${countExpr} AS journal_count,
                    COALESCE(SUM(c.accounted_dr), 0)::numeric AS accounted_dr,
                    COALESCE(SUM(c.accounted_cr), 0)::numeric AS accounted_cr
                FROM ${TABLE} c
                ${clause}
                AND c.poster_id IN (SELECT user_id FROM top_users)
                GROUP BY c.accounting_period, c.poster_id
            )
            SELECT
                ta.period,
                ta.user_id,
                ta.journal_count,
                ta.accounted_dr,
                ta.accounted_cr,
                eh.employee_name,
                eh.hr_department
            FROM trend_agg ta
            LEFT JOIN employee_hierarchy eh ON UPPER(ta.user_id) = UPPER(eh.quicklook_id)
            ORDER BY ta.period, ta.journal_count DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // HR Department Breakdown
    // -------------------------------------------------------------------

    async getHRDepartmentBreakdown(
        filters: CATMFilters,
        limit = 30,
        granularity: Granularity = 'header'
    ): Promise<any[]> {
        const { clause, params } = this.buildWhereClause(filters, 0, 'c');
        const countExpr = granularity === 'line' ? `COUNT(*)::int`
            : granularity === 'batch' ? `COUNT(DISTINCT c.batch_name)::int`
            : `COUNT(DISTINCT c.je_header_id)::int`;

        const sql = `
            SELECT
                COALESCE(eh.hr_department, 'Unknown') AS department,
                COUNT(DISTINCT c.poster_id)::int AS user_count,
                ${countExpr} AS total_journals,
                COALESCE(SUM(c.accounted_dr), 0)::numeric AS total_dr,
                COALESCE(SUM(c.accounted_cr), 0)::numeric AS total_cr,
                COUNT(DISTINCT c.ledger_name)::int AS unique_ledgers,
                COUNT(DISTINCT c.accounting_period)::int AS active_periods
            FROM ${TABLE} c
            LEFT JOIN employee_hierarchy eh ON UPPER(c.poster_id) = UPPER(eh.quicklook_id)
            ${clause}
            GROUP BY COALESCE(eh.hr_department, 'Unknown')
            ORDER BY total_journals DESC
            LIMIT ${limit}
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // Entry Type Trends
    // -------------------------------------------------------------------

    async getEntryTypeTrends(
        filters: CATMFilters,
        granularity: Granularity = 'header'
    ): Promise<any[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                accounting_period AS period,
                act_type AS entry_type,
                ${countExpr} AS journal_count,
                COALESCE(SUM(accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS accounted_cr
            FROM ${TABLE}
            ${clause}
            AND act_type IS NOT NULL
            GROUP BY accounting_period, act_type
            ORDER BY accounting_period, journal_count DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // Ledger by Period Trends
    // -------------------------------------------------------------------

    async getLedgerTrends(
        filters: CATMFilters,
        granularity: Granularity = 'header'
    ): Promise<any[]> {
        const { clause, params } = this.buildWhereClause(filters);
        const countExpr = this.entryCountExpr(granularity);

        const sql = `
            SELECT
                accounting_period AS period,
                ledger_name,
                ${countExpr} AS journal_count,
                COALESCE(SUM(accounted_dr), 0)::numeric AS accounted_dr,
                COALESCE(SUM(accounted_cr), 0)::numeric AS accounted_cr
            FROM ${TABLE}
            ${clause}
            AND ledger_name IS NOT NULL
            GROUP BY accounting_period, ledger_name
            ORDER BY accounting_period, journal_count DESC
        `;

        return this.queryCached(sql, params);
    }

    // -------------------------------------------------------------------
    // Last Refresh Time
    // -------------------------------------------------------------------

    async getLastRefresh(): Promise<string | null> {
        const sql = `SELECT MAX(load_time) AS last_refresh FROM ${TABLE}`;
        const result = await this.queryCached<{ last_refresh: string | null }>(sql);
        return result[0]?.last_refresh || null;
    }
}

export const cATMRepository = new CATMRepository();

/**
 * MJE Materialized View Repository
 * Reads from pre-computed materialized views for the dashboard's default filter posture.
 *
 * The matviews cover:
 *   - ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid') [hard filter]
 *   - is_reversal IS NOT TRUE (exclude reversals)
 *   - ledger-based region (regionSource='ledger')
 *   - All three granularities (batch/header/line counts stored in each row)
 *
 * When a request matches these defaults, queries hit tiny pre-aggregated tables
 * (thousands of rows) instead of scanning 8.4M rows. Cache warming and subsequent
 * requests become near-instant.
 *
 * For ad-hoc filters (specific user, specific account, drill-downs, etc.),
 * the regular MJERepository is used as fallback.
 */

import { BaseRepository } from '../../shared/repositories/baseRepository.js';
import { config } from '../../shared/utils/config.js';
import type { Granularity, MJEFilters } from './mjeTypes.js';

export class MJEMatviewRepository extends BaseRepository {
    private static _instance: MJEMatviewRepository | null = null;
    private _populated = true; // optimistic; set false on first "not populated" error

    private constructor() {
        super(
            'mv_mje_kpis_by_period',
            'query',
            config.postgres_mje_analytics_timeout,
        );
    }

    static getInstance(): MJEMatviewRepository {
        if (!MJEMatviewRepository._instance) {
            MJEMatviewRepository._instance = new MJEMatviewRepository();
        }
        return MJEMatviewRepository._instance;
    }

    /** Mark matviews as unpopulated (disables fast path until next refresh). */
    markUnpopulated(): void {
        this._populated = false;
    }

    /** Mark matviews as populated (re-enables fast path after refresh). */
    markPopulated(): void {
        this._populated = true;
    }

    get isPopulated(): boolean {
        return this._populated;
    }

    /**
     * Check if the given filters can be served from materialized views.
     */
    canServe(filters: MJEFilters): boolean {
        if (!this._populated) return false;
        if (filters.includeReversals !== 'exclude') return false;
        if (filters.regionSource && filters.regionSource !== 'ledger') return false;
        if (filters.dateFrom || filters.dateTo) return false;
        if (filters.region) return false;
        if (filters.entryType) return false;
        if (filters.userId) return false;
        if (filters.currency) return false;
        if (filters.account) return false;
        if (filters.hfmProduct) return false;
        if (filters.year) return false;
        if (filters.ledgerName) return false;
        if (filters.ledgerType) return false;
        if (filters.department) return false;
        if (filters.hrDepartment) return false;
        if (filters.companyName) return false;
        if (filters.dollarBucket) return false;
        if (filters.ledgerBasedRegion) return false;
        return true;
    }

    private parsePeriods(periodStr?: string): number[] {
        if (!periodStr) return [];
        return periodStr.split('|').map(v => parseInt(v.trim(), 10)).filter(v => !isNaN(v));
    }

    private countCol(granularity: Granularity): string {
        switch (granularity) {
            case 'batch': return 'batch_count';
            case 'line': return 'line_count';
            case 'header':
            default: return 'header_count';
        }
    }

    /**
     * Get KPIs aggregated across the given periods.
     */
    async getKPIs(filters: MJEFilters, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT
                    SUM(${col})::int AS total_journals,
                    SUM(usd_volume) AS total_usd_volume,
                    SUM(unique_users)::int AS unique_users,
                    SUM(unique_regions)::int AS unique_regions,
                    SUM(unique_accounts)::int AS unique_accounts,
                    SUM(unique_entry_types)::int AS unique_entry_types,
                    SUM(unique_currencies)::int AS unique_currencies,
                    SUM(total_debits_usd) AS total_debits_usd,
                    SUM(total_credits_usd) AS total_credits_usd
                FROM mv_mje_kpis_by_period
                WHERE period IN (${placeholders})
            `;
            params = periods;
        } else {
            sql = `
                SELECT
                    SUM(${col})::int AS total_journals,
                    SUM(usd_volume) AS total_usd_volume,
                    SUM(unique_users)::int AS unique_users,
                    SUM(unique_regions)::int AS unique_regions,
                    SUM(unique_accounts)::int AS unique_accounts,
                    SUM(unique_entry_types)::int AS unique_entry_types,
                    SUM(unique_currencies)::int AS unique_currencies,
                    SUM(total_debits_usd) AS total_debits_usd,
                    SUM(total_credits_usd) AS total_credits_usd
                FROM mv_mje_kpis_by_period
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        const row = result.rows[0];
        return {
            total_journals: Number(row?.total_journals || 0),
            total_usd_volume: Number(row?.total_usd_volume || 0),
            unique_users: Number(row?.unique_users || 0),
            unique_regions: Number(row?.unique_regions || 0),
            unique_accounts: Number(row?.unique_accounts || 0),
            unique_entry_types: Number(row?.unique_entry_types || 0),
            unique_currencies: Number(row?.unique_currencies || 0),
            total_debits_usd: Number(row?.total_debits_usd || 0),
            total_credits_usd: Number(row?.total_credits_usd || 0),
        };
    }

    /**
     * Get KPIs broken down by period.
     */
    async getKPIsByPeriod(filters: MJEFilters, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT period, ${col} AS journal_count, usd_volume, unique_users, unique_accounts
                FROM mv_mje_kpis_by_period
                WHERE period IN (${placeholders})
                ORDER BY period
            `;
            params = periods;
        } else {
            sql = `SELECT period, ${col} AS journal_count, usd_volume, unique_users, unique_accounts FROM mv_mje_kpis_by_period ORDER BY period`;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get region breakdown aggregated across periods.
     */
    async getRegionBreakdown(filters: MJEFilters, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT
                    region,
                    SUM(${col})::int AS journal_count,
                    SUM(usd_volume) AS usd_volume,
                    SUM(unique_users)::int AS unique_users,
                    SUM(unique_accounts)::int AS unique_accounts,
                    SUM(unique_entry_types)::int AS unique_entry_types
                FROM mv_mje_region_breakdown
                WHERE period IN (${placeholders})
                GROUP BY region
                ORDER BY journal_count DESC
            `;
            params = periods;
        } else {
            sql = `
                SELECT region, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(unique_users)::int AS unique_users, SUM(unique_accounts)::int AS unique_accounts,
                    SUM(unique_entry_types)::int AS unique_entry_types
                FROM mv_mje_region_breakdown
                GROUP BY region ORDER BY journal_count DESC
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get region by entry type.
     */
    async getRegionByEntryType(filters: MJEFilters, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT region, entry_type, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume
                FROM mv_mje_region_entry_type
                WHERE period IN (${placeholders})
                GROUP BY region, entry_type
                ORDER BY region, journal_count DESC
            `;
            params = periods;
        } else {
            sql = `
                SELECT region, entry_type, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume
                FROM mv_mje_region_entry_type GROUP BY region, entry_type ORDER BY region, journal_count DESC
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get entry type trends (weekly).
     */
    async getEntryTypeTrends(filters: MJEFilters, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT week_start AS period, entry_type, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume
                FROM mv_mje_entry_type_trends
                WHERE period IN (${placeholders})
                GROUP BY week_start, entry_type
                ORDER BY week_start, entry_type
            `;
            params = periods;
        } else {
            sql = `
                SELECT week_start AS period, entry_type, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume
                FROM mv_mje_entry_type_trends GROUP BY week_start, entry_type ORDER BY week_start, entry_type
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get top accounts.
     */
    async getTopAccounts(filters: MJEFilters, limit = 20, metric: 'count' | 'volume' = 'count', granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);
        const orderCol = metric === 'volume' ? 'usd_volume' : 'journal_count';

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT account, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(total_debits) AS total_debits, SUM(total_credits) AS total_credits,
                    SUM(unique_users)::int AS unique_users, SUM(unique_regions)::int AS unique_regions
                FROM mv_mje_top_accounts
                WHERE period IN (${placeholders})
                GROUP BY account
                ORDER BY ${orderCol} DESC
                LIMIT ${limit}
            `;
            params = periods;
        } else {
            sql = `
                SELECT account, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(total_debits) AS total_debits, SUM(total_credits) AS total_credits,
                    SUM(unique_users)::int AS unique_users, SUM(unique_regions)::int AS unique_regions
                FROM mv_mje_top_accounts GROUP BY account ORDER BY ${orderCol} DESC LIMIT ${limit}
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get dollar threshold by region.
     */
    async getDollarThresholdByRegion(filters: MJEFilters) {
        const periods = this.parsePeriods(filters.period);

        const BUCKET_LABELS: Record<number, string> = {
            1: 'Under $100', 2: '$100 - $500', 3: '$500 - $1,000', 4: '$1,000 - $5,000',
            5: '$5,000 - $10,000', 6: '$10,000 - $50,000', 7: '$50,000 - $100,000',
            8: '$100,000 - $500,000', 9: '$500,000 - $1,000,000', 10: '$1,000,000 - $2,000,000',
            11: '$2,000,000 - $5,000,000', 12: '$5,000,000 - $10,000,000',
            13: '$10,000,000 - $15,000,000', 14: 'Over $15,000,000',
        };

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT region, bucket_id, SUM(journal_count)::int AS journal_count
                FROM mv_mje_dollar_threshold
                WHERE period IN (${placeholders})
                GROUP BY region, bucket_id
                ORDER BY region, bucket_id
            `;
            params = periods;
        } else {
            sql = `SELECT region, bucket_id, SUM(journal_count)::int AS journal_count FROM mv_mje_dollar_threshold GROUP BY region, bucket_id ORDER BY region, bucket_id`;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows.map((row: any) => ({
            region: row.region,
            dollar_bucket: BUCKET_LABELS[row.bucket_id] || `Bucket ${row.bucket_id}`,
            journal_count: row.journal_count,
        }));
    }

    /**
     * Get HFM product breakdown.
     */
    async getHFMProductBreakdown(filters: MJEFilters, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT hfm_product, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(unique_users)::int AS unique_users, SUM(unique_regions)::int AS unique_regions
                FROM mv_mje_hfm_products
                WHERE period IN (${placeholders})
                GROUP BY hfm_product ORDER BY journal_count DESC
            `;
            params = periods;
        } else {
            sql = `
                SELECT hfm_product, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(unique_users)::int AS unique_users, SUM(unique_regions)::int AS unique_regions
                FROM mv_mje_hfm_products GROUP BY hfm_product ORDER BY journal_count DESC
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get department breakdown.
     */
    async getDepartmentBreakdown(filters: MJEFilters, limit = 30, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT department, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(unique_users)::int AS unique_users, SUM(unique_regions)::int AS unique_regions
                FROM mv_mje_departments
                WHERE period IN (${placeholders})
                GROUP BY department ORDER BY journal_count DESC LIMIT ${limit}
            `;
            params = periods;
        } else {
            sql = `
                SELECT department, SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(unique_users)::int AS unique_users, SUM(unique_regions)::int AS unique_regions
                FROM mv_mje_departments GROUP BY department ORDER BY journal_count DESC LIMIT ${limit}
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get user activity (top users + employee info).
     */
    async getUserActivity(filters: MJEFilters, limit = 20, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT
                    ua.user_id,
                    SUM(ua.${col})::int AS journal_count,
                    SUM(ua.usd_volume) AS usd_volume,
                    SUM(ua.unique_accounts)::int AS unique_accounts,
                    SUM(ua.unique_regions)::int AS unique_regions,
                    SUM(ua.unique_entry_types)::int AS unique_entry_types,
                    COUNT(DISTINCT ua.period)::int AS active_periods,
                    eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                FROM mv_mje_user_activity ua
                LEFT JOIN employee_hierarchy eh ON UPPER(ua.user_id) = UPPER(eh.quicklook_id)
                WHERE ua.period IN (${placeholders})
                GROUP BY ua.user_id, eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                ORDER BY journal_count DESC
                ${limit > 0 ? `LIMIT ${limit}` : ''}
            `;
            params = periods;
        } else {
            sql = `
                SELECT ua.user_id, SUM(ua.${col})::int AS journal_count, SUM(ua.usd_volume) AS usd_volume,
                    SUM(ua.unique_accounts)::int AS unique_accounts, SUM(ua.unique_regions)::int AS unique_regions,
                    SUM(ua.unique_entry_types)::int AS unique_entry_types, COUNT(DISTINCT ua.period)::int AS active_periods,
                    eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                FROM mv_mje_user_activity ua
                LEFT JOIN employee_hierarchy eh ON UPPER(ua.user_id) = UPPER(eh.quicklook_id)
                GROUP BY ua.user_id, eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                ORDER BY journal_count DESC ${limit > 0 ? `LIMIT ${limit}` : ''}
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get region day heatmap data.
     */
    async getRegionDayTrends(filters: MJEFilters, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT posted_date::text AS period, region, ${col} AS journal_count, usd_volume
                FROM mv_mje_region_day_heatmap
                WHERE period IN (${placeholders})
                ORDER BY posted_date, region
            `;
            params = periods;
        } else {
            sql = `SELECT posted_date::text AS period, region, ${col} AS journal_count, usd_volume FROM mv_mje_region_day_heatmap ORDER BY posted_date, region`;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get cross-attribute matrix.
     */
    async getCrossAttributeMatrix(filters: MJEFilters, limit = 200, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                SELECT region, entry_type, account,
                    SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(total_debits) AS total_debits, SUM(total_credits) AS total_credits
                FROM mv_mje_cross_matrix
                WHERE period IN (${placeholders})
                GROUP BY region, entry_type, account
                ORDER BY journal_count DESC
                LIMIT ${limit}
            `;
            params = periods;
        } else {
            sql = `
                SELECT region, entry_type, account,
                    SUM(${col})::int AS journal_count, SUM(usd_volume) AS usd_volume,
                    SUM(total_debits) AS total_debits, SUM(total_credits) AS total_credits
                FROM mv_mje_cross_matrix GROUP BY region, entry_type, account ORDER BY journal_count DESC LIMIT ${limit}
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return {
            dimensions: ['region', 'entryType', 'account', 'period'],
            data: result.rows.map((row: any) => ({
                ...row,
                journal_count: Number(row.journal_count),
                usd_volume: Number(row.usd_volume),
                total_debits: Number(row.total_debits),
                total_credits: Number(row.total_credits),
            })),
            rowCount: result.rows.length,
        };
    }

    /**
     * Get user company trend (weekly).
     */
    async getUserCompanyTrend(filters: MJEFilters, limit = 10, granularity: Granularity = 'batch') {
        const periods = this.parsePeriods(filters.period);
        const col = this.countCol(granularity);

        let sql: string;
        let params: any[];

        if (periods.length > 0) {
            const placeholders = periods.map((_, i) => `$${i + 1}`).join(', ');
            sql = `
                WITH ranked AS (
                    SELECT user_id, company_name, SUM(${col})::int AS total_journals
                    FROM mv_mje_user_company_trend
                    WHERE period IN (${placeholders})
                    GROUP BY user_id, company_name
                    ORDER BY total_journals DESC
                    LIMIT ${limit}
                )
                SELECT t.week_start AS period, t.user_id, t.company_name, SUM(t.${col})::int AS journal_count,
                    eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                FROM mv_mje_user_company_trend t
                INNER JOIN ranked r ON t.user_id = r.user_id AND t.company_name = r.company_name
                LEFT JOIN employee_hierarchy eh ON UPPER(t.user_id) = UPPER(eh.quicklook_id)
                WHERE t.period IN (${placeholders})
                GROUP BY t.week_start, t.user_id, t.company_name, eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                ORDER BY t.week_start, journal_count DESC
            `;
            params = periods;
        } else {
            sql = `
                WITH ranked AS (
                    SELECT user_id, company_name, SUM(${col})::int AS total_journals
                    FROM mv_mje_user_company_trend GROUP BY user_id, company_name ORDER BY total_journals DESC LIMIT ${limit}
                )
                SELECT t.week_start AS period, t.user_id, t.company_name, SUM(t.${col})::int AS journal_count,
                    eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                FROM mv_mje_user_company_trend t
                INNER JOIN ranked r ON t.user_id = r.user_id AND t.company_name = r.company_name
                LEFT JOIN employee_hierarchy eh ON UPPER(t.user_id) = UPPER(eh.quicklook_id)
                GROUP BY t.week_start, t.user_id, t.company_name, eh.employee_name, eh.employee_type, eh.hr_department, eh.manager_level_03
                ORDER BY t.week_start, journal_count DESC
            `;
            params = [];
        }

        const result = await this.queryCachedFull(sql, params);
        return result.rows;
    }

    /**
     * Get filter options from matview.
     */
    async getFilterOptions() {
        const sql = `SELECT dimension, value, extra FROM mv_mje_filter_options ORDER BY dimension, value`;
        const result = await this.queryCachedFull(sql);

        // Group by dimension
        const grouped: Record<string, any[]> = {};
        for (const row of result.rows) {
            const dim = row.dimension as string;
            if (!grouped[dim]) grouped[dim] = [];
            grouped[dim]!.push(row);
        }

        return {
            regions: (grouped['region'] || []).map(r => r.value),
            entryTypes: (grouped['entry_type'] || []).map(r => r.value),
            currencies: (grouped['currency'] || []).map(r => r.value),
            accounts: (grouped['account'] || []).map(r => r.value),
            hfmProducts: (grouped['hfm_product'] || []).map(r => r.value),
            periods: (grouped['period'] || []).map(r => r.value),
            years: (grouped['year'] || []).map(r => r.value),
            dateRange: { min_date: null, max_date: null }, // Not stored in matview, can be added if needed
            departments: (grouped['department'] || []).map(r => r.value),
            ledgerNames: (grouped['ledger_name'] || []).map(r => r.value),
            ledgerTypes: (grouped['ledger_type'] || []).map(r => r.value),
            ledgerBasedRegions: (grouped['ledger_based_region'] || []).map(r => r.value),
            hrDepartments: (grouped['hr_department'] || []).map(r => r.value),
            posterIds: (grouped['poster_id'] || []).map(r => ({ id: r.value, name: r.extra || r.value })),
        };
    }
}

// Singleton
export const mjeMatviewRepository = MJEMatviewRepository.getInstance();

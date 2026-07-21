import { validateMandatoryFilters } from '../sqlValidator.js';

describe('validateMandatoryFilters', () => {
    describe('manual_journal_entries', () => {
        it('flags missing ledger_type and reversal-exclusion filters', async () => {
            const sql = `SELECT COUNT(*) FROM manual_journal_entries WHERE accounting_period_year_month = 202606`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors.some((e) => e.includes('ledger_type'))).toBe(true);
            expect(result.errors.some((e) => e.includes('is_reversal'))).toBe(true);
        });

        it('passes when both mandatory filters are present', async () => {
            const sql = `SELECT COUNT(DISTINCT journal_entry_header_identifier) FROM manual_journal_entries
                WHERE ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid') AND (is_reversal = false OR is_reversal IS NULL)`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors).toEqual([]);
        });

        it('rejects seven_segment_fml selection as a trap column', async () => {
            const sql = `SELECT seven_segment_fml FROM manual_journal_entries
                WHERE ledger_type IN ('Primary Ledger') AND is_reversal = false`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors.some((e) => e.includes('seven_segment_fml'))).toBe(true);
        });

        it('skips the mandatory-filter check for materialized views (mv_ prefix)', async () => {
            const sql = `SELECT * FROM mv_mje_kpis_by_period WHERE period = 202606`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors).toEqual([]);
        });
    });

    describe('catm_manual_journal_entries', () => {
        it('flags missing reversal-exclusion filter', async () => {
            const sql = `SELECT COUNT(*) FROM catm_manual_journal_entries WHERE accounting_period = 202606`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors.some((e) => e.includes('catm_manual_journal_entries'))).toBe(true);
        });

        it('passes when the reversal filter is present', async () => {
            const sql = `SELECT COUNT(DISTINCT je_header_id) FROM catm_manual_journal_entries WHERE is_reversal = false`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors).toEqual([]);
        });
    });

    describe('ATR tables', () => {
        it('flags missing source filter on account_reconciliations_atr2', async () => {
            const sql = `SELECT COUNT(*) FROM account_reconciliations_atr2 WHERE period_year_month = 202606`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors.some((e) => e.includes('source'))).toBe(true);
        });

        it('flags missing source filter on reconciliation_details_atr4', async () => {
            const sql = `SELECT COUNT(*) FROM reconciliation_details_atr4 WHERE period_year_month = 202606`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors.some((e) => e.includes('source'))).toBe(true);
        });

        it('passes when a source filter is present', async () => {
            const sql = `SELECT COUNT(*) FROM account_reconciliations_atr2 WHERE source = 'NCR'`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors).toEqual([]);
        });
    });

    describe('unrelated tables', () => {
        it('returns no errors for tables with no mandatory-filter rules', async () => {
            const sql = `SELECT * FROM close_tasks WHERE period = '06-2026'`;
            const result = await validateMandatoryFilters(sql);
            expect(result.errors).toEqual([]);
        });
    });

    it('does not throw on an unparseable query — returns no errors and defers to validateSelectQuery', async () => {
        const result = await validateMandatoryFilters('NOT VALID SQL {{{');
        expect(result.errors).toEqual([]);
    });
});

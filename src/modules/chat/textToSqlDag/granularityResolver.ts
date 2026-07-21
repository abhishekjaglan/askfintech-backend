/**
 * granularityResolver — deterministic, zero-LLM keyword rule for MJE/CATM "counting grain".
 *
 * The dashboard REST API already treats this as first-class (`Granularity = 'header'|'line'|'batch'`
 * in `mje/mjeTypes.ts`, applied via `mjeRepository.entryCountExpr`/`mjeMatviewRepository.countCol`).
 * The text-to-SQL DAG's SQL-generation prompts previously relied entirely on prose domain knowledge
 * (`tableKnowledge.ts`, injected via `ResolvedTableContext.domainKnowledge`) for the model to infer
 * which counting mode applies — this gives it the same explicit, computed signal instead, so the
 * model never has to guess.
 */

export type Granularity = 'header' | 'batch' | 'line';

/** Tables where the header/batch/line counting-grain concept applies. */
const GRANULARITY_TABLES = new Set(['manual_journal_entries', 'catm_manual_journal_entries']);

const LINE_SIGNALS = ['line', 'lines', 'debit', 'debits', 'credit', 'credits'];
const BATCH_SIGNALS = ['batch', 'batches'];

/**
 * Resolve the active counting granularity for a given table from the raw user question.
 * Returns `undefined` for tables where the concept doesn't apply (ATR, close tasks, etc.) so
 * callers can skip injecting a granularity instruction for those.
 */
export function resolveGranularity(userQuery: string, tableName: string): Granularity | undefined {
    if (!GRANULARITY_TABLES.has(tableName)) {
        return undefined;
    }

    const normalized = userQuery.toLowerCase();
    if (BATCH_SIGNALS.some((signal) => normalized.includes(signal))) {
        return 'batch';
    }
    if (LINE_SIGNALS.some((signal) => normalized.includes(signal))) {
        return 'line';
    }
    return 'header';
}

/**
 * One short, unambiguous instruction line for the resolved granularity — appended on top of the
 * existing prose business rules already included in the SQL-generation prompt, not a replacement
 * for them.
 */
export function buildGranularityInstruction(tableName: string, granularity: Granularity): string {
    const isCatm = tableName === 'catm_manual_journal_entries';
    const headerColumn = isCatm ? 'je_header_id' : 'journal_entry_header_identifier';
    const batchColumn = isCatm ? 'batch_name' : 'journal_entry_batch_name';

    switch (granularity) {
        case 'line':
            return `NON-NEGOTIABLE for ${tableName}: active granularity is LINE — use COUNT(*) for entry counts, not COUNT(DISTINCT ...).`;
        case 'batch':
            return `NON-NEGOTIABLE for ${tableName}: active granularity is BATCH — use COUNT(DISTINCT ${batchColumn}) for entry counts.`;
        case 'header':
        default:
            return `NON-NEGOTIABLE for ${tableName}: active granularity is HEADER (default) — use COUNT(DISTINCT ${headerColumn}) for entry counts, never plain COUNT(*).`;
    }
}

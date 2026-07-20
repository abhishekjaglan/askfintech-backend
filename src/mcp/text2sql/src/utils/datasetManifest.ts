// ============================================================================
// DATASET MANIFEST — single source of truth for selectable "datasets" and the
// SQL execution allowlist.
//
// A "dataset" is a business-facing grouping of one or more physical tables
// (frontend picker options map 1:1 to entries here). Adding a new dataset
// requires ONE new entry in this array — nothing else needs to change for the
// dataset to become selectable, allowlisted, and (via schemaService's
// introspection fallback) minimally queryable.
// ============================================================================

export interface SupportingTableRef {
    /** Physical table name, e.g. "employee_hierarchy". */
    tableKey: string;
    /** SQL join condition, e.g. "UPPER(poster_id) = employee_hierarchy.quicklook_id". */
    joinHint: string;
    /** One-line description of when/why to use this table. */
    description: string;
}

export interface DatasetManifestEntry {
    key: string;
    displayName: string;
    description: string;
    /** Base fact table(s) this dataset is fundamentally about. */
    primaryTables: string[];
    /** Pre-aggregated materialized views that are also valid query targets for this dataset. */
    queryableViews?: string[];
    /** Lookup/sibling tables allowed as JOIN targets, never directly user-selectable. */
    supportingTables: SupportingTableRef[];
}

export const DATASET_MANIFEST: DatasetManifestEntry[] = [
    {
        key: "mje_ncr",
        displayName: "Manual Journal Entries (NCR)",
        description:
            "NCR Atleos manual journal entry lines — journal counts, dollar thresholds, user activity, regional breakdowns.",
        primaryTables: ["manual_journal_entries"],
        queryableViews: [
            "mv_mje_kpis_by_period",
            "mv_mje_region_breakdown",
            "mv_mje_region_entry_type",
            "mv_mje_entry_type_trends",
            "mv_mje_top_accounts",
            "mv_mje_dollar_threshold",
            "mv_mje_hfm_products",
            "mv_mje_departments",
            "mv_mje_user_activity",
            "mv_mje_region_day_heatmap",
            "mv_mje_cross_matrix",
            "mv_mje_user_company_trend",
            "mv_mje_filter_options",
        ],
        supportingTables: [
            {
                tableKey: "employee_hierarchy",
                joinHint: "UPPER(poster_id) = employee_hierarchy.quicklook_id",
                description: "Resolves poster_id to employee_name / manager_level_03 / hr_department.",
            },
            {
                tableKey: "journal_audit_actions",
                joinHint: "journal_audit_actions.batch_name = manual_journal_entries.journal_entry_batch_name",
                description: "Oracle audit trail per batch (CREATED/APPROVED/POSTED/REVERSED actions, user_id, action_date) — use for approver counts, who-approved/who-posted questions, or as a poster_id fallback via action='CREATED'.",
            },
            {
                tableKey: "ledger_region_map",
                joinHint: "manual_journal_entries.ledger_name = ledger_region_map.ledger_code",
                description: "Maps ledger_code to region. Usually NOT needed — manual_journal_entries.ledger_based_region already has this flattened; only join here for a reverse lookup (region name -> ledger codes) or to see ledger_set_name/ledger_type.",
            },
        ],
    },
    {
        key: "catm_mje",
        displayName: "Manual Journal Entries (CATM)",
        description:
            "CATM (CardTronics) Oracle ERP manual journal entry lines — journal counts, source/category breakdowns, user activity.",
        primaryTables: ["catm_manual_journal_entries"],
        supportingTables: [
            {
                tableKey: "employee_hierarchy",
                joinHint: "UPPER(poster_id) = employee_hierarchy.quicklook_id",
                description: "Resolves poster_id to employee_name / manager_level_03 / hr_department.",
            },
            {
                tableKey: "journal_audit_actions",
                joinHint: "journal_audit_actions.batch_name = catm_manual_journal_entries.batch_name",
                description: "Oracle audit trail per batch (CREATED/APPROVED/POSTED/REVERSED actions, user_id, action_date); source column includes 'CATM FCCS TB' rows. Use for approver counts or who-approved/who-posted questions.",
            },
        ],
    },
    {
        key: "arcs",
        displayName: "Account Reconciliation",
        description:
            "Account reconciliation status summaries and line-item detail (adjustments/explanations), unified across NCR and CATM.",
        primaryTables: ["account_reconciliations_atr2", "reconciliation_details_atr4"],
        supportingTables: [
            {
                tableKey: "atr_fx_rates",
                joinHint: "atr_fx_rates.period_year_month = <table>.period_year_month AND UPPER(atr_fx_rates.from_currency) = UPPER(<table>.source_system_balance_functional_currency) AND UPPER(atr_fx_rates.to_currency) = 'USD'",
                description: "Period + currency-pair FX rates. Needed to convert CATM rows' functional-currency amount to USD (NCR rows already have a reporting/USD amount directly).",
            },
            {
                tableKey: "atr_key_callout_snapshots",
                joinHint: "No direct join key to atr2/atr4 — queried independently by snapshot_date/created_by_user_id/snapshot_type for historical key-callout trend or audit questions.",
                description: "Point-in-time saved snapshots of key-callout dashboard views (filters + payload JSONB, current_period vs comparison_period). Use for 'what did key callouts look like on/around date X' or snapshot-history questions.",
            },
        ],
    },
    {
        key: "close_tasks",
        displayName: "Month-End Close",
        description: "Month-end financial close tasks — status, timing, on-time/late tracking.",
        primaryTables: ["close_tasks"],
        supportingTables: [],
    },
];

/** Union of every primary table, queryable view, and supporting table across all datasets — the SQL execution allowlist. */
export function getAllowedTableNames(): Set<string> {
    const names = new Set<string>();
    for (const entry of DATASET_MANIFEST) {
        for (const t of entry.primaryTables) names.add(t);
        for (const v of entry.queryableViews ?? []) names.add(v);
        for (const s of entry.supportingTables) names.add(s.tableKey);
    }
    return names;
}

/** Supporting tables whitelisted as JOIN targets for a given primary table. */
export function getSupportingTablesFor(primaryTableName: string): SupportingTableRef[] {
    const entry = DATASET_MANIFEST.find((e) => e.primaryTables.includes(primaryTableName));
    return entry?.supportingTables ?? [];
}

/** Look up a dataset entry by its picker key (e.g. "mje_ncr"). */
export function getDatasetByKey(key: string): DatasetManifestEntry | undefined {
    return DATASET_MANIFEST.find((e) => e.key === key);
}

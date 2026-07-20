import { executeQuery } from "../utils/postgres.js";
import type {
    TableRegistryEntry,
    ColumnMetadata,
    ListTablesResponse,
    ListDatasetsResponse,
    GetSchemaResponse,
    GetDistinctValuesResponse,
} from "../types/types.js";
import { TABLE_REGISTRY } from "../utils/schemaRegistry.js";
import { DATASET_MANIFEST, getAllowedTableNames, getSupportingTablesFor } from "../utils/datasetManifest.js";

// In-process cache for introspected (non-hand-curated) column lists. Schema only
// changes on deploy, so a never-expiring cache for the process lifetime is fine.
const introspectionCache = new Map<string, ColumnMetadata[]>();

// ============================================================================
// PUBLIC API
// ============================================================================

export class SchemaService {
    /**
     * List all registered tables with summaries.
     */
    async listTables(): Promise<ListTablesResponse> {
        const tables = [];
        for (const [, entry] of TABLE_REGISTRY) {
            // Get approximate row count from pg stats
            let approximateRows = 0;
            try {
                const result = await executeQuery(
                    `SELECT n_live_tup FROM pg_stat_user_tables WHERE relname = $1`,
                    [entry.name]
                );
                if (result.rows[0]) {
                    approximateRows = parseInt(result.rows[0].n_live_tup, 10) || 0;
                }
            } catch {
                // Fallback if stats unavailable
            }

            tables.push({
                name: entry.name,
                description: entry.description,
                approximateRows,
                primaryDimensions: entry.primaryDimensions,
            });
        }
        return { tables };
    }

    /**
     * List selectable datasets (frontend picker options) from the dataset manifest —
     * the single source of truth for which main tables/views exist.
     */
    listDatasets(): ListDatasetsResponse {
        return {
            datasets: DATASET_MANIFEST.map((entry) => ({
                key: entry.key,
                displayName: entry.displayName,
                description: entry.description,
                primaryTables: entry.primaryTables,
                supportingTables: entry.supportingTables.map((s) => s.tableKey),
            })),
        };
    }

    /**
     * Get full schema for a table including sample rows.
     *
     * Tables with a hand-curated `TABLE_REGISTRY` entry use it as the primary
     * column list (rich business descriptions), PLUS any other real columns the
     * table actually has that aren't hand-curated yet — appended as bare
     * name/type entries so a legitimate ad-hoc question is never blocked just
     * because the dashboard-curated subset didn't happen to include a column
     * (e.g. a raw GL account or approval-status field). Tables with no curated
     * entry at all (allowlisted via the dataset manifest only) fall back to
     * live introspection entirely — this is what lets a new table become
     * minimally queryable with zero hand-typed column lists.
     */
    async getSchema(tableName: string): Promise<GetSchemaResponse> {
        const entry = TABLE_REGISTRY.get(tableName);
        const relatedTables = getSupportingTablesFor(tableName).map(
            (r) => `${r.tableKey} (JOIN ON ${r.joinHint}) — ${r.description}`
        );

        if (!entry) {
            if (!getAllowedTableNames().has(tableName)) {
                throw new Error(
                    `Table '${tableName}' not found. Available tables: ${Array.from(getAllowedTableNames()).join(", ")}`
                );
            }
            // Allowlisted but not yet hand-curated — introspect structure live.
            const columns = await this.introspectColumns(tableName);
            const sampleRows = await this.fetchSampleRows(tableName);
            return {
                table: tableName,
                description: "(No curated description yet — column list auto-discovered from the database schema.)",
                columns,
                sampleRows,
                relatedTables,
            };
        }

        const sampleRows = await this.fetchSampleRows(tableName);
        const columns = [...entry.columns, ...(await this.uncuratedColumns(tableName, entry.columns))];
        return {
            table: entry.name,
            description: entry.description,
            columns,
            sampleRows,
            relatedTables,
        };
    }

    /**
     * Real columns on the table that aren't in the curated list — bare
     * name/type/nullable, no business description. Lets the LLM at least know
     * a column exists (and reference it) even when nobody has hand-curated it
     * yet, instead of it being permanently invisible.
     */
    private async uncuratedColumns(tableName: string, curated: ColumnMetadata[]): Promise<ColumnMetadata[]> {
        const curatedNames = new Set(curated.map((c) => c.name));
        const all = await this.introspectColumns(tableName);
        return all
            .filter((c) => !curatedNames.has(c.name))
            .map((c) => ({ ...c, description: "(uncurated — verify meaning/usage before relying on it)" }));
    }

    /**
     * Live column introspection for tables without a hand-curated registry entry.
     * Cached for the process lifetime since schema only changes on deploy.
     */
    private async introspectColumns(tableName: string): Promise<ColumnMetadata[]> {
        const cached = introspectionCache.get(tableName);
        if (cached) return cached;

        const result = await executeQuery(
            `SELECT column_name, data_type, is_nullable
             FROM information_schema.columns
             WHERE table_name = $1
             ORDER BY ordinal_position`,
            [tableName]
        );

        const columns: ColumnMetadata[] = result.rows.map((row) => ({
            name: row.column_name,
            dataType: row.data_type,
            nullable: row.is_nullable === "YES",
            description: "",
        }));

        introspectionCache.set(tableName, columns);
        return columns;
    }

    private async fetchSampleRows(tableName: string): Promise<Record<string, any>[]> {
        try {
            const result = await executeQuery(`SELECT * FROM ${tableName} LIMIT 3`);
            return result.rows;
        } catch {
            // If the table/view doesn't exist yet, just return empty samples.
            return [];
        }
    }

    /**
     * Get distinct values for a column (validates against the registry or, for
     * not-yet-curated allowlisted tables, against introspected columns).
     */
    async getDistinctValues(tableName: string, columnName: string, limit: number = 25): Promise<GetDistinctValuesResponse> {
        const entry = TABLE_REGISTRY.get(tableName);
        let columns: ColumnMetadata[];
        if (entry) {
            columns = entry.columns;
        } else if (getAllowedTableNames().has(tableName)) {
            columns = await this.introspectColumns(tableName);
        } else {
            throw new Error(`Table '${tableName}' not found. Available: ${Array.from(getAllowedTableNames()).join(", ")}`);
        }

        // Validate column exists
        const validColumn = columns.find((c) => c.name === columnName);
        if (!validColumn) {
            // Suggest similar column names for better LLM recovery
            const similar = columns
                .filter((c) => c.name.includes(columnName.replace(/_/g, "").substring(0, 6)) ||
                    columnName.split("_").some((part) => part.length > 3 && c.name.includes(part)))
                .map((c) => `${c.name} (${c.description?.split(".")[0] || c.dataType})`);
            const suggestion = similar.length > 0
                ? ` Did you mean: ${similar.join(", ")}?`
                : "";
            throw new Error(
                `Column '${columnName}' not found in '${tableName}'.${suggestion} Available columns: ${columns.map((c) => c.name).join(", ")}`
            );
        }

        const cappedLimit = Math.min(Math.max(limit, 1), 50);

        const result = await executeQuery(
            `SELECT "${columnName}" as value, COUNT(*) as frequency FROM "${tableName}" GROUP BY "${columnName}" ORDER BY COUNT(*) DESC LIMIT $1`,
            [cappedLimit]
        );

        return {
            table: tableName,
            column: columnName,
            values: result.rows.map((row) => ({
                value: row.value,
                frequency: parseInt(row.frequency, 10),
            })),
            totalDistinct: result.rows.length,
        };
    }

    /**
     * Check if a table name is queryable — either hand-curated in the registry or
     * allowlisted via the dataset manifest (introspection fallback applies).
     */
    isValidTable(tableName: string): boolean {
        return TABLE_REGISTRY.has(tableName) || getAllowedTableNames().has(tableName);
    }

    /**
     * Get the registry entry (used by domainKnowledgeService).
     */
    getRegistryEntry(tableName: string): TableRegistryEntry | undefined {
        return TABLE_REGISTRY.get(tableName);
    }
}
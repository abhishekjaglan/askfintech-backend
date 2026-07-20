import { executeQuery } from "../utils/postgres.js";
import type {
    TableRegistryEntry,
    ColumnMetadata,
    ListTablesResponse,
    GetSchemaResponse,
    GetDistinctValuesResponse,
} from "../types/types.js";
import { TABLE_REGISTRY } from "../utils/schemaRegistry.js";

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
     * Get full schema for a table including sample rows.
     */
    async getSchema(tableName: string): Promise<GetSchemaResponse> {
        const entry = TABLE_REGISTRY.get(tableName);
        if (!entry) {
            throw new Error(
                `Table '${tableName}' not found. Available tables: ${Array.from(TABLE_REGISTRY.keys()).join(", ")}`
            );
        }

        // Fetch 3 sample rows
        let sampleRows: Record<string, any>[] = [];
        try {
            const result = await executeQuery(`SELECT * FROM ${tableName} LIMIT 3`);
            sampleRows = result.rows;
        } catch {
            // If table doesn't exist yet, just return empty samples
        }

        // Related tables
        const relatedTables: string[] = [];
        if (tableName === "manual_journal_entries") {
            relatedTables.push("employee_hierarchy (JOIN on poster_id = quicklook_id for user hierarchy data)");
        }

        return {
            table: entry.name,
            description: entry.description,
            columns: entry.columns,
            sampleRows,
            relatedTables,
        };
    }

    /**
     * Get distinct values for a column (validates against allowlist first).
     */
    async getDistinctValues(tableName: string, columnName: string, limit: number = 25): Promise<GetDistinctValuesResponse> {
        const entry = TABLE_REGISTRY.get(tableName);
        if (!entry) {
            throw new Error(`Table '${tableName}' not found. Available: ${Array.from(TABLE_REGISTRY.keys()).join(", ")}`);
        }

        // Validate column exists in registry
        const validColumn = entry.columns.find((c) => c.name === columnName);
        if (!validColumn) {
            // Suggest similar column names for better LLM recovery
            const similar = entry.columns
                .filter((c) => c.name.includes(columnName.replace(/_/g, "").substring(0, 6)) ||
                    columnName.split("_").some((part) => part.length > 3 && c.name.includes(part)))
                .map((c) => `${c.name} (${c.description?.split(".")[0] || c.dataType})`);
            const suggestion = similar.length > 0
                ? ` Did you mean: ${similar.join(", ")}?`
                : "";
            throw new Error(
                `Column '${columnName}' not found in '${tableName}'.${suggestion} Available columns: ${entry.columns.map((c) => c.name).join(", ")}`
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
     * Check if a table name is in the registry (for external validation).
     */
    isValidTable(tableName: string): boolean {
        return TABLE_REGISTRY.has(tableName);
    }

    /**
     * Get the registry entry (used by domainKnowledgeService).
     */
    getRegistryEntry(tableName: string): TableRegistryEntry | undefined {
        return TABLE_REGISTRY.get(tableName);
    }
}
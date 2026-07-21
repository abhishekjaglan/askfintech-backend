import { executeQuery } from "../utils/postgres.js";
import {
    quickValidateSelectOnly,
    validateSelectQuery,
    estimateQueryComplexity,
    validateMandatoryFilters,
} from "../utils/sqlValidator.js";
import type { ValidateQueryResponse, ExecuteQueryResponse } from "../types/types.js";

const MAX_ROWS = 200;
const MAX_TIMEOUT_MS = 60000;

export class QueryService {
    /**
     * Validate SQL without executing.
     * `allowedTables`, if provided, scopes the table-reference check to exactly the
     * tables relevant to the current run; omitted, it falls back to the full
     * dataset-manifest allowlist (see sqlValidator.validateSelectQuery).
     */
    async validate(sql: string, allowedTables?: string[]): Promise<ValidateQueryResponse> {
        // Quick pre-check
        if (!quickValidateSelectOnly(sql)) {
            return {
                isValid: false,
                errors: ["Only SELECT statements are allowed. The query contains prohibited keywords (INSERT, UPDATE, DELETE, DROP, etc.)."],
                warnings: [],
                complexity: null,
            };
        }

        // Full AST validation (includes the table-reference allowlist check)
        const allowedSet = allowedTables ? new Set(allowedTables) : undefined;
        const result = await validateSelectQuery(sql, allowedSet);

        // Mandatory-filter + trap-column checks (ledger_type/is_reversal/source, seven_segment_fml)
        // run only once the base AST validation already passed — no point flagging a missing
        // filter on SQL that isn't even valid yet. Errors merge into the same response so the
        // DAG executor's existing repair loop (which feeds `errors` back to the model as
        // `lastError`) picks these up automatically with zero executor changes.
        const mandatoryFilterErrors = result.isValid ? (await validateMandatoryFilters(sql)).errors : [];
        const isValid = result.isValid && mandatoryFilterErrors.length === 0;

        // Complexity scoring is TELEMETRY ONLY — logged in the response for the
        // caller to record, never turned into "you should decompose this" guidance.
        // A high score alone must never block or discourage execution; only the
        // errors above (dangerous functions, disallowed tables, non-SELECT, multiple
        // statements, missing mandatory filters) are hard gates.
        const complexity = isValid ? estimateQueryComplexity(sql) : null;

        return {
            isValid,
            errors: [...result.errors, ...mandatoryFilterErrors],
            warnings: result.warnings,
            complexity,
        };
    }

    /**
     * Validate AND execute SQL. Returns rows as JSON.
     */
    async execute(sql: string, timeoutMs?: number, allowedTables?: string[]): Promise<ExecuteQueryResponse> {
        const startTime = Date.now();
        const timeout = Math.min(timeoutMs || 30000, MAX_TIMEOUT_MS);

        // Validate first
        const validation = await this.validate(sql, allowedTables);
        if (!validation.isValid) {
            return {
                success: false,
                error: `Validation failed: ${validation.errors.join("; ")}`,
                suggestion: "Fix the issues listed above and try again. Use text2sql_validate_query to pre-check.",
            };
        }

        // Execute
        try {
            const result = await executeQuery(sql, [], timeout);
            const truncated = result.rowCount > MAX_ROWS;
            const rows = truncated ? result.rows.slice(0, MAX_ROWS) : result.rows;

            return {
                success: true,
                columns: result.fields.map((f) => f.name),
                rows,
                rowCount: result.rowCount,
                truncated,
                executionTimeMs: Date.now() - startTime,
            };
        } catch (error: any) {
            return {
                success: false,
                error: error.message,
                suggestion: this.getSuggestion(error.message),
            };
        }
    }

    private getSuggestion(errorMsg: string): string {
        if (errorMsg.includes("timeout")) {
            return "Query timed out. Try: add LIMIT, narrow date range, or use a simpler GROUP BY.";
        }
        if (errorMsg.includes("Column not found")) {
            return "Check column names using text2sql_get_schema.";
        }
        if (errorMsg.includes("Table not found") || errorMsg.includes("not in the allowed dataset registry")) {
            return "Check available tables using text2sql_list_tables.";
        }
        return "Review the error and adjust the query. Use text2sql_get_schema to verify column/table names.";
    }
}

import { executeQuery } from "../utils/postgres.js";
import {
    quickValidateSelectOnly,
    validateSelectQuery,
    estimateQueryComplexity,
} from "../utils/sqlValidator.js";
import type { ValidateQueryResponse, ExecuteQueryResponse } from "../types/types.js";

const MAX_ROWS = 200;
const MAX_TIMEOUT_MS = 60000;

export class QueryService {
    /**
     * Validate SQL without executing.
     */
    async validate(sql: string): Promise<ValidateQueryResponse> {
        // Quick pre-check
        if (!quickValidateSelectOnly(sql)) {
            return {
                isValid: false,
                errors: ["Only SELECT statements are allowed. The query contains prohibited keywords (INSERT, UPDATE, DELETE, DROP, etc.)."],
                warnings: [],
                complexity: null,
            };
        }

        // Full AST validation
        const result = await validateSelectQuery(sql);

        // Complexity scoring (only if valid)
        let complexity = null;
        if (result.isValid) {
            complexity = estimateQueryComplexity(sql);

            if (complexity.score >= 9) {
                result.warnings.push(
                    `High query complexity (${complexity.score}/10). DECOMPOSE_RECOMMENDED: split into smaller SQL queries when possible (schema/discovery -> grouped aggregate -> follow-up drill-down).`
                );
            }
        }

        return {
            isValid: result.isValid,
            errors: result.errors,
            warnings: result.warnings,
            complexity,
        };
    }

    /**
     * Validate AND execute SQL. Returns rows as JSON.
     */
    async execute(sql: string, timeoutMs?: number): Promise<ExecuteQueryResponse> {
        const startTime = Date.now();
        const timeout = Math.min(timeoutMs || 30000, MAX_TIMEOUT_MS);

        // Validate first
        const validation = await this.validate(sql);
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
        if (errorMsg.includes("DECOMPOSE_REQUIRED") || errorMsg.includes("complexity too high")) {
            return "Use decomposition: 1) query distinct periods/dimensions, 2) run one aggregate objective per query, 3) run targeted follow-up queries for gaps/exceptions.";
        }
        if (errorMsg.includes("Column not found")) {
            return "Check column names using text2sql_get_schema.";
        }
        if (errorMsg.includes("Table not found")) {
            return "Check available tables using text2sql_list_tables.";
        }
        return "Review the error and adjust the query. Use text2sql_get_schema to verify column/table names.";
    }
}

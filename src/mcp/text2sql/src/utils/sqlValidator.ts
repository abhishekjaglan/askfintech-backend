import { parse } from "pgsql-parser";
import type { ComplexityResult, ValidationResult } from "../types/types.js";
import { DANGEROUS_FUNCTIONS, DML_PATTERNS } from "./constats.js";

/**
 * Quick regex pre-check: is this even a SELECT/WITH statement?
 */
export function quickValidateSelectOnly(sql: string): boolean {
    const trimmed = sql.trim().toUpperCase();
    if (!trimmed.startsWith("SELECT") && !trimmed.startsWith("WITH")) {
        return false;
    }
    for (const pattern of DML_PATTERNS) {
        if (pattern.test(sql)) {
            return false;
        }
    }
    return true;
}

/**
 * Full AST-based validation using pgsql-parser.
 * Checks: only SELECT at root, no dangerous functions, no multiple statements.
 * 
 * pgsql-parser v17+ returns: { version, stmts: [{ stmt: { SelectStmt: ... } }] }
 */
export async function validateSelectQuery(sql: string): Promise<ValidationResult> {
    const errors: string[] = [];
    const warnings: string[] = [];

    try {
        const result = await parse(sql);

        // v17+ returns { version, stmts: [...] }
        const stmts = Array.isArray(result) ? result : (result as any).stmts;

        if (!stmts || stmts.length === 0) {
            errors.push("Failed to parse SQL — empty AST");
            return { isValid: false, errors, warnings };
        }

        // Must be a single statement
        if (stmts.length > 1) {
            errors.push("Multiple statements not allowed. Submit one query at a time.");
            return { isValid: false, errors, warnings };
        }

        const stmtNode = stmts[0]!;

        // v17+ format: { stmt: { SelectStmt: ... } }
        // Legacy format: { RawStmt: { stmt: { SelectStmt: ... } } }
        const innerStmt = stmtNode.RawStmt?.stmt ?? stmtNode.stmt;

        if (!innerStmt?.SelectStmt) {
            errors.push("Only SELECT statements are allowed. Found a different statement type.");
            return { isValid: false, errors, warnings };
        }

        // Recursively check for dangerous functions
        const dangerousFound = findDangerousFunctions(stmtNode);
        if (dangerousFound.length > 0) {
            errors.push(`Blocked dangerous function(s): ${dangerousFound.join(", ")}`);
        }

        // Check for SELECT *
        const selectStmt = innerStmt.SelectStmt;
        if (selectStmt.targetList) {
            for (const target of selectStmt.targetList) {
                if (target.ResTarget?.val?.ColumnRef?.fields?.[0]?.A_Star) {
                    warnings.push("SELECT * may return more columns than needed. Consider selecting specific columns.");
                }
            }
        }

    } catch (parseError: any) {
        errors.push(`SQL parse error: ${parseError.message}`);
    }

    return {
        isValid: errors.length === 0,
        errors,
        warnings,
    };
}

/**
 * Recursively walk the AST looking for dangerous function calls.
 */
function findDangerousFunctions(node: any, found: string[] = []): string[] {
    if (!node || typeof node !== "object") return found;

    if (node.FuncCall?.funcname) {
        const funcName = node.FuncCall.funcname
            .map((n: any) => n.String?.sval || n.str || "")
            .join(".")
            .toLowerCase();
        if (DANGEROUS_FUNCTIONS.has(funcName)) {
            found.push(funcName);
        }
    }

    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const item of value) {
                findDangerousFunctions(item, found);
            }
        } else if (typeof value === "object" && value !== null) {
            findDangerousFunctions(value, found);
        }
    }

    return found;
}

/**
 * Score query complexity (1-10). Higher = more complex.
 * ReAct agent can use this to decide whether to simplify.
 */
export function estimateQueryComplexity(sql: string): ComplexityResult {
    let score = 1;
    const reasons: string[] = [];
    const upper = sql.toUpperCase();

    // JOINs
    const joinMatches = upper.match(/\bJOIN\b/g);
    if (joinMatches) {
        score += joinMatches.length;
        reasons.push(`${joinMatches.length} JOIN(s)`);
    }

    // GROUP BY
    if (/\bGROUP\s+BY\b/i.test(sql)) {
        score += 2;
        reasons.push("GROUP BY aggregation");
    }

    // Subqueries
    const subqueryMatches = sql.match(/\(\s*SELECT\b/gi);
    if (subqueryMatches) {
        score += subqueryMatches.length * 2;
        reasons.push(`${subqueryMatches.length} subquery(ies)`);
    }

    // CTEs (WITH ... AS)
    if (/\bWITH\b/i.test(sql) && /\bAS\s*\(/i.test(sql)) {
        score += 2;
        reasons.push("CTE (WITH clause)");
    }

    // Window functions
    if (/\bOVER\s*\(/i.test(sql)) {
        score += 2;
        reasons.push("Window function");
    }

    // DISTINCT
    if (/\bDISTINCT\b/i.test(sql)) {
        score += 1;
        reasons.push("DISTINCT");
    }

    // Leading wildcard LIKE
    if (/LIKE\s+'%/i.test(sql)) {
        score += 2;
        reasons.push("Leading wildcard LIKE (no index usage)");
    }

    score = Math.min(score, 10);

    let recommendation: string;
    if (score <= 3) recommendation = "Simple query, should execute quickly.";
    else if (score <= 6) recommendation = "Moderate complexity, acceptable.";
    else if (score <= 8) recommendation = "Complex query. Consider breaking into simpler steps.";
    else recommendation = "Very complex. Strongly recommend decomposing into multiple simpler queries.";

    return { score, reasons, recommendation };
}
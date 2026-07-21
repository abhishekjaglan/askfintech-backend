import { parse } from "pgsql-parser";
import type { ComplexityResult, ValidationResult } from "../types/types.js";
import { DANGEROUS_FUNCTIONS, DML_PATTERNS } from "./constats.js";
import { getAllowedTableNames } from "./datasetManifest.js";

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
 * Checks: only SELECT at root, no dangerous functions, no multiple statements,
 * and every referenced table is within the allowed set (defaults to the full
 * dataset-manifest allowlist if the caller doesn't scope it to a specific run).
 *
 * pgsql-parser v17+ returns: { version, stmts: [{ stmt: { SelectStmt: ... } }] }
 */
export async function validateSelectQuery(sql: string, allowedTables?: Set<string>): Promise<ValidationResult> {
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

        // Every referenced table must be in the allowlist (defense in depth — restricts
        // generated SQL to known datasets, not just whatever the LLM's parametric
        // memory guesses at, e.g. an internal auth table).
        const allowed = allowedTables ?? getAllowedTableNames();
        const referencedTables = findReferencedTables(stmtNode);
        const disallowed = referencedTables.filter((t) => !allowed.has(t));
        if (disallowed.length > 0) {
            errors.push(
                `Table(s) not in the allowed dataset registry: ${disallowed.join(", ")}. Available: ${Array.from(allowed).join(", ")}`
            );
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
 * Recursively walk the AST collecting every table name referenced via FROM/JOIN
 * (pg_query represents these as RangeVar nodes). CTE names (WITH x AS (...)) are
 * collected separately and excluded below — a CTE reference in the outer query
 * parses as an indistinguishable RangeVar, but it's a query-local alias, never a
 * real external table, so it must never be checked against the allowlist.
 */
function findReferencedTables(node: any): string[] {
    const rangeVarNames = new Set<string>();
    const cteNames = new Set<string>();
    collectRangeVarsAndCtes(node, rangeVarNames, cteNames);
    return Array.from(rangeVarNames).filter((name) => !cteNames.has(name));
}

function collectRangeVarsAndCtes(node: any, rangeVarNames: Set<string>, cteNames: Set<string>): void {
    if (!node || typeof node !== "object") return;

    if (node.RangeVar?.relname) {
        rangeVarNames.add(node.RangeVar.relname);
    }
    if (node.CommonTableExpr?.ctename) {
        cteNames.add(node.CommonTableExpr.ctename);
    }

    for (const value of Object.values(node)) {
        if (Array.isArray(value)) {
            for (const item of value) {
                collectRangeVarsAndCtes(item, rangeVarNames, cteNames);
            }
        } else if (typeof value === "object" && value !== null) {
            collectRangeVarsAndCtes(value, rangeVarNames, cteNames);
        }
    }
}

/**
 * Score query complexity (1-10). Higher = more complex. This is TELEMETRY only —
 * it must never be surfaced to the LLM as an instruction to decompose/simplify,
 * since that previously caused the agent to self-censor and replan on ordinary
 * multi-join business queries. Callers should log the score, not relay the
 * recommendation text as tool output.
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

    // Neutral, factual only — no decomposition/simplification instructions here.
    let recommendation: string;
    if (score <= 3) recommendation = "Low complexity.";
    else if (score <= 6) recommendation = "Moderate complexity.";
    else if (score <= 8) recommendation = "High complexity.";
    else recommendation = "Very high complexity.";

    return { score, reasons, recommendation };
}

export interface MandatoryFilterResult {
    errors: string[];
}

/**
 * Deterministic mandatory-filter + trap-column checks for known financial tables — the single
 * biggest lever for reliable SQL output, converting "the LLM usually remembers the filter" into
 * "the query is mechanically rejected and repaired if it doesn't". This is a pragmatic
 * regex-on-SQL-text check scoped by AST-detected referenced tables, consistent with this file's
 * existing `estimateQueryComplexity` regex style — not a full WHERE-clause semantic analysis.
 * Materialized views (`mv_*`) are skipped since they already bake these filters in.
 */
export async function validateMandatoryFilters(sql: string): Promise<MandatoryFilterResult> {
    const errors: string[] = [];

    let referencedTables: string[];
    try {
        const result = await parse(sql);
        const stmts = Array.isArray(result) ? result : (result as any).stmts;
        const stmtNode = stmts?.[0];
        if (!stmtNode) {
            return { errors };
        }
        referencedTables = findReferencedTables(stmtNode);
    } catch {
        // Parse errors are already surfaced by validateSelectQuery; don't double-report here.
        return { errors };
    }

    const baseTables = new Set(referencedTables.filter((t) => !t.startsWith("mv_")));

    if (baseTables.has("manual_journal_entries")) {
        if (!/ledger_type/i.test(sql)) {
            errors.push(
                "Missing mandatory filter on manual_journal_entries: ledger_type IN ('Primary Ledger', 'ATM Consol Hybrid')."
            );
        }
        if (!/is_reversal/i.test(sql)) {
            errors.push(
                "Missing mandatory filter on manual_journal_entries: exclude reversals, e.g. (is_reversal = false OR is_reversal IS NULL)."
            );
        }
        if (/seven_segment_fml/i.test(sql)) {
            errors.push(
                "manual_journal_entries.seven_segment_fml is always NULL — never select or filter on it; build the FML by concatenating the segment code columns instead."
            );
        }
    }

    if (baseTables.has("catm_manual_journal_entries")) {
        if (!/is_reversal/i.test(sql)) {
            errors.push(
                "Missing mandatory filter on catm_manual_journal_entries: exclude reversals, e.g. (is_reversal = false OR is_reversal IS NULL)."
            );
        }
    }

    if (baseTables.has("account_reconciliations_atr2") || baseTables.has("reconciliation_details_atr4")) {
        if (!/\bsource\b/i.test(sql)) {
            errors.push(
                "Missing mandatory filter: ATR queries should filter source = 'NCR' or 'CATM' when comparing sources."
            );
        }
    }

    return { errors };
}
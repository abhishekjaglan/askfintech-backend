/**
 * SQL Validator
 * Validates generated SQL queries for safety using AST parsing
 * Defense layer to prevent malicious SQL execution
 * 
 * OOP-based singleton pattern
 */

// @ts-ignore - pgsql-parser doesn't have proper types
import { parse } from 'pgsql-parser';
import { logger } from '../../../shared/utils/logger.js';

// Type definitions for pgsql-parser AST
interface ParsedStatement {
    stmt: Record<string, any>;
}

interface ParsedAST {
    stmts: ParsedStatement[];
}

export interface ValidationResult {
    isValid: boolean;
    errors: string[];
    warnings: string[];
}

export interface ComplexityResult {
    score: number;
    reasons: string[];
}

/**
 * SQL Validator Service
 * 
 * Validates SQL queries for safety using AST parsing.
 * Ensures only SELECT statements are executed and blocks dangerous operations.
 */
export class SqlValidatorService {
    /**
     * List of PostgreSQL functions that are dangerous and should not be allowed
     * These can cause side effects, read files, or disrupt the database
     */
    private readonly dangerousFunctions: string[] = [
        // Timing/DoS attacks
        'pg_sleep',
        'pg_sleep_for',
        'pg_sleep_until',
        
        // Process control
        'pg_terminate_backend',
        'pg_cancel_backend',
        'pg_reload_conf',
        
        // File system access
        'pg_read_file',
        'pg_read_binary_file',
        'pg_ls_dir',
        'pg_ls_logdir',
        'pg_ls_waldir',
        'pg_stat_file',
        
        // Large object operations (file I/O)
        'lo_import',
        'lo_export',
        'lo_create',
        'lo_unlink',
        
        // Advisory locks (can cause hangs)
        'pg_advisory_lock',
        'pg_advisory_lock_shared',
        'pg_try_advisory_lock',
        
        // Sequence manipulation
        'setval',
        'nextval', // Allow in read context but warn
        
        // Notification (can be abused)
        'pg_notify',
        
        // Copy operations
        'pg_copy_physical_replication_slot',
        'pg_copy_logical_replication_slot',
        
        // Extension management
        'pg_extension_config_dump',
    ];

    /**
     * Dangerous function patterns (case-insensitive regex)
     */
    private readonly dangerousPatterns: RegExp[] = [
        /\bcopy\s+.*\s+to\b/i,           // COPY TO file
        /\bcopy\s+.*\s+from\b/i,         // COPY FROM file
        /\\copy/i,                        // psql \copy
        /\binto\s+outfile\b/i,           // MySQL-style file write
        /\binto\s+dumpfile\b/i,          // MySQL-style dump
    ];

    /**
     * Main validation function - validates SQL query for safety
     * Note: pgsql-parser's parse() returns a Promise
     */
    public async validateSelectQuery(sql: string): Promise<ValidationResult> {
        const result: ValidationResult = {
            isValid: true,
            errors: [],
            warnings: []
        };

        // Trim and basic validation
        const trimmedSql = sql.trim();
        if (!trimmedSql) {
            result.isValid = false;
            result.errors.push('Empty SQL query');
            return result;
        }

        // Check for dangerous patterns first (before parsing)
        for (const pattern of this.dangerousPatterns) {
            if (pattern.test(trimmedSql)) {
                result.isValid = false;
                result.errors.push(`Dangerous pattern detected: ${pattern.source}`);
                return result;
            }
        }

        // Check for multiple statements (semicolon followed by more SQL)
        const statementCount = (trimmedSql.match(/;/g) || []).length;
        const endsWithSemicolon = trimmedSql.endsWith(';');
        
        // Allow single trailing semicolon, reject multiple statements
        if (statementCount > 1 || (statementCount === 1 && !endsWithSemicolon)) {
            result.isValid = false;
            result.errors.push('Multiple SQL statements not allowed. Only single SELECT queries permitted.');
            return result;
        }

        try {
            // Parse SQL into AST (pgsql-parser returns a Promise)
            const ast = await parse(trimmedSql) as ParsedAST;

            if (!ast || !ast.stmts || ast.stmts.length === 0) {
                result.isValid = false;
                result.errors.push('Failed to parse SQL query');
                return result;
            }

            // Check each statement
            for (const statement of ast.stmts) {
                if (!statement.stmt) {
                    continue;
                }

                // Check root statement type
                const stmtType = Object.keys(statement.stmt)[0] || 'Unknown';
                
                if (stmtType === 'SelectStmt') {
                    // Valid SELECT statement - validate its contents
                    this.validateSelectStatement(statement.stmt.SelectStmt, result);
                } else {
                    // Not a SELECT statement - reject
                    result.isValid = false;
                    result.errors.push(`Only SELECT statements allowed. Found: ${this.formatStatementType(stmtType)}`);
                }
            }

            // Additional multi-statement check at AST level
            if (ast.stmts.length > 1) {
                result.isValid = false;
                result.errors.push('Multiple SQL statements not allowed');
            }

        } catch (error: any) {
            result.isValid = false;
            result.errors.push(`SQL syntax error: ${error.message}`);
            logger.warn('SQL parsing failed:', error.message);
        }

        return result;
    }

    /**
     * Validate the contents of a SELECT statement recursively
     */
    private validateSelectStatement(selectStmt: any, result: ValidationResult): void {
        if (!selectStmt) return;

        // Check for CTEs (WITH clause)
        if (selectStmt.withClause && selectStmt.withClause.ctes) {
            for (const cte of selectStmt.withClause.ctes) {
                if (cte.CommonTableExpr) {
                    const cteName = cte.CommonTableExpr.ctename;
                    const cteQuery = cte.CommonTableExpr.ctequery;
                    
                    if (cteQuery && cteQuery.SelectStmt) {
                        // Recursively validate CTE SELECT
                        this.validateSelectStatement(cteQuery.SelectStmt, result);
                    } else if (cteQuery) {
                        // CTE contains non-SELECT - dangerous!
                        const cteType = Object.keys(cteQuery)[0] || 'Unknown';
                        result.isValid = false;
                        result.errors.push(`CTE "${cteName}" contains ${this.formatStatementType(cteType)} - only SELECT allowed in CTEs`);
                    }
                }
            }
        }

        // Check target list (SELECT columns) for dangerous functions
        if (selectStmt.targetList) {
            for (const target of selectStmt.targetList) {
                this.checkNodeForDangerousFunctions(target, result);
            }
        }

        // Check FROM clause for subqueries
        if (selectStmt.fromClause) {
            for (const fromItem of selectStmt.fromClause) {
                this.checkFromClause(fromItem, result);
            }
        }

        // Check WHERE clause for dangerous functions
        if (selectStmt.whereClause) {
            this.checkNodeForDangerousFunctions(selectStmt.whereClause, result);
        }

        // Check HAVING clause
        if (selectStmt.havingClause) {
            this.checkNodeForDangerousFunctions(selectStmt.havingClause, result);
        }

        // Check for UNION/INTERSECT/EXCEPT - validate each branch
        if (selectStmt.larg) {
            this.validateSelectStatement(selectStmt.larg, result);
        }
        if (selectStmt.rarg) {
            this.validateSelectStatement(selectStmt.rarg, result);
        }

        // Check for SELECT * (warn but allow)
        if (selectStmt.targetList) {
            const hasSelectAll = selectStmt.targetList.some((t: any) => 
                t.ResTarget && t.ResTarget.val && t.ResTarget.val.ColumnRef && 
                t.ResTarget.val.ColumnRef.fields && 
                t.ResTarget.val.ColumnRef.fields.some((f: any) => f.A_Star)
            );
            if (hasSelectAll) {
                result.warnings.push('SELECT * may return more columns than needed');
            }
        }
    }

    /**
     * Check FROM clause for subqueries and validate them
     */
    private checkFromClause(fromItem: any, result: ValidationResult): void {
        if (!fromItem) return;

        // Subquery in FROM clause
        if (fromItem.RangeSubselect && fromItem.RangeSubselect.subquery) {
            const subquery = fromItem.RangeSubselect.subquery;
            if (subquery.SelectStmt) {
                this.validateSelectStatement(subquery.SelectStmt, result);
            } else {
                const subType = Object.keys(subquery)[0] || 'Unknown';
                result.isValid = false;
                result.errors.push(`Subquery contains ${this.formatStatementType(subType)} - only SELECT allowed`);
            }
        }

        // JOINs
        if (fromItem.JoinExpr) {
            if (fromItem.JoinExpr.larg) {
                this.checkFromClause(fromItem.JoinExpr.larg, result);
            }
            if (fromItem.JoinExpr.rarg) {
                this.checkFromClause(fromItem.JoinExpr.rarg, result);
            }
            if (fromItem.JoinExpr.quals) {
                this.checkNodeForDangerousFunctions(fromItem.JoinExpr.quals, result);
            }
        }
    }

    /**
     * Recursively check a node for dangerous function calls
     */
    private checkNodeForDangerousFunctions(node: any, result: ValidationResult): void {
        if (!node || typeof node !== 'object') return;

        // Check for function call
        if (node.FuncCall) {
            const funcNames = this.extractFunctionName(node.FuncCall);
            
            for (const funcName of funcNames) {
                const lowerName = funcName.toLowerCase();
                
                if (this.dangerousFunctions.includes(lowerName)) {
                    result.isValid = false;
                    result.errors.push(`Dangerous function not allowed: ${funcName}()`);
                }
                
                // Warn about nextval (it increments sequences)
                if (lowerName === 'nextval') {
                    result.warnings.push(`Function ${funcName}() modifies sequence values`);
                }
            }

            // Check function arguments recursively
            if (node.FuncCall.args) {
                for (const arg of node.FuncCall.args) {
                    this.checkNodeForDangerousFunctions(arg, result);
                }
            }
        }

        // Check for subquery expressions (EXISTS, IN, etc.)
        if (node.SubLink && node.SubLink.subselect) {
            const subselect = node.SubLink.subselect;
            if (subselect.SelectStmt) {
                this.validateSelectStatement(subselect.SelectStmt, result);
            } else {
                const subType = Object.keys(subselect)[0] || 'Unknown';
                result.isValid = false;
                result.errors.push(`Subquery contains ${this.formatStatementType(subType)} - only SELECT allowed`);
            }
        }

        // Recursively check all child nodes
        for (const key of Object.keys(node)) {
            const value = node[key];
            if (Array.isArray(value)) {
                for (const item of value) {
                    this.checkNodeForDangerousFunctions(item, result);
                }
            } else if (typeof value === 'object') {
                this.checkNodeForDangerousFunctions(value, result);
            }
        }
    }

    /**
     * Extract function name from FuncCall node
     */
    private extractFunctionName(funcCall: any): string[] {
        const names: string[] = [];
        
        if (funcCall.funcname) {
            for (const part of funcCall.funcname) {
                if (part.String && part.String.str) {
                    names.push(part.String.str);
                }
            }
        }
        
        return names;
    }

    /**
     * Format statement type for user-friendly error messages
     */
    private formatStatementType(stmtType: string): string {
        const mapping: Record<string, string> = {
            'SelectStmt': 'SELECT',
            'InsertStmt': 'INSERT',
            'UpdateStmt': 'UPDATE',
            'DeleteStmt': 'DELETE',
            'DropStmt': 'DROP',
            'TruncateStmt': 'TRUNCATE',
            'AlterTableStmt': 'ALTER TABLE',
            'CreateStmt': 'CREATE TABLE',
            'CreateFunctionStmt': 'CREATE FUNCTION',
            'GrantStmt': 'GRANT',
            'RevokeStmt': 'REVOKE',
            'TransactionStmt': 'TRANSACTION',
        };
        
        return mapping[stmtType] || stmtType.replace('Stmt', '').toUpperCase();
    }

    /**
     * Quick validation check - returns true if query appears safe
     * Use this for fast pre-check before full AST parsing
     */
    public quickValidateSelectOnly(sql: string): boolean {
        const trimmed = sql.trim().toLowerCase();
        
        // Must start with SELECT or WITH (CTE)
        if (!trimmed.startsWith('select') && !trimmed.startsWith('with')) {
            return false;
        }
        
        // Check for obvious dangerous keywords
        const dangerousKeywords = [
            /\binsert\s+into\b/i,
            /\bupdate\s+\w+\s+set\b/i,
            /\bdelete\s+from\b/i,
            /\bdrop\s+(table|database|index|view|schema)\b/i,
            /\btruncate\b/i,
            /\balter\s+(table|database)\b/i,
            /\bcreate\s+(table|database|index|view|function)\b/i,
            /\bgrant\b/i,
            /\brevoke\b/i,
        ];
        
        for (const pattern of dangerousKeywords) {
            if (pattern.test(sql)) {
                return false;
            }
        }
        
        return true;
    }

    /**
     * Estimate query complexity for resource management
     * Returns a score 1-10 where higher means more complex
     */
    public estimateQueryComplexity(sql: string): ComplexityResult {
        let score = 1;
        const reasons: string[] = [];
        
        const lowerSql = sql.toLowerCase();
        
        // JOINs add complexity
        const joinCount = (lowerSql.match(/\bjoin\b/g) || []).length;
        if (joinCount > 0) {
            score += joinCount;
            reasons.push(`${joinCount} JOIN(s)`);
        }
        
        // GROUP BY adds complexity
        if (/\bgroup\s+by\b/i.test(sql)) {
            score += 2;
            reasons.push('GROUP BY aggregation');
        }
        
        // Subqueries — split by complexity:
        //   Scalar aggregate subqueries (SELECT COUNT/SUM/MAX/MIN/AVG FROM … WHERE …)
        //   are cheap one-shot scans and should NOT be penalised per-occurrence.
        //   Complex/correlated subqueries remain at 2 pts each.
        const subqueryCount = (lowerSql.match(/\(\s*select\b/g) || []).length;
        if (subqueryCount > 0) {
            const scalarAggPattern = /\(\s*select\s+(?:count|sum|max|min|avg)\s*\(/gi;
            const scalarCount = (sql.match(scalarAggPattern) || []).length;
            const complexCount = Math.max(0, subqueryCount - scalarCount);

            if (scalarCount > 0) {
                // Cap the contribution of all scalar aggregates at +2 total
                score += Math.min(2, scalarCount);
                reasons.push(`${scalarCount} scalar aggregate subquery(s)`);
            }
            if (complexCount > 0) {
                score += complexCount * 2;
                reasons.push(`${complexCount} complex subquery(s)`);
            }
        }
        
        // CTEs add complexity
        if (/\bwith\b.*\bas\s*\(/i.test(sql)) {
            score += 2;
            reasons.push('Common Table Expression (CTE)');
        }
        
        // LIKE with leading wildcard is expensive
        if (/%.*like\b|like\s*'%/i.test(sql)) {
            score += 2;
            reasons.push('LIKE with wildcard');
        }
        
        // DISTINCT adds complexity
        if (/\bdistinct\b/i.test(sql)) {
            score += 1;
            reasons.push('DISTINCT');
        }
        
        // Window functions
        if (/\bover\s*\(/i.test(sql)) {
            score += 2;
            reasons.push('Window function');
        }
        
        return { score: Math.min(score, 10), reasons };
    }
}

// Singleton instance
export const sqlValidatorService = new SqlValidatorService();

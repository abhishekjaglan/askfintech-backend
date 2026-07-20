// Interfaces

export interface Text2SqlConfig {
    postgres_host: string;
    postgres_port: number;
    postgres_db: string;
    postgres_user: string;
    postgres_password: string;
    postgres_ssl: boolean;
    postgres_statement_timeout: number;
    postgres_max_pool: number;
}

export interface QueryResult {
    rows: Record<string, any>[];
    rowCount: number;
    fields: Array<{ name: string; dataTypeID: number }>;
}

export interface ValidationResult {
    isValid: boolean;
    errors: string[];
    warnings: string[];
}

export interface ComplexityResult {
    score: number;
    reasons: string[];
    recommendation: string;
}

// ============================================================================
// Table Registry
// ============================================================================

export interface TableRegistryEntry {
    name: string;
    description: string;
    primaryDimensions: string[];
    columns: ColumnMetadata[];
    domainKnowledge: Record<string, string>; // topic -> markdown content
}

export interface ColumnMetadata {
    name: string;
    dataType: string;
    nullable: boolean;
    description: string;
    sampleValues?: (string | null)[];
}

// ============================================================================
// Tool Input Types
// ============================================================================

export interface GetSchemaInput {
    table_name: string;
}

export interface GetDomainKnowledgeInput {
    table_name: string;
    topic?: string;
}

export interface GetDistinctValuesInput {
    table_name: string;
    column_name: string;
    limit?: number;
}

export interface ValidateQueryInput {
    sql: string;
    /** Table names this query is allowed to reference. Falls back to the full dataset-manifest allowlist if omitted. */
    allowed_tables?: string[];
}

export interface ExecuteQueryInput {
    sql: string;
    timeout_ms?: number;
    /** Table names this query is allowed to reference. Falls back to the full dataset-manifest allowlist if omitted. */
    allowed_tables?: string[];
}

// ============================================================================
// Tool Response Types
// ============================================================================

export interface ListTablesResponse {
    tables: Array<{
        name: string;
        description: string;
        approximateRows: number;
        primaryDimensions: string[];
    }>;
}

export interface ListDatasetsResponse {
    datasets: Array<{
        key: string;
        displayName: string;
        description: string;
        /** Physical base table(s)/view(s) this dataset is fundamentally about. */
        primaryTables: string[];
        /** Lookup/sibling table names allowed as JOIN targets for this dataset (no join-hint detail — see text2sql_get_schema's relatedTables for that). */
        supportingTables: string[];
    }>;
}

export interface GetSchemaResponse {
    table: string;
    description: string;
    columns: ColumnMetadata[];
    sampleRows: Record<string, any>[];
    relatedTables: string[];
}

export interface GetDomainKnowledgeResponse {
    table: string;
    topic: string | null;
    rules: string; // Markdown content
}

export interface ListDomainTopicsResponse {
    table: string;
    topics: string[];
}

export interface GetDistinctValuesResponse {
    table: string;
    column: string;
    values: Array<{ value: string | null; frequency: number }>;
    totalDistinct: number;
}

export interface ValidateQueryResponse {
    isValid: boolean;
    errors: string[];
    warnings: string[];
    complexity: {
        score: number;
        reasons: string[];
        recommendation: string;
    } | null;
}

export interface ExecuteQueryResponse {
    success: boolean;
    columns?: string[];
    rows?: Record<string, any>[];
    rowCount?: number;
    truncated?: boolean;
    executionTimeMs?: number;
    error?: string;
    suggestion?: string;
}

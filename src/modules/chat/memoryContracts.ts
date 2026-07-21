/**
 * memoryContracts — key-name constants for typed session memory artifacts written by the mode
 * orchestrator. Layered on top of the EXISTING `memory_store`/`memory_retrieve` MCP tools (already
 * session-scoped, TTL-managed via the memory MCP server) — this is not a new memory subsystem, just
 * named keys so Business and Developer mode agree on what a given artifact is called.
 */

export const MEMORY_KEYS = {
    /** Business: structured payload from the last successful DAG SQL run (sql, queries, answer). */
    LAST_SQL_RESULT: 'last_sql_result',
    /** Developer: structured payload from the last GitHub repository analysis. */
    GITHUB_ANALYSIS: 'github_analysis',
} as const;

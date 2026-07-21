/**
 * DAG types for the text-to-SQL planner/executor.
 *
 * Replaces the flat linear `GeneratedPlan.steps[]` (see sse.types.ts) for the
 * text-to-SQL path only: the planner emits a full dependency graph in one call,
 * and the executor runs independent nodes concurrently in topological order.
 * Confluence/GitHub/misc-MCP keep using the existing linear PlanStep flow.
 */

export type DagNodeType =
    | 'fetch_schema' // root node: resolve schema+domain-knowledge for a frontend-selected dataset (no LLM call)
    | 'fetch_related_schema' // on-demand: resolve a whitelisted supporting table's schema (no LLM call)
    | 'sql_query' // one plain LLM completion generates SQL, executor validates+executes it
    | 'synthesize'; // final answer from all completed node outputs

export type DagNodeStatus = 'pending' | 'ready' | 'running' | 'completed' | 'failed' | 'skipped';

export interface DagNode {
    id: string;
    type: DagNodeType;
    description: string;
    /** Node ids (within the same run) that must complete before this node becomes ready. */
    dependsOn: string[];
    /** Memory/cache key this node's result is stored under, referenced by dependent nodes. */
    outputKey: string;
    /** Dataset manifest key this node primarily concerns (informational; sql_query nodes may span >1). */
    datasetKey?: string | undefined;
    /** For fetch_related_schema nodes: which supporting table to fetch. */
    relatedTableKey?: string | undefined;
    /** For sql_query nodes: the specific sub-question this node answers. */
    subQuestion?: string | undefined;
    status: DagNodeStatus;
    attempt: number;
    maxAttempts: number;
    error?: string | undefined;
    skippedReason?: string | undefined;
}

export interface DagPlan {
    reasoning: string;
    nodes: DagNode[];
}

/**
 * Response shape for a sql_query node's SQL-generation completion. The escalation
 * variant lets a node request a whitelisted supporting table's schema mid-generation
 * instead of guessing a join — see dagExecutorService's per-node repair loop.
 */
export type SqlGenerationResult =
    | { sql: string; needsSchemaFor?: undefined }
    | { sql?: undefined; needsSchemaFor: string };

export interface DagRunOptions {
    /** Auto-generated if omitted. */
    runId?: string | undefined;
    sessionId: string;
    conversationId: string;
    userId: string;
    userQuery: string;
    selectedDatasets: string[];
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }> | undefined;
    maxNodes?: number | undefined;
    maxRepairAttempts?: number | undefined;
    /**
     * Defaults to true. Set to false when the caller (e.g. the mode orchestrator, for a
     * sql_then_publish request) needs to run a Confluence-publish step immediately after this DAG
     * run and will emit the terminal `complete` SSE event itself once that step also finishes —
     * otherwise the DAG's own auto-emitted `complete` would fire before publishing has happened.
     */
    emitCompleteEvent?: boolean | undefined;
}

export interface DagRunResult {
    runId: string;
    answer: string;
    /** SQL + row counts for every successfully-executed query, surfaced as source citations. */
    queries: Array<{ sql: string; rowCount: number }>;
    metadata: {
        totalNodes: number;
        completedNodes: number;
        failedNodes: number;
        skippedNodes: number;
        processingTimeMs: number;
    };
}

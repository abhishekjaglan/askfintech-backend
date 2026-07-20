/**
 * RunTrackerRepository — raw SQL for the DAG planner/executor's durable state
 * (backend/postgres-init/15-agent-run-schema.sql: agent_runs, agent_run_nodes,
 * agent_run_cache). Not a BaseRepository subclass: BaseRepository is built around
 * a single cached analytics table; this repository manages three related,
 * write-heavy bookkeeping tables with no Redis caching involved, so it talks to
 * PostgresWriteConnection directly, consistent with BaseRepository's own
 * `queryDirect()` internals.
 */

import { PostgresWriteConnection } from '../../../shared/database/postgres.js';
import type { DagNodeStatus } from '../../../shared/types/dag.types.js';

export interface CreateRunInput {
    id: string;
    conversationId: string;
    userId: string;
    userQuery: string;
    selectedDatasets: string[];
}

export interface NodeStatusUpdate {
    attempt?: number;
    output?: unknown;
    error?: string;
    startedAt?: Date;
    completedAt?: Date;
}

export interface RunCompletionUpdate {
    status: 'completed' | 'failed';
    completedNodes: number;
    failedNodes: number;
    processingTimeMs: number;
}

export class RunTrackerRepository {
    async createRun(input: CreateRunInput): Promise<void> {
        await PostgresWriteConnection.executeQuery(
            `INSERT INTO agent_runs (id, conversation_id, user_id, user_query, selected_datasets, status)
             VALUES ($1, $2, $3, $4, $5, 'planning')`,
            [input.id, input.conversationId, input.userId, input.userQuery, input.selectedDatasets]
        );
    }

    async recordPlan(runId: string, reasoning: string, totalNodes: number): Promise<void> {
        await PostgresWriteConnection.executeQuery(
            `UPDATE agent_runs SET status = 'running', reasoning = $2, total_nodes = $3 WHERE id = $1`,
            [runId, reasoning, totalNodes]
        );
    }

    async completeRun(runId: string, update: RunCompletionUpdate): Promise<void> {
        await PostgresWriteConnection.executeQuery(
            `UPDATE agent_runs
             SET status = $2, completed_nodes = $3, failed_nodes = $4, processing_time_ms = $5, completed_at = NOW()
             WHERE id = $1`,
            [runId, update.status, update.completedNodes, update.failedNodes, update.processingTimeMs]
        );
    }

    async addNode(runId: string, nodeId: string, nodeType: string, description: string, dependsOn: string[]): Promise<void> {
        await PostgresWriteConnection.executeQuery(
            `INSERT INTO agent_run_nodes (run_id, node_id, node_type, description, depends_on)
             VALUES ($1, $2, $3, $4, $5)`,
            [runId, nodeId, nodeType, description, dependsOn]
        );
    }

    async updateNodeStatus(runId: string, nodeId: string, status: DagNodeStatus, update: NodeStatusUpdate = {}): Promise<void> {
        await PostgresWriteConnection.executeQuery(
            `UPDATE agent_run_nodes
             SET status = $3,
                 attempt = COALESCE($4, attempt),
                 output = COALESCE($5::jsonb, output),
                 error = COALESCE($6, error),
                 started_at = COALESCE($7, started_at),
                 completed_at = COALESCE($8, completed_at)
             WHERE run_id = $1 AND node_id = $2`,
            [
                runId,
                nodeId,
                status,
                update.attempt ?? null,
                update.output !== undefined ? JSON.stringify(update.output) : null,
                update.error ?? null,
                update.startedAt ?? null,
                update.completedAt ?? null,
            ]
        );
    }

    async getCachedValue<T = unknown>(conversationId: string, cacheKey: string): Promise<T | null> {
        const result = await PostgresWriteConnection.executeQuery<{ cache_value: T }>(
            `SELECT cache_value FROM agent_run_cache
             WHERE conversation_id = $1 AND cache_key = $2 AND (expires_at IS NULL OR expires_at > NOW())`,
            [conversationId, cacheKey]
        );
        return result.rows[0]?.cache_value ?? null;
    }

    async setCachedValue(conversationId: string, cacheKey: string, value: unknown, ttlSeconds?: number): Promise<void> {
        await PostgresWriteConnection.executeQuery(
            `INSERT INTO agent_run_cache (conversation_id, cache_key, cache_value, expires_at)
             VALUES ($1, $2, $3::jsonb, CASE WHEN $4::int IS NULL THEN NULL ELSE NOW() + ($4::int || ' seconds')::interval END)
             ON CONFLICT (conversation_id, cache_key)
             DO UPDATE SET cache_value = EXCLUDED.cache_value, created_at = NOW(), expires_at = EXCLUDED.expires_at`,
            [conversationId, cacheKey, JSON.stringify(value), ttlSeconds ?? null]
        );
    }
}

export const runTrackerRepository = new RunTrackerRepository();

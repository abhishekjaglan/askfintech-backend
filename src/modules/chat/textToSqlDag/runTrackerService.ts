/**
 * RunTrackerService — durable bookkeeping for the DAG planner/executor.
 *
 * Replaces the old LLM-callable `memory_store`/`memory_retrieve` MCP tools for
 * the text-to-SQL path: persistence and reuse-checking are driven entirely by
 * the executor's own code, never left to the LLM to remember to call a tool.
 * Backed by Postgres (agent_runs/agent_run_nodes/agent_run_cache) so a run's
 * history survives process restarts, per the durability requirement.
 */

import { runTrackerRepository } from './runTrackerRepository.js';
import type { DagNode, DagNodeStatus } from '../../../shared/types/dag.types.js';

const SCHEMA_CACHE_TTL_SECONDS = 4 * 60 * 60; // 4h — a conversation rarely spans longer than this

export interface ResolvedTableContext {
    tableName: string;
    description: string;
    columns: Array<{ name: string; dataType: string; nullable: boolean; description: string }>;
    domainKnowledge: string;
}

export class RunTrackerService {
    private readonly repository = runTrackerRepository;

    async startRun(runId: string, conversationId: string, userId: string, userQuery: string, selectedDatasets: string[]): Promise<void> {
        await this.repository.createRun({ id: runId, conversationId, userId, userQuery, selectedDatasets });
    }

    async recordPlan(runId: string, reasoning: string, nodes: DagNode[]): Promise<void> {
        await this.repository.recordPlan(runId, reasoning, nodes.length);
        for (const node of nodes) {
            await this.repository.addNode(runId, node.id, node.type, node.description, node.dependsOn);
        }
    }

    /** Records a root schema-resolution node that's already resolved by the time planning starts (no LLM/execution step to await). */
    async recordResolvedRootNode(runId: string, nodeId: string, tableName: string, context: ResolvedTableContext): Promise<void> {
        await this.repository.addNode(runId, nodeId, 'fetch_schema', `Resolve schema + business rules for ${tableName}`, []);
        await this.repository.updateNodeStatus(runId, nodeId, 'completed', {
            output: context,
            startedAt: new Date(),
            completedAt: new Date(),
        });
    }

    async markNodeStatus(runId: string, nodeId: string, status: DagNodeStatus, fields: { attempt?: number; output?: unknown; error?: string } = {}): Promise<void> {
        const timestamps = status === 'running' ? { startedAt: new Date() } : {};
        const completion = status === 'completed' || status === 'failed' || status === 'skipped' ? { completedAt: new Date() } : {};
        await this.repository.updateNodeStatus(runId, nodeId, status, { ...fields, ...timestamps, ...completion });
    }

    async completeRun(runId: string, status: 'completed' | 'failed', completedNodes: number, failedNodes: number, processingTimeMs: number): Promise<void> {
        await this.repository.completeRun(runId, { status, completedNodes, failedNodes, processingTimeMs });
    }

    /** Conversation-scoped schema+domain-knowledge cache, keyed per physical table name. */
    async getCachedTableContext(conversationId: string, tableName: string): Promise<ResolvedTableContext | null> {
        return this.repository.getCachedValue<ResolvedTableContext>(conversationId, `table_context:${tableName}`);
    }

    async setCachedTableContext(conversationId: string, tableName: string, context: ResolvedTableContext): Promise<void> {
        await this.repository.setCachedValue(conversationId, `table_context:${tableName}`, context, SCHEMA_CACHE_TTL_SECONDS);
    }
}

export const runTrackerService = new RunTrackerService();

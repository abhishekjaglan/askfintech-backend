/**
 * TextToSqlDagService — public entry point for the DAG-based text-to-SQL
 * engine. Ties together dataset resolution, schema resolution, planning,
 * execution and durable run-tracking into the single call the chat layer
 * invokes when a request has `selectedDatasets`.
 */

import { randomUUID } from 'node:crypto';
import { logger } from '../../../shared/utils/logger.js';
import type { SSEEmitter } from '../../../shared/types/sse.types.js';
import type { DagRunOptions, DagRunResult } from '../../../shared/types/dag.types.js';
import { datasetCatalogService } from '../../dataset/datasetCatalogService.js';
import { schemaResolutionService } from './schemaResolutionService.js';
import { dagPlannerService } from './dagPlannerService.js';
import { dagExecutorService } from './dagExecutorService.js';
import { runTrackerService } from './runTrackerService.js';

const DEFAULT_MAX_NODES = 10;
const DEFAULT_MAX_REPAIR_ATTEMPTS = 2;

export class TextToSqlDagService {
    private readonly datasetCatalog = datasetCatalogService;
    private readonly schemaResolution = schemaResolutionService;
    private readonly planner = dagPlannerService;
    private readonly executor = dagExecutorService;
    private readonly runTracker = runTrackerService;

    async run(options: DagRunOptions, emitter: SSEEmitter): Promise<DagRunResult> {
        const runId = options.runId ?? randomUUID();
        const startedAt = Date.now();
        const maxNodes = options.maxNodes ?? DEFAULT_MAX_NODES;
        const maxAttemptsPerNode = 1 + (options.maxRepairAttempts ?? DEFAULT_MAX_REPAIR_ATTEMPTS);

        await this.runTracker.startRun(runId, options.conversationId, options.userId, options.userQuery, options.selectedDatasets);

        const primaryTables = await this.datasetCatalog.getPrimaryTables(options.selectedDatasets);
        const supportingTableSets = await Promise.all(primaryTables.map((t) => this.datasetCatalog.getSupportingTables(t)));
        const supportingTableKeys = Array.from(new Set(supportingTableSets.flat()));
        const allowedTables = Array.from(new Set([...primaryTables, ...supportingTableKeys]));

        logger.info(`🧭 DAG run ${runId}: datasets=[${options.selectedDatasets.join(', ')}] -> tables=[${primaryTables.join(', ')}]`);

        const rootContext = await this.schemaResolution.resolveTables(options.conversationId, primaryTables);
        for (const [tableName, context] of rootContext) {
            await this.runTracker.recordResolvedRootNode(runId, `root:${tableName}`, tableName, context);
        }

        const plan = await this.planner.createPlan(options.userQuery, rootContext, maxNodes, maxAttemptsPerNode, options.conversationHistory);
        await this.runTracker.recordPlan(runId, plan.reasoning, plan.nodes);
        emitter.emit({ type: 'dag_created', nodes: plan.nodes, reasoning: plan.reasoning });

        const executionResult = await this.executor.execute(plan, {
            runId,
            conversationId: options.conversationId,
            userQuery: options.userQuery,
            rootContext,
            allowedTables,
            supportingTableKeys,
            emitter,
        });

        const processingTimeMs = Date.now() - startedAt;
        const overallStatus = executionResult.failedNodes > 0 && executionResult.completedNodes === 0 ? 'failed' : 'completed';
        await this.runTracker.completeRun(runId, overallStatus, executionResult.completedNodes, executionResult.failedNodes, processingTimeMs);

        const metadata = {
            totalNodes: plan.nodes.length,
            completedNodes: executionResult.completedNodes,
            failedNodes: executionResult.failedNodes,
            skippedNodes: executionResult.skippedNodes,
            processingTimeMs,
        };

        // Mirrors plannerExecutorService.execute(), which also emits its own 'complete'
        // event before returning rather than leaving that to the caller — unless the caller
        // (e.g. modeOrchestrator, for a sql_then_publish request) has asked us to defer that to
        // whatever runs after this (see DagRunOptions.emitCompleteEvent).
        if (options.emitCompleteEvent ?? true) {
            emitter.emit({
                type: 'complete',
                answer: executionResult.finalAnswer,
                sources: executionResult.queries,
                metadata: {
                    totalSteps: metadata.totalNodes,
                    completedSteps: metadata.completedNodes,
                    failedSteps: metadata.failedNodes,
                    replans: 0,
                    processingTimeMs,
                    toolsUsed: ['text2sql_validate_query', 'text2sql_execute_query'],
                    memoryKeys: [],
                },
            });
        }

        return { runId, answer: executionResult.finalAnswer, queries: executionResult.queries, metadata };
    }
}

export const textToSqlDagService = new TextToSqlDagService();

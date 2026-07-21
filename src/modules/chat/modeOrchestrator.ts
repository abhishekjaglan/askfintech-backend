/**
 * ModeOrchestrator — deterministic 2-way dispatch for the chat streaming endpoint. No shared
 * fallback branch, no dynamic tool-catalog filtering, no LLM-based "which engine" decision: the
 * `appMode` field alone (validated + defaulted to 'business' in chatStreamController before this
 * is ever called) decides which purpose-built engine handles the request.
 *
 * - appMode === 'developer' -> developerModeService (GitHub/Confluence/RAG-knowledge-base tools
 *   via a single bounded LLM tool-selection loop — see developerModeService.ts).
 * - appMode === 'business'  -> textToSqlDagService (dataset presence already guaranteed by the
 *   controller's pre-stream validation), then an optional Confluence publish step.
 *
 * PlannerExecutorService is not reachable from this file in either mode.
 */

import { textToSqlDagService } from './textToSqlDag/textToSqlDagService.js';
import { developerModeService } from './developerModeService.js';
import { publishSqlResultToConfluence } from './publishPipeline.js';
import { requestsConfluenceWrite } from './confluenceWriteGate.js';
import type { SSEEmitter } from '../../shared/types/sse.types.js';

export interface ModeOrchestratorOptions {
    appMode: 'business' | 'developer';
    sessionId: string;
    conversationId: string;
    userId: string;
    userQuery: string;
    selectedDatasets?: string[] | undefined;
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }> | undefined;
    temperature?: number | undefined;
    maxIterationsPerStep: number;
    allowWriteTools: boolean;
}

export interface ModeOrchestratorResult {
    answer: string;
    sources: unknown;
    metadata: Record<string, unknown>;
}

export class ModeOrchestrator {
    async run(options: ModeOrchestratorOptions, emitter: SSEEmitter): Promise<ModeOrchestratorResult> {
        const startTime = Date.now();

        if (options.appMode === 'developer') {
            const result = await developerModeService.run(options.userQuery, emitter, {
                sessionId: options.sessionId,
                conversationId: options.conversationId,
                conversationHistory: options.conversationHistory,
                temperature: options.temperature,
                maxIterations: options.maxIterationsPerStep,
                allowWriteTools: options.allowWriteTools
            });
            return {
                answer: result.answer,
                sources: result.sources,
                metadata: { ...result.metadata, developerMode: true }
            };
        }

        // appMode === 'business' — dataset presence already enforced pre-stream by the controller.
        const wantsPublish = requestsConfluenceWrite(options.userQuery);

        const dagResult = await textToSqlDagService.run(
            {
                sessionId: options.sessionId,
                conversationId: options.conversationId,
                userId: options.userId,
                userQuery: options.userQuery,
                selectedDatasets: options.selectedDatasets ?? [],
                conversationHistory: options.conversationHistory,
                // Suppress the DAG's own auto-emitted 'complete' when we still need to run the
                // publish step afterwards — publishPipeline (or the approval gate) emits the real
                // terminal 'complete' event in that case instead.
                emitCompleteEvent: !wantsPublish
            },
            emitter
        );

        if (!wantsPublish) {
            return {
                answer: dagResult.answer,
                sources: dagResult.queries,
                metadata: {
                    dagEngine: true,
                    totalNodes: dagResult.metadata.totalNodes,
                    completedNodes: dagResult.metadata.completedNodes,
                    failedNodes: dagResult.metadata.failedNodes,
                    skippedNodes: dagResult.metadata.skippedNodes,
                    processingTimeMs: dagResult.metadata.processingTimeMs
                }
            };
        }

        const publishResult = await publishSqlResultToConfluence(
            dagResult,
            { sessionId: options.sessionId, userQuery: options.userQuery, allowWriteTools: options.allowWriteTools },
            emitter,
            startTime
        );

        return {
            answer: publishResult.answer,
            sources: dagResult.queries,
            metadata: {
                dagEngine: true,
                published: publishResult.published,
                totalNodes: dagResult.metadata.totalNodes,
                completedNodes: dagResult.metadata.completedNodes,
                failedNodes: dagResult.metadata.failedNodes,
                skippedNodes: dagResult.metadata.skippedNodes,
                processingTimeMs: dagResult.metadata.processingTimeMs
            }
        };
    }
}

export const modeOrchestrator = new ModeOrchestrator();

/**
 * DeveloperModeService — thin SSE-instrumented adapter around the existing
 * `mcpService.executeStep()` bounded native-function-calling loop.
 *
 * Developer mode deliberately does NOT use PlannerExecutorService's heavier apparatus (upfront
 * multi-step JSON plan generation, replanning, complexity-tiered strategy selection, cross-step
 * memory bookkeeping) — but it DOES let an LLM decide which MCP tool to call, via native OpenAI
 * function calling, exactly the same mechanism PlannerExecutorService itself already uses
 * internally for each of its own plan steps (`mcpService.executeStep`). Given a Developer-mode-scoped
 * tool catalog (GitHub repository analysis, Confluence page read/write, Confluence-knowledge-base
 * RAG search, memory), the model can pick whichever tool(s) fit the request and chain multiple tool
 * calls (e.g. analyze a repo, then publish the analysis) within the SAME bounded loop, with zero
 * extra orchestration code here.
 *
 * The only deterministic/regex-based piece in this file is the Confluence-write approval boundary
 * (`confluenceWriteGate`) — a policy/safety gate that must never be a model judgment call, so it is
 * checked BEFORE the loop ever starts.
 */

import { mcpService } from '../rag/mcpService.js';
import { logger } from '../../shared/utils/logger.js';
import type { SSEEmitter } from '../../shared/types/sse.types.js';
import type { ToolCallRecord } from '../../shared/types/mcp.types.js';
import { requestsConfluenceWrite, emitApprovalRequired, CONFLUENCE_WRITE_TOOL_NAMES } from './confluenceWriteGate.js';
import { MEMORY_KEYS } from './memoryContracts.js';

/**
 * Tools always available to Developer mode, regardless of `allowWriteTools`. Never includes any
 * `text2sql_*` tool — that is how Developer mode is kept out of Business's SQL surface,
 * structurally (the model never even sees those tool definitions), not via a runtime catalog
 * filter.
 */
const ALWAYS_ALLOWED_TOOLS = [
    'get_repository_code',
    'confluence_read_page',
    'confluence_list_pages',
    'search_confluence',
    'memory_store',
    'memory_retrieve',
    'memory_append_step',
    'memory_get_all_steps',
    'memory_list_keys',
];

const DEFAULT_MAX_ITERATIONS = 5;

export interface DeveloperModeOptions {
    sessionId: string;
    conversationId: string;
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }> | undefined;
    temperature?: number | undefined;
    maxIterations?: number | undefined;
    allowWriteTools: boolean;
}

export interface DeveloperModeResult {
    answer: string;
    sources: unknown[];
    metadata: Record<string, unknown>;
}

export class DeveloperModeService {
    async run(prompt: string, emitter: SSEEmitter, options: DeveloperModeOptions): Promise<DeveloperModeResult> {
        const startTime = Date.now();

        // Deterministic, zero-LLM safety gate — the write-approval boundary must never be left to
        // the model's discretion. The tool-selection loop below is never even started when this
        // fires, so there is no way for the model to route around it.
        if (requestsConfluenceWrite(prompt) && !options.allowWriteTools) {
            const paused = emitApprovalRequired(emitter, startTime);
            return {
                answer: paused.answer,
                sources: [],
                metadata: { paused: true, toolsUsed: [] }
            };
        }

        const allowedToolNames = [
            ...ALWAYS_ALLOWED_TOOLS,
            ...(options.allowWriteTools ? Array.from(CONFLUENCE_WRITE_TOOL_NAMES) : [])
        ];

        emitter.emit({ type: 'step_started', stepIndex: 0, description: 'Working on your request' });

        const result = await mcpService.executeStep(prompt, {
            sessionId: options.sessionId,
            conversationHistory: options.conversationHistory,
            allowedToolNames,
            maxIterations: options.maxIterations ?? DEFAULT_MAX_ITERATIONS,
            temperature: options.temperature,
            onToolCall: (toolName) => {
                emitter.emit({
                    type: 'step_progress',
                    stepIndex: 0,
                    phase: 'tool_call',
                    toolName,
                    detail: `Calling ${toolName}`
                });
            },
            onToolResult: (toolName) => {
                emitter.emit({
                    type: 'step_progress',
                    stepIndex: 0,
                    phase: 'tool_result',
                    toolName,
                    detail: `${toolName} completed`
                });
            }
        });

        // executeStep already catches each individual tool-call exception internally and feeds it
        // back to the model as a `role:'tool'` failure message — errors are localized to a single
        // GitHub or Confluence call. No new try/catch or retry/replan logic is needed here; we just
        // map the final result onto SSE events.
        if (!result.success) {
            const errorMessage = result.error
                ?? (result.toolErrors.length > 0 ? result.toolErrors.join('; ') : 'Developer mode request failed.');
            emitter.emit({ type: 'step_failed', stepIndex: 0, error: errorMessage, willRetry: false });
            emitter.emit({ type: 'error', message: errorMessage, recoverable: false });
            return {
                answer: '',
                sources: [],
                metadata: { toolsUsed: result.toolsUsed, iterations: result.iterationsUsed }
            };
        }

        const sources = this.extractSources(result.toolCallRecords);
        emitter.emit({ type: 'step_completed', stepIndex: 0, summary: 'Request completed.' });

        const processingTimeMs = Date.now() - startTime;
        const metadata = {
            totalSteps: 1,
            completedSteps: 1,
            failedSteps: 0,
            replans: 0,
            processingTimeMs,
            toolsUsed: result.toolsUsed,
            memoryKeys: [] as string[]
        };

        emitter.emit({
            type: 'complete',
            answer: result.answer,
            sources,
            metadata
        });

        if (result.toolsUsed.includes('get_repository_code')) {
            try {
                await mcpService.storeMemoryValue(options.sessionId, MEMORY_KEYS.GITHUB_ANALYSIS, {
                    answer: result.answer,
                    toolsUsed: result.toolsUsed
                });
            } catch (error: any) {
                logger.warn(`⚠️ [DeveloperMode] Failed to persist github_analysis to memory: ${error.message}`);
            }
        }

        return { answer: result.answer, sources, metadata };
    }

    /** Mirrors mcpService's own (private) extractSources — pulls any `.sources` array off a tool's output. */
    private extractSources(toolCallRecords: ToolCallRecord[]): unknown[] {
        const sources: unknown[] = [];
        for (const record of toolCallRecords) {
            const output = record.output;
            if (output && typeof output === 'object' && Array.isArray((output as Record<string, unknown>).sources)) {
                sources.push(...((output as Record<string, unknown>).sources as unknown[]));
            }
        }
        return sources;
    }
}

export const developerModeService = new DeveloperModeService();

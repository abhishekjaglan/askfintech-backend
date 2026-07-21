/**
 * PlannerExecutorService — Dynamic ReAct with Plan-Execute-Replan
 *
 * Architecture:
 * 1. PLAN:  LLM generates structured atomic execution plan.
 * 2. EXECUTE: Each step is run with per-step tool policy and focused ReAct.
 * 3. MEMORY: Orchestrator persists each step artifact into memory_* tools.
 * 4. REPLAN: Structured failure/complexity signals trigger replanning.
 * 5. SYNTHESIZE: Final answer uses accumulated step outputs.
 *
 * All progress is emitted via SSE to the frontend in real-time.
 */

import { logger } from '../../shared/utils/logger.js';
import { mcpService } from '../rag/mcpService.js';
import { azureOpenAIService } from '../../shared/utils/azureOpenAI.js';
import type { ChatCompletionOptions } from '../../shared/utils/azureOpenAI.js';
import type {
    SSEEmitter,
    PlanStep,
    PlanStepType,
    AnalysisMode,
    ExecutionStrategy,
    ClarificationQuestion,
    PlannerExecutorOptions,
    GeneratedPlan,
    StepExecutionResult
} from '../../shared/types/sse.types.js';
import type { MCPResponse, MCPSourceReference } from '../../shared/types/mcp.types.js';

const MAX_STEPS = 10;
const MAX_REPLANS = 3;
const MAX_ITERATIONS_PER_STEP = 5;

const TEXT2SQL_TOOLS_BY_STEP_TYPE: Record<PlanStepType, string[]> = {
    triage: [],
    acquire: [
        'text2sql_list_tables',
        'text2sql_get_schema'
    ],
    analyze: [
        'text2sql_validate_query',
        'text2sql_execute_query'
    ],
    validate: [
        'text2sql_validate_query',
        'text2sql_execute_query'
    ],
    synthesize: [],
    discovery: [
        'text2sql_list_tables',
        'text2sql_get_schema',
        'text2sql_list_domain_topics',
        'text2sql_get_domain_knowledge'
    ],
    schema: [
        'text2sql_get_schema',
        'text2sql_list_tables'
    ],
    domain_rules: [
        'text2sql_list_domain_topics',
        'text2sql_get_domain_knowledge',
        'text2sql_get_schema'
    ],
    value_validation: [
        'text2sql_get_distinct_values',
        'text2sql_get_schema',
        'text2sql_get_domain_knowledge'
    ],
    query: [
        'text2sql_validate_query',
        'text2sql_execute_query'
    ],
    verification: [
        'text2sql_validate_query',
        'text2sql_execute_query'
    ],
    synthesis: []
};

const MEMORY_TOOL_PREFIX = 'memory_';
const TEXT2SQL_TOOL_PREFIX = 'text2sql_';

const KNOWN_GITHUB_TOOL_NAMES = new Set<string>(['get_repository_code']);
const KNOWN_CONFLUENCE_TOOL_NAMES = new Set<string>([
    'search_confluence',
    'confluence_read_page',
    'confluence_list_pages',
    'confluence_create_page',
    'confluence_update_page'
]);
const CONFLUENCE_WRITE_TOOL_NAMES = new Set<string>([
    'confluence_create_page',
    'confluence_update_page'
]);

interface MemoryInputSnapshot {
    key: string;
    found: boolean;
    preview: string;
    value: unknown;
    availableKeys: string[];
}

interface ReplanAssessment {
    requires: boolean;
    reason?: string;
}

interface TriageResult {
    mode: AnalysisMode;
    strategy: ExecutionStrategy;
    complexity: 'simple' | 'medium' | 'high';
    domains: Array<'github' | 'confluence' | 'data' | 'general'>;
    clarificationQuestions: ClarificationQuestion[];
    needsWriteApproval: boolean;
}

interface PlanningMemoryContext {
    availableKeys: string[];
    keyPreviews: Array<{ key: string; preview: string }>;
    hasTableInventory: boolean;
    hasSchemaContext: boolean;
    hasDomainRulesContext: boolean;
    hasValidatedFilters: boolean;
}

interface QueryIntent {
    consistencyAcrossMonths: boolean;
    growthTrend: boolean;
    asksForCounts: boolean;
    mentionsGithub: boolean;
    mentionsConfluence: boolean;
    mentionsData: boolean;
    requestsConfluenceWrite: boolean;
}

interface ToolCatalog {
    allTools: string[];
    nonMemoryTools: string[];
    text2sqlTools: string[];
    githubTools: string[];
    confluenceTools: string[];
    confluenceReadTools: string[];
    confluenceWriteTools: string[];
}

export class PlannerExecutorService {

    /**
     * Main entry point — runs the full plan-execute-synthesize cycle with streaming.
     */
    async execute(
        userQuery: string,
        emitter: SSEEmitter,
        options: PlannerExecutorOptions
    ): Promise<MCPResponse & { conversationId: string }> {
        const startTime = Date.now();
        const allToolsUsed: string[] = [];
        const stepResults: StepExecutionResult[] = [];
        const artifactKeys = new Set<string>();
        let planVersion = 0;
        let replans = 0;

        const mode = options.analysisMode ?? 'auto';
        const maxReplans = options.maxReplans ?? MAX_REPLANS;
        const maxSteps = options.maxSteps ?? MAX_STEPS;
        const requireStepArtifacts = options.requireStepArtifacts ?? true;
        const allowWriteTools = options.allowWriteTools ?? false;

        try {
            // Seed session memory with the originating query.
            await this.persistSessionQuery(options.sessionId, userQuery);
            const planningMemoryContext = await this.buildPlanningMemoryContext(options.sessionId);
            const queryIntent = this.detectQueryIntent(userQuery);
            const triage = this.triageRequest(userQuery, queryIntent, mode, allowWriteTools, maxSteps);

            emitter.emit({
                type: 'triage_complete',
                mode: triage.mode,
                strategy: triage.strategy,
                complexity: triage.complexity,
                domains: triage.domains
            });

            if (triage.clarificationQuestions.length > 0) {
                const clarificationPrompt = `I need a bit more information before executing this request. ${triage.clarificationQuestions.map((q) => q.question).join(' ')}`;
                emitter.emit({
                    type: 'clarification_required',
                    missingFields: triage.clarificationQuestions.map((q) => q.field),
                    questions: triage.clarificationQuestions,
                    prompt: clarificationPrompt
                });
                emitter.emit({
                    type: 'execution_paused',
                    reason: 'clarification_required',
                    resumeHint: 'Resend the request with the missing details.'
                });
                emitter.emit({
                    type: 'complete',
                    answer: clarificationPrompt,
                    sources: [],
                    metadata: {
                        totalSteps: 0,
                        completedSteps: 0,
                        failedSteps: 0,
                        replans: 0,
                        processingTimeMs: Date.now() - startTime,
                        toolsUsed: [],
                        memoryKeys: []
                    }
                });
                return this.buildPausedResponse(
                    options.conversationId,
                    startTime,
                    clarificationPrompt,
                    options.sessionId
                );
            }

            if (triage.needsWriteApproval) {
                const approvalPrompt = 'This request requires a Confluence write action. Enable "Allow Confluence write actions" and retry to continue.';
                emitter.emit({
                    type: 'approval_required',
                    actionType: 'confluence_write',
                    tools: ['confluence_create_page', 'confluence_update_page'],
                    reason: 'Mutating tools are gated behind user approval.',
                    prompt: approvalPrompt
                });
                emitter.emit({
                    type: 'execution_paused',
                    reason: 'approval_required',
                    resumeHint: 'Retry with allowWriteTools=true to approve the write action.'
                });
                emitter.emit({
                    type: 'complete',
                    answer: approvalPrompt,
                    sources: [],
                    metadata: {
                        totalSteps: 0,
                        completedSteps: 0,
                        failedSteps: 0,
                        replans: 0,
                        processingTimeMs: Date.now() - startTime,
                        toolsUsed: [],
                        memoryKeys: []
                    }
                });
                return this.buildPausedResponse(
                    options.conversationId,
                    startTime,
                    approvalPrompt,
                    options.sessionId
                );
            }

            const planningStepBudget = this.derivePlanningStepBudget(
                userQuery,
                planningMemoryContext,
                maxSteps,
                triage.strategy
            );

            // ================================================================
            // PHASE 1: PLANNING
            // ================================================================
            logger.info(`📋 [Planner] Generating ${triage.strategy} plan for: "${userQuery.substring(0, 80)}..."`);

            let plan = await this.generatePlan(
                userQuery,
                options,
                planningMemoryContext,
                planningStepBudget,
                queryIntent,
                triage.strategy,
                allowWriteTools
            );
            planVersion++;

            const planSteps: PlanStep[] = plan.steps.slice(0, planningStepBudget).map((step, idx) => ({
                index: idx,
                description: step.description,
                stepType: step.stepType,
                toolHint: step.toolHint,
                allowedTools: step.allowedTools,
                inputKeys: step.inputKeys,
                outputKey: step.outputKey,
                expectedOutput: step.expectedOutput,
                successCriteria: step.successCriteria,
                status: 'pending'
            }));

            emitter.emit({
                type: 'plan_created',
                plan: { steps: planSteps },
                reasoning: plan.reasoning
            });

            logger.info(`📋 [Planner] Plan created with ${planSteps.length} steps (budget ${planningStepBudget}, cap ${maxSteps})`);

            // ================================================================
            // PHASE 2: EXECUTION
            // ================================================================
            let currentStepIndex = 0;
            const acquiredDomains = new Set<'github' | 'confluence' | 'data'>();

            while (currentStepIndex < planSteps.length) {
                if (emitter.isClosed()) {
                    logger.warn('⚠️ [Executor] Client disconnected, aborting execution');
                    break;
                }

                const step = planSteps[currentStepIndex]!;
                const stepDomain = this.resolveStepDomain(step.allowedTools || []);

                if (this.shouldReuseAcquiredContext(step, stepDomain, acquiredDomains, stepResults)) {
                    const syntheticSummary = `Reused previously acquired ${stepDomain} context instead of repeating acquisition.`;
                    const syntheticResult: StepExecutionResult = {
                        stepIndex: currentStepIndex,
                        stepType: step.stepType,
                        outputKey: step.outputKey,
                        inputKeys: step.inputKeys,
                        status: 'completed',
                        summary: syntheticSummary,
                        data: undefined,
                        toolsUsed: [],
                        successfulToolCalls: 0,
                        failedToolCalls: 0,
                        toolErrors: [],
                        iterationsUsed: 0,
                        durationMs: 0,
                        memoryStored: true
                    };

                    step.status = 'completed';
                    step.result = syntheticSummary;
                    step.completedAt = new Date().toISOString();
                    stepResults.push(syntheticResult);
                    emitter.emit({
                        type: 'step_completed',
                        stepIndex: currentStepIndex,
                        summary: syntheticSummary
                    });
                    currentStepIndex++;
                    continue;
                }

                if (!allowWriteTools && this.containsConfluenceWriteTool(step.allowedTools || [])) {
                    const approvalPrompt = 'Execution paused: this step requires Confluence write access. Enable "Allow Confluence write actions" and retry.';
                    emitter.emit({
                        type: 'approval_required',
                        actionType: 'confluence_write',
                        tools: (step.allowedTools || []).filter((toolName) => CONFLUENCE_WRITE_TOOL_NAMES.has(toolName)),
                        reason: 'Mutating tools require explicit user approval.',
                        prompt: approvalPrompt
                    });
                    emitter.emit({
                        type: 'execution_paused',
                        reason: 'approval_required',
                        resumeHint: 'Retry with allowWriteTools=true to approve this action.'
                    });
                    emitter.emit({
                        type: 'complete',
                        answer: approvalPrompt,
                        sources: [],
                        metadata: {
                            totalSteps: stepResults.length,
                            completedSteps: stepResults.filter(r => r.status === 'completed').length,
                            failedSteps: stepResults.filter(r => r.status === 'failed').length,
                            replans,
                            processingTimeMs: Date.now() - startTime,
                            toolsUsed: [...new Set(allToolsUsed)],
                            memoryKeys: await this.resolveMemoryKeys(options.sessionId, artifactKeys)
                        }
                    });
                    return this.buildPausedResponse(
                        options.conversationId,
                        startTime,
                        approvalPrompt,
                        options.sessionId
                    );
                }

                step.status = 'in_progress';
                step.startedAt = new Date().toISOString();

                emitter.emit({
                    type: 'step_started',
                    stepIndex: currentStepIndex,
                    description: step.description,
                    toolHint: step.toolHint
                });

                logger.info(`🔧 [Executor] Step ${currentStepIndex + 1}/${planSteps.length}: ${step.description}`);

                const inputSnapshots = await this.readStepInputs(step, currentStepIndex, options.sessionId, emitter);

                const stepInstruction = this.buildStepInstruction(
                    userQuery,
                    step,
                    stepResults,
                    inputSnapshots
                );

                const stepResult = await this.executeStepWithProgress(
                    stepInstruction,
                    step,
                    currentStepIndex,
                    emitter,
                    options
                );

                if (stepResult.status === 'completed' && requireStepArtifacts && !this.isSynthesisStep(step.stepType)) {
                    if (!step.outputKey) {
                        stepResult.status = 'failed';
                        stepResult.error = 'Step completed but outputKey is missing; cannot persist intermediate artifact.';
                    } else {
                        const artifactStore = await this.persistStepArtifact(
                            options.sessionId,
                            step,
                            stepResult,
                            currentStepIndex,
                            emitter
                        );

                        if (artifactStore.success) {
                            stepResult.memoryStored = true;
                            artifactKeys.add(step.outputKey);
                        } else {
                            stepResult.status = 'failed';
                            stepResult.error = artifactStore.error || 'Failed to persist intermediate artifact.';
                            stepResult.memoryStored = false;
                            stepResult.toolErrors.push(stepResult.error);
                        }
                    }
                } else if (stepResult.status === 'completed') {
                    stepResult.memoryStored = true;
                }

                const replanAssessment = this.evaluateReplanNeed(stepResult);
                stepResult.requiresReplan = replanAssessment.requires;
                stepResult.replanReason = replanAssessment.reason;

                stepResults.push(stepResult);

                if (stepResult.status === 'completed') {
                    step.status = 'completed';
                    step.result = stepResult.summary;
                    step.completedAt = new Date().toISOString();
                    allToolsUsed.push(...stepResult.toolsUsed);
                    if (stepDomain && this.isAcquisitionStep(step, stepResult)) {
                        acquiredDomains.add(stepDomain);
                    }

                    emitter.emit({
                        type: 'step_completed',
                        stepIndex: currentStepIndex,
                        summary: stepResult.summary,
                        data: stepResult.data
                    });

                    await this.appendStepAudit(options.sessionId, step, stepResult, 'completed');
                    logger.info(`✅ [Executor] Step ${currentStepIndex + 1} completed`);
                } else {
                    step.status = 'failed';
                    step.error = stepResult.error || 'Unknown error';
                    step.completedAt = new Date().toISOString();

                    emitter.emit({
                        type: 'step_failed',
                        stepIndex: currentStepIndex,
                        error: step.error,
                        willRetry: replans < maxReplans
                    });

                    await this.appendStepAudit(options.sessionId, step, stepResult, 'failed');
                    logger.warn(`❌ [Executor] Step ${currentStepIndex + 1} failed: ${step.error}`);
                }

                // ============================================================
                // PHASE 2.5: REPLAN CHECK
                // ============================================================
                if (stepResult.requiresReplan && replans < maxReplans) {
                    logger.info(`🔄 [Replanner] Replanning triggered: ${stepResult.replanReason}`);
                    replans++;
                    planVersion++;
                    const replaceCurrentStep = this.shouldReplaceCurrentStep(stepResult);
                    const completedStepCount = replaceCurrentStep ? currentStepIndex : currentStepIndex + 1;

                    emitter.emit({
                        type: 'step_progress',
                        stepIndex: currentStepIndex,
                        detail: `Replanning due to: ${stepResult.replanReason || 'step failure'}`,
                        phase: 'replan'
                    });

                    const revisedPlan = await this.replan(
                        userQuery,
                        planSteps,
                        stepResults,
                        currentStepIndex,
                        stepResult.replanReason || 'Step result requires decomposition adjustment',
                        Array.from(artifactKeys),
                        completedStepCount,
                        replaceCurrentStep,
                        options
                    );

                    const completedSteps = planSteps.slice(0, completedStepCount);
                    const maxRemaining = Math.max(0, maxSteps - completedStepCount);
                    const revisedSteps = revisedPlan.steps.slice(0, maxRemaining);

                    const newSteps: PlanStep[] = revisedSteps.map((stepDef, idx) => ({
                        index: completedSteps.length + idx,
                        description: stepDef.description,
                        stepType: stepDef.stepType,
                        toolHint: stepDef.toolHint,
                        allowedTools: stepDef.allowedTools,
                        inputKeys: stepDef.inputKeys,
                        outputKey: stepDef.outputKey,
                        expectedOutput: stepDef.expectedOutput,
                        successCriteria: stepDef.successCriteria,
                        status: 'pending'
                    }));

                    planSteps.length = 0;
                    planSteps.push(...completedSteps, ...newSteps);

                    emitter.emit({
                        type: 'replanning',
                        reason: stepResult.replanReason || 'Adapting plan based on step findings',
                        newPlan: { steps: planSteps },
                        planVersion
                    });

                    logger.info(`🔄 [Replanner] New plan has ${newSteps.length} remaining steps`);

                    if (replaceCurrentStep && newSteps.length > 0) {
                        logger.info(`🔁 [Replanner] Replaced step ${currentStepIndex + 1}; retrying with revised decomposition`);
                        continue;
                    }
                }

                currentStepIndex++;

                // Safety: prevent runaway execution
                if (currentStepIndex > maxSteps + maxReplans * 3) {
                    logger.warn('⚠️ [Executor] Max step limit reached, forcing synthesis');
                    break;
                }
            }

            // ================================================================
            // PHASE 3: SYNTHESIS
            // ================================================================
            if (emitter.isClosed()) {
                return this.buildAbortedResponse(options.conversationId, startTime);
            }

            emitter.emit({ type: 'synthesizing' });
            logger.info('📝 [Synthesizer] Composing final answer...');

            const finalAnswer = await this.synthesize(userQuery, stepResults, options);
            const processingTimeMs = Date.now() - startTime;

            const completedSteps = stepResults.filter(r => r.status === 'completed').length;
            const failedSteps = stepResults.filter(r => r.status === 'failed').length;
            const uniqueTools = [...new Set(allToolsUsed)];
            const memoryKeys = await this.resolveMemoryKeys(options.sessionId, artifactKeys);

            const metadata = {
                totalSteps: stepResults.length,
                completedSteps,
                failedSteps,
                replans,
                processingTimeMs,
                toolsUsed: uniqueTools,
                memoryKeys
            };

            emitter.emit({
                type: 'complete',
                answer: finalAnswer,
                sources: [],
                metadata
            });

            logger.info(`✅ [PlannerExecutor] Complete in ${processingTimeMs}ms — ${completedSteps}/${stepResults.length} steps succeeded`);

            const response: MCPResponse & { conversationId: string } = {
                answer: finalAnswer,
                sources: this.extractSourcesFromResults(stepResults),
                processingTimeMs,
                chunksProcessed: completedSteps,
                metadata: {
                    toolName: uniqueTools[uniqueTools.length - 1] || 'planner_executor',
                    totalChunks: stepResults.length,
                    successfulChunks: completedSteps,
                    failedChunks: failedSteps,
                    totalTokensProcessed: 0,
                    parallelProcessingTime: processingTimeMs,
                    aggregationTime: 0,
                    toolsUsed: uniqueTools,
                    memoryKeys,
                    sessionId: options.sessionId,
                    iterations: stepResults.reduce((sum, r) => sum + r.iterationsUsed, 0)
                },
                conversationId: options.conversationId
            };

            return response;

        } catch (error: any) {
            logger.error('❌ [PlannerExecutor] Fatal error:', error);

            if (!emitter.isClosed()) {
                emitter.emit({
                    type: 'error',
                    message: error.message || 'An unexpected error occurred',
                    recoverable: false
                });
            }

            throw error;
        }
    }

    // ========================================================================
    // PLAN GENERATION
    // ========================================================================

    private async generatePlan(
        userQuery: string,
        options: PlannerExecutorOptions,
        memoryContext: PlanningMemoryContext,
        planningStepBudget: number,
        queryIntent: QueryIntent,
        strategy: ExecutionStrategy,
        allowWriteTools: boolean
    ): Promise<GeneratedPlan> {
        const availableTools = await mcpService.getAvailableTools();
        const availableToolNames = availableTools.map((tool) => tool.function.name);
        const toolCatalog = this.buildToolCatalog(availableToolNames);
        const defaultToolsByStepType = this.buildDefaultToolsByStepType(queryIntent, toolCatalog, allowWriteTools);
        if (strategy === 'direct') {
            return this.buildDirectPlan(queryIntent, defaultToolsByStepType);
        }
        const toolDescriptions = availableTools.map(tool =>
            `- ${tool.function.name}: ${tool.function.description}`
        ).join('\n');
        const memoryContextText = this.toPlanningMemoryContextText(memoryContext);
        const intentGuardrails = `- consistencyAcrossMonths=${queryIntent.consistencyAcrossMonths}
- growthTrend=${queryIntent.growthTrend}
- asksForCounts=${queryIntent.asksForCounts}
- mentionsGithub=${queryIntent.mentionsGithub}
- mentionsConfluence=${queryIntent.mentionsConfluence}
- mentionsData=${queryIntent.mentionsData}
- requestsConfluenceWrite=${queryIntent.requestsConfluenceWrite}`;
        const toolRoutingGuidance = this.buildToolRoutingGuidance(queryIntent, toolCatalog, defaultToolsByStepType);
        const recentUserContext = options.conversationHistory
            ?.filter((msg) => msg.role === 'user')
            .slice(-3)
            .map((msg) => `user: ${msg.content}`)
            .join('\n');

        const planningPrompt = `You are a decomposition planner for a multi-tool MCP assistant.

Available tools:
${toolDescriptions}

User question:
"${userQuery}"

${recentUserContext ? `Recent user context:\n${recentUserContext}` : ''}

Session memory snapshot:
${memoryContextText}

Detected query intent:
${intentGuardrails}

Tool routing guidance:
${toolRoutingGuidance}

Goal:
- Break complex work into atomic, dependency-aware steps.
- Prefer many small, reliable steps over a few large fragile steps.
- Every non-synthesis step should produce an explicit outputKey.
- Every non-synthesis step must be executable with available tools and include allowedTools.
- Use inputKeys to reference earlier step outputKeys.
- Do not create "ask user for artifacts" steps when a tool can gather that information directly.
- Route tools by user intent:
  - GitHub/repository/code analysis → use get_repository_code.
  - Confluence/docs/wiki/process lookup → use search_confluence and/or confluence_* tools.
  - Structured database metrics/tables → use text2sql_* tools.
- Do not use mutating tools (for example confluence_create_page/confluence_update_page) unless the user explicitly asks to create/update content.
- Do not default to text2sql unless the question is actually data/table/SQL oriented.
- For SQL tasks, one query step = one analytical objective (no mega-query).
- Keep calculations inside tools (no host-side compute assumptions).
- Reuse existing memory artifacts when they already contain needed table/schema/domain/filter context; do not repeat discovery/schema/domain steps unless the current question requires new context.
- Do not carry analytical constraints from prior turns unless they are explicitly requested in the current user question.
- If consistencyAcrossMonths=true and growthTrend=false, plan for "present in every available month" analysis; do NOT switch to increasing/growth filters.
- Keep the plan as short as possible while still reliable.
- Return between ${strategy === 'deep' ? 2 : 1} and ${planningStepBudget} steps.

Allowed stepType values:
triage | acquire | analyze | validate | synthesize | discovery | schema | domain_rules | value_validation | query | verification | synthesis

Return strict JSON only (no markdown, no code fences):
{
  "reasoning": "short rationale",
  "estimatedComplexity": "low|medium|high",
  "steps": [
    {
      "description": "Atomic step instruction",
      "stepType": "query",
      "toolHint": "${defaultToolsByStepType.query[0] ?? 'use-most-relevant-tool'}",
      "allowedTools": ${JSON.stringify(defaultToolsByStepType.query)},
      "inputKeys": ["prior_artifact_key"],
      "outputKey": "new_artifact_key",
      "expectedOutput": "what this produces",
      "successCriteria": "what must be true"
    }
  ]
}`;

        const response = await azureOpenAIService.getChatCompletion(
            [
                { role: 'system', content: 'You are a planning agent. Respond with valid JSON only.' },
                { role: 'user', content: planningPrompt }
            ],
            { temperature: 0.25 }
        );

        const responseText = typeof response === 'string'
            ? response
            : response?.choices?.[0]?.message?.content ?? '';

        try {
            const parsed = JSON.parse(this.cleanJsonResponse(responseText)) as Partial<GeneratedPlan>;
            const normalized = this.normalizeGeneratedPlan(
                parsed,
                planningStepBudget,
                availableToolNames,
                defaultToolsByStepType,
                queryIntent
            );
            return this.optimizePlanUsingMemory(normalized, memoryContext, queryIntent, planningStepBudget);
        } catch {
            logger.warn('⚠️ [Planner] Failed to parse plan JSON, using fallback plan');
            return this.fallbackPlan(memoryContext, planningStepBudget, queryIntent, defaultToolsByStepType);
        }
    }

    private detectQueryIntent(userQuery: string): QueryIntent {
        const normalized = userQuery.toLowerCase();
        const consistencySignals = [
            'consisten',
            'every month',
            'all months',
            'throughout 2026',
            'throughout the year',
            'present in each month',
            'present in all months'
        ];
        const growthSignals = [
            'growth',
            'growing',
            'increasing',
            'increase',
            'mom',
            'month-over-month',
            'trend'
        ];
        const githubSignals = [
            'github',
            'github.com',
            'repository',
            'repo',
            'pull request',
            'pr ',
            'commit',
            'branch',
            'codebase',
            'source code'
        ];
        const confluenceSignals = [
            'confluence',
            'wiki',
            'runbook',
            'documentation',
            'sop',
            'process doc',
            'knowledge base',
            'space',
            'page'
        ];
        const confluenceWriteSignals = [
            'create confluence',
            'create page',
            'update confluence',
            'update page',
            'append to page',
            'publish to confluence',
            'write to confluence'
        ];
        const dataSignals = [
            'sql',
            'table',
            'column',
            'database',
            'mje',
            'catm',
            'atr',
            'journal entry',
            'reconciliation',
            'ledger',
            'kpi',
            'metric',
            'count',
            'how many',
            'sum',
            'average',
            'trend'
        ];

        return {
            consistencyAcrossMonths: consistencySignals.some((signal) => normalized.includes(signal)),
            growthTrend: growthSignals.some((signal) => normalized.includes(signal)),
            asksForCounts: normalized.includes('count') || normalized.includes('how many'),
            mentionsGithub: githubSignals.some((signal) => normalized.includes(signal)),
            mentionsConfluence: confluenceSignals.some((signal) => normalized.includes(signal)),
            mentionsData: dataSignals.some((signal) => normalized.includes(signal)),
            requestsConfluenceWrite: confluenceWriteSignals.some((signal) => normalized.includes(signal))
        };
    }

    private triageRequest(
        userQuery: string,
        queryIntent: QueryIntent,
        mode: AnalysisMode,
        allowWriteTools: boolean,
        maxSteps: number
    ): TriageResult {
        const normalized = userQuery.toLowerCase();
        const complexitySignals = [
            'across',
            'compare',
            'end to end',
            'deep dive',
            'publish',
            'architecture',
            'detailed',
            'step by step',
            'multiple'
        ];

        const complexityScore = complexitySignals.reduce((score, signal) => {
            return score + (normalized.includes(signal) ? 1 : 0);
        }, 0);

        const complexity: 'simple' | 'medium' | 'high' =
            complexityScore >= 3 || normalized.length > 220 ? 'high' :
                complexityScore >= 1 || normalized.length > 120 ? 'medium' : 'simple';

        let strategy: ExecutionStrategy;
        if (mode === 'fast') {
            strategy = complexity === 'high' ? 'compact' : 'direct';
        } else if (mode === 'deep') {
            strategy = 'deep';
        } else {
            strategy = complexity === 'simple' ? 'direct' : complexity === 'medium' ? 'compact' : 'deep';
        }

        if (maxSteps <= 2 && strategy !== 'direct') {
            strategy = 'direct';
        }

        const domains: Array<'github' | 'confluence' | 'data' | 'general'> = [];
        if (queryIntent.mentionsGithub) domains.push('github');
        if (queryIntent.mentionsConfluence) domains.push('confluence');
        if (queryIntent.mentionsData) domains.push('data');
        if (domains.length === 0) domains.push('general');

        const clarificationQuestions: ClarificationQuestion[] = [];
        if (queryIntent.mentionsGithub && !this.hasRepositoryReference(userQuery)) {
            clarificationQuestions.push({
                field: 'repositoryName',
                question: 'Please share the GitHub repository URL or owner/repo name to analyze.',
                example: 'https://github.com/org/repo'
            });
        }
        if (queryIntent.requestsConfluenceWrite && !this.hasConfluenceSpaceHint(userQuery)) {
            clarificationQuestions.push({
                field: 'spaceKey',
                question: 'Please provide the Confluence space key where the content should be published.',
                example: 'CLOUDPLATFORMSERVICES'
            });
        }

        return {
            mode,
            strategy,
            complexity,
            domains,
            clarificationQuestions,
            needsWriteApproval: queryIntent.requestsConfluenceWrite && !allowWriteTools
        };
    }

    private hasRepositoryReference(userQuery: string): boolean {
        const githubUrlPattern = /https?:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+/i;
        const ownerRepoPattern = /\b[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\b/;
        return githubUrlPattern.test(userQuery) || ownerRepoPattern.test(userQuery);
    }

    private hasConfluenceSpaceHint(userQuery: string): boolean {
        const explicitSpacePattern = /\bspace\s*(key|id)\s*[:=]\s*[A-Za-z0-9~_-]+\b/i;
        const knownSpacePattern = /\b(CLOUDPLATFORMSERVICES|NCRSecureSDLC|CTDEA|GAssist|EA|~[A-Za-z0-9]+)\b/;
        return explicitSpacePattern.test(userQuery) || knownSpacePattern.test(userQuery);
    }

    private buildToolCatalog(availableToolNames: string[]): ToolCatalog {
        const allTools = this.uniqueTools(availableToolNames);
        const nonMemoryTools = allTools.filter((toolName) => !toolName.startsWith(MEMORY_TOOL_PREFIX));

        return {
            allTools,
            nonMemoryTools,
            text2sqlTools: nonMemoryTools.filter((toolName) => toolName.startsWith(TEXT2SQL_TOOL_PREFIX)),
            githubTools: nonMemoryTools.filter(
                (toolName) => KNOWN_GITHUB_TOOL_NAMES.has(toolName) || toolName.startsWith('github_')
            ),
            confluenceTools: nonMemoryTools.filter(
                (toolName) => KNOWN_CONFLUENCE_TOOL_NAMES.has(toolName) || toolName.startsWith('confluence_')
            ),
            confluenceReadTools: nonMemoryTools.filter(
                (toolName) =>
                    (KNOWN_CONFLUENCE_TOOL_NAMES.has(toolName) || toolName.startsWith('confluence_')) &&
                    !CONFLUENCE_WRITE_TOOL_NAMES.has(toolName)
            ),
            confluenceWriteTools: nonMemoryTools.filter((toolName) => CONFLUENCE_WRITE_TOOL_NAMES.has(toolName))
        };
    }

    private buildDefaultToolsByStepType(
        queryIntent: QueryIntent,
        toolCatalog: ToolCatalog,
        allowWriteTools: boolean = false
    ): Record<PlanStepType, string[]> {
        const availableSet = new Set(toolCatalog.nonMemoryTools);

        const text2sqlDefaults: Record<PlanStepType, string[]> = {
            triage: [],
            acquire: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.acquire, availableSet),
            analyze: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.analyze, availableSet),
            validate: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.validate, availableSet),
            synthesize: [],
            discovery: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.discovery, availableSet),
            schema: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.schema, availableSet),
            domain_rules: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.domain_rules, availableSet),
            value_validation: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.value_validation, availableSet),
            query: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.query, availableSet),
            verification: this.filterToolCandidates(TEXT2SQL_TOOLS_BY_STEP_TYPE.verification, availableSet),
            synthesis: []
        };

        const queryToolCandidates: string[] = [];
        if (queryIntent.mentionsGithub) {
            queryToolCandidates.push(...toolCatalog.githubTools);
        }
        if (queryIntent.mentionsConfluence) {
            const confluenceToolsForIntent = queryIntent.requestsConfluenceWrite && allowWriteTools
                ? toolCatalog.confluenceTools
                : (toolCatalog.confluenceReadTools.length > 0 ? toolCatalog.confluenceReadTools : toolCatalog.confluenceTools);
            queryToolCandidates.push(...confluenceToolsForIntent);
        }
        if (queryIntent.mentionsData) {
            queryToolCandidates.push(...text2sqlDefaults.query);
        }

        const fallbackToolPool = toolCatalog.nonMemoryTools.length > 0
            ? toolCatalog.nonMemoryTools
            : this.uniqueTools(Object.values(TEXT2SQL_TOOLS_BY_STEP_TYPE).flat());

        const primaryQueryTools = this.uniqueTools(
            queryToolCandidates.length > 0 ? queryToolCandidates : fallbackToolPool
        );
        const primaryVerificationTools = this.uniqueTools(
            primaryQueryTools.length > 0 ? primaryQueryTools : fallbackToolPool
        );

        const dataIntentWithText2Sql = queryIntent.mentionsData && text2sqlDefaults.query.length > 0;
        const discoveryTools = dataIntentWithText2Sql
            ? (text2sqlDefaults.discovery.length > 0 ? text2sqlDefaults.discovery : primaryQueryTools)
            : primaryQueryTools;
        const schemaTools = dataIntentWithText2Sql
            ? (text2sqlDefaults.schema.length > 0 ? text2sqlDefaults.schema : discoveryTools)
            : discoveryTools;
        const domainRulesTools = dataIntentWithText2Sql
            ? (text2sqlDefaults.domain_rules.length > 0 ? text2sqlDefaults.domain_rules : discoveryTools)
            : discoveryTools;
        const valueValidationTools = dataIntentWithText2Sql
            ? (text2sqlDefaults.value_validation.length > 0 ? text2sqlDefaults.value_validation : discoveryTools)
            : discoveryTools;
        const normalizeAcquire = this.uniqueTools(discoveryTools.length > 0 ? discoveryTools : fallbackToolPool);
        const normalizeAnalyze = this.uniqueTools(primaryQueryTools.length > 0 ? primaryQueryTools : fallbackToolPool);
        const normalizeValidate = this.uniqueTools(primaryVerificationTools.length > 0 ? primaryVerificationTools : fallbackToolPool);

        return {
            triage: normalizeAcquire,
            acquire: normalizeAcquire,
            analyze: normalizeAnalyze,
            validate: normalizeValidate,
            synthesize: [],
            discovery: normalizeAcquire,
            schema: this.uniqueTools(schemaTools.length > 0 ? schemaTools : fallbackToolPool),
            domain_rules: this.uniqueTools(domainRulesTools.length > 0 ? domainRulesTools : fallbackToolPool),
            value_validation: this.uniqueTools(valueValidationTools.length > 0 ? valueValidationTools : fallbackToolPool),
            query: normalizeAnalyze,
            verification: normalizeValidate,
            synthesis: []
        };
    }

    private buildToolRoutingGuidance(
        queryIntent: QueryIntent,
        toolCatalog: ToolCatalog,
        defaults: Record<PlanStepType, string[]>
    ): string {
        const detectedDomains: string[] = [];
        if (queryIntent.mentionsGithub) detectedDomains.push('github');
        if (queryIntent.mentionsConfluence) detectedDomains.push('confluence');
        if (queryIntent.mentionsData) detectedDomains.push('data');

        return [
            `- detectedDomains=${detectedDomains.length > 0 ? detectedDomains.join(', ') : 'none (use best-fit tools)'}`,
            `- preferredQueryTools=${defaults.query.length > 0 ? defaults.query.join(', ') : 'none'}`,
            `- availableGithubTools=${toolCatalog.githubTools.length > 0 ? toolCatalog.githubTools.join(', ') : 'none'}`,
            `- availableConfluenceTools=${toolCatalog.confluenceTools.length > 0 ? toolCatalog.confluenceTools.join(', ') : 'none'}`,
            `- confluenceReadTools=${toolCatalog.confluenceReadTools.length > 0 ? toolCatalog.confluenceReadTools.join(', ') : 'none'}`,
            `- confluenceWriteTools=${toolCatalog.confluenceWriteTools.length > 0 ? toolCatalog.confluenceWriteTools.join(', ') : 'none'}`,
            `- requestsConfluenceWrite=${queryIntent.requestsConfluenceWrite}`,
            `- availableText2SqlTools=${toolCatalog.text2sqlTools.length > 0 ? toolCatalog.text2sqlTools.join(', ') : 'none'}`
        ].join('\n');
    }

    private filterToolCandidates(candidates: string[], availableTools: Set<string>): string[] {
        return this.uniqueTools(candidates.filter((toolName) => availableTools.has(toolName)));
    }

    private uniqueTools(tools: string[]): string[] {
        return [...new Set(tools.filter((toolName) => toolName.trim().length > 0))];
    }

    private derivePlanningStepBudget(
        userQuery: string,
        memoryContext: PlanningMemoryContext,
        maxSteps: number,
        strategy: ExecutionStrategy
    ): number {
        if (strategy === 'direct') {
            return 1;
        }

        let budget = strategy === 'compact' ? 3 : 6;
        const normalized = userQuery.toLowerCase();

        const complexitySignals = [
            'deeper',
            'breakdown',
            'across',
            'throughout',
            'each month',
            'for each',
            'separately',
            'compare',
            'trend'
        ];
        if (complexitySignals.some((signal) => normalized.includes(signal))) {
            budget += 1;
        }
        if (normalized.length > 180) {
            budget += 1;
        }

        const reuseSignals = [
            memoryContext.hasTableInventory,
            memoryContext.hasSchemaContext,
            memoryContext.hasDomainRulesContext,
            memoryContext.hasValidatedFilters
        ].filter(Boolean).length;

        if (reuseSignals >= 3) {
            budget -= 2;
        } else if (reuseSignals >= 1) {
            budget -= 1;
        }

        if (memoryContext.availableKeys.length >= 8) {
            budget -= 1;
        }

        const upperBound = strategy === 'compact' ? Math.min(3, maxSteps) : maxSteps;
        const lowerBound = strategy === 'deep' ? 2 : 1;
        return Math.max(lowerBound, Math.min(upperBound, budget));
    }

    private async buildPlanningMemoryContext(sessionId: string): Promise<PlanningMemoryContext> {
        const emptyContext: PlanningMemoryContext = {
            availableKeys: [],
            keyPreviews: [],
            hasTableInventory: false,
            hasSchemaContext: false,
            hasDomainRulesContext: false,
            hasValidatedFilters: false
        };

        try {
            const memory = await mcpService.listMemoryKeys(sessionId);
            const availableKeys = memory.keys;
            if (availableKeys.length === 0) {
                return emptyContext;
            }

            const preferredKeys = [
                'table_inventory',
                'schema_context',
                'domain_rules_context',
                'validated_filters',
                'primary_query_result',
                'verification_result',
                'replan_baseline_result',
                'replan_verification_result',
                'user_query'
            ];
            const previewKeys: string[] = [];
            for (const key of preferredKeys) {
                if (availableKeys.includes(key)) {
                    previewKeys.push(key);
                }
            }
            for (const key of availableKeys) {
                if (previewKeys.length >= 6) {
                    break;
                }
                if (!previewKeys.includes(key)) {
                    previewKeys.push(key);
                }
            }

            const keyPreviews: Array<{ key: string; preview: string }> = [];
            for (const key of previewKeys.slice(0, 6)) {
                try {
                    const value = await mcpService.retrieveMemoryValue(sessionId, key);
                    if (value.found) {
                        keyPreviews.push({ key, preview: this.toPreview(value.value) });
                    }
                } catch {
                    // ignore retrieval errors for planner context hydration
                }
            }

            return {
                availableKeys,
                keyPreviews,
                hasTableInventory: availableKeys.includes('table_inventory'),
                hasSchemaContext: availableKeys.includes('schema_context'),
                hasDomainRulesContext: availableKeys.includes('domain_rules_context'),
                hasValidatedFilters: availableKeys.includes('validated_filters')
            };
        } catch {
            return emptyContext;
        }
    }

    private toPlanningMemoryContextText(memoryContext: PlanningMemoryContext): string {
        const keyList = memoryContext.availableKeys.length > 0
            ? memoryContext.availableKeys.join(', ')
            : 'none';
        const previewLines = memoryContext.keyPreviews.length > 0
            ? memoryContext.keyPreviews.map(({ key, preview }) => `- ${key}: ${preview}`).join('\n')
            : '- none';

        return `Available keys: ${keyList}
Reusable context flags:
- hasTableInventory=${memoryContext.hasTableInventory}
- hasSchemaContext=${memoryContext.hasSchemaContext}
- hasDomainRulesContext=${memoryContext.hasDomainRulesContext}
- hasValidatedFilters=${memoryContext.hasValidatedFilters}
Key previews:
${previewLines}`;
    }

    private optimizePlanUsingMemory(
        plan: GeneratedPlan,
        memoryContext: PlanningMemoryContext,
        queryIntent: QueryIntent,
        maxSteps: number
    ): GeneratedPlan {
        const dynamicKeys = new Set(memoryContext.availableKeys);
        const optimizedSteps: GeneratedPlan['steps'] = [];

        for (const step of plan.steps) {
            if (this.shouldSkipStepDueToMemory(step.stepType, dynamicKeys, queryIntent)) {
                continue;
            }

            const alignedDescription = this.alignTextWithIntent(step.description, queryIntent);
            optimizedSteps.push({
                ...step,
                description: alignedDescription ?? step.description,
                expectedOutput: this.alignTextWithIntent(step.expectedOutput, queryIntent),
                successCriteria: this.alignTextWithIntent(step.successCriteria, queryIntent)
            });

            if (step.outputKey) {
                dynamicKeys.add(step.outputKey);
            }
            if (optimizedSteps.length >= maxSteps) {
                break;
            }
        }

        if (optimizedSteps.length === 0) {
            return this.fallbackPlan(memoryContext, maxSteps, queryIntent);
        }

        return {
            ...plan,
            steps: optimizedSteps
        };
    }

    private shouldSkipStepDueToMemory(
        stepType: PlanStepType,
        availableKeys: Set<string>,
        queryIntent: QueryIntent
    ): boolean {
        if (!queryIntent.mentionsData || queryIntent.mentionsGithub || queryIntent.mentionsConfluence) {
            return false;
        }

        if (stepType === 'discovery') {
            return availableKeys.has('table_inventory') || availableKeys.has('schema_context');
        }
        if (stepType === 'schema') {
            return availableKeys.has('schema_context');
        }
        if (stepType === 'domain_rules') {
            return availableKeys.has('domain_rules_context');
        }
        if (stepType === 'value_validation') {
            return availableKeys.has('validated_filters');
        }
        return false;
    }

    private alignTextWithIntent(text: string | undefined, queryIntent: QueryIntent): string | undefined {
        if (!text) {
            return text;
        }
        if (queryIntent.consistencyAcrossMonths && !queryIntent.growthTrend) {
            return text
                .replace(/strictly increasing/ig, 'present in every available month')
                .replace(/\b(increasing|growth|mo[mM])\b/ig, 'consistent-presence');
        }
        return text;
    }

    // ========================================================================
    // STEP EXECUTION
    // ========================================================================

    private async executeStepWithProgress(
        stepInstruction: string,
        step: PlanStep,
        stepIndex: number,
        emitter: SSEEmitter,
        options: PlannerExecutorOptions
    ): Promise<StepExecutionResult> {
        const startTime = Date.now();

        const result = await mcpService.executeStep(stepInstruction, {
            sessionId: options.sessionId,
            temperature: options.temperature ?? 0.2,
            maxIterations: options.maxIterationsPerStep ?? MAX_ITERATIONS_PER_STEP,
            conversationHistory: options.conversationHistory,
            allowedToolNames: step.allowedTools,
            requireToolCall: !this.isSynthesisStep(step.stepType),
            failOnAnyToolError: !this.isSynthesisStep(step.stepType),
            onToolCall: (toolName) => {
                if (!emitter.isClosed()) {
                    emitter.emit({
                        type: 'step_progress',
                        stepIndex,
                        detail: `Calling ${toolName}...`,
                        phase: 'tool_call',
                        toolName,
                        outputKey: step.outputKey
                    });
                }
            },
            onToolResult: (toolName) => {
                if (!emitter.isClosed()) {
                    emitter.emit({
                        type: 'step_progress',
                        stepIndex,
                        detail: `${toolName} returned results`,
                        phase: 'tool_result',
                        toolName,
                        outputKey: step.outputKey
                    });
                }
            }
        });

        const durationMs = Date.now() - startTime;

        return {
            stepIndex,
            stepType: step.stepType,
            outputKey: step.outputKey,
            inputKeys: step.inputKeys,
            status: result.success ? 'completed' : 'failed',
            summary: result.answer,
            data: result.toolCallRecords.length > 0
                ? result.toolCallRecords[result.toolCallRecords.length - 1]?.output
                : undefined,
            error: result.error,
            toolsUsed: result.toolsUsed,
            successfulToolCalls: result.successfulToolCalls,
            failedToolCalls: result.failedToolCalls,
            toolErrors: result.toolErrors,
            iterationsUsed: result.iterationsUsed,
            durationMs,
            memoryStored: false
        };
    }

    // ========================================================================
    // REPLANNING
    // ========================================================================

    private async replan(
        userQuery: string,
        currentPlan: PlanStep[],
        stepResults: StepExecutionResult[],
        lastStepIndex: number,
        reason: string,
        artifactKeys: string[],
        completedStepCount: number,
        replaceCurrentStep: boolean,
        options: PlannerExecutorOptions
    ): Promise<GeneratedPlan> {
        const availableTools = await mcpService.getAvailableTools();
        const availableToolNames = availableTools.map((tool) => tool.function.name);
        const queryIntent = this.detectQueryIntent(userQuery);
        const toolCatalog = this.buildToolCatalog(availableToolNames);
        const defaultToolsByStepType = this.buildDefaultToolsByStepType(
            queryIntent,
            toolCatalog,
            options.allowWriteTools ?? false
        );
        const toolDescriptions = availableTools
            .map((tool) => `- ${tool.function.name}: ${tool.function.description}`)
            .join('\n');

        const completedStepsSummary = stepResults.map((result) =>
            `Step ${result.stepIndex + 1} [${result.stepType}] (${result.status}) outputKey=${result.outputKey ?? 'none'}: ${result.summary}`
        ).join('\n');

        const remainingSteps = currentPlan
            .slice(replaceCurrentStep ? lastStepIndex : lastStepIndex + 1)
            .map(step => `${step.stepType}:${step.description}`)
            .join(' | ');

        const replanPrompt = `You are replanning a multi-step workflow for a multi-tool MCP assistant.

Available tools:
${toolDescriptions}

Original question:
"${userQuery}"

Replan reason:
${reason}

Completed steps:
${completedStepsSummary || 'none'}

Known artifact keys:
${artifactKeys.length > 0 ? artifactKeys.join(', ') : 'none'}

Remaining steps from old plan:
${remainingSteps || 'none'}

Requirements for revised plan:
- Return remaining work only (do not repeat completed steps).
- ${replaceCurrentStep ? 'Replace the current blocked step first, then continue with follow-up steps.' : 'Continue from the next step onward.'}
- Keep steps atomic and decomposition-friendly.
- Every non-synthesis step must produce an outputKey.
- Every non-synthesis step must include allowedTools containing only available tools.
- Use inputKeys to chain from existing artifact keys.
- Route tools by question intent:
  - GitHub/repository/code analysis → get_repository_code.
  - Confluence/docs/wiki/process lookup → search_confluence and/or confluence_* tools.
  - Structured database metrics/tables → text2sql_* tools.
- Do not use mutating tools (for example confluence_create_page/confluence_update_page) unless the user explicitly asks to create/update content.
- Do not default to text2sql unless the current question is actually data/table/SQL oriented.
- If using SQL, avoid monolithic SQL. Use smaller query/verification steps.
- Keep all calculations inside tools (no host-side compute assumptions).

Allowed stepType values:
triage | acquire | analyze | validate | synthesize | discovery | schema | domain_rules | value_validation | query | verification | synthesis

Return strict JSON only:
{
  "reasoning": "why revised",
  "estimatedComplexity": "low|medium|high",
  "steps": [
    {
      "description": "Atomic step instruction",
      "stepType": "query",
      "toolHint": "${defaultToolsByStepType.query[0] ?? 'use-most-relevant-tool'}",
      "allowedTools": ${JSON.stringify(defaultToolsByStepType.query)},
      "inputKeys": ["known_key"],
      "outputKey": "new_key",
      "expectedOutput": "expected output",
      "successCriteria": "success condition"
    }
  ]
}`;

        const response = await azureOpenAIService.getChatCompletion(
            [
                { role: 'system', content: 'You are a replanning agent. Respond with valid JSON only.' },
                { role: 'user', content: replanPrompt }
            ],
            { temperature: 0.25 }
        );

        const responseText = typeof response === 'string'
            ? response
            : response?.choices?.[0]?.message?.content ?? '';

        try {
            const parsed = JSON.parse(this.cleanJsonResponse(responseText)) as Partial<GeneratedPlan>;
            const remainingCapacity = Math.max(0, (options.maxSteps ?? MAX_STEPS) - completedStepCount);
            if (remainingCapacity <= 0) {
                return { reasoning: 'No capacity for additional steps', estimatedComplexity: 'low', steps: [] };
            }
            return this.normalizeGeneratedPlan(
                parsed,
                remainingCapacity,
                availableToolNames,
                defaultToolsByStepType,
                queryIntent
            );
        } catch {
            logger.warn('⚠️ [Replanner] Failed to parse revised plan JSON, using fallback revised plan');
            return this.buildFallbackReplanPlan(
                Math.max(0, (options.maxSteps ?? MAX_STEPS) - completedStepCount),
                artifactKeys,
                defaultToolsByStepType
            );
        }
    }

    // ========================================================================
    // SYNTHESIS
    // ========================================================================

    private async synthesize(
        userQuery: string,
        stepResults: StepExecutionResult[],
        options: PlannerExecutorOptions
    ): Promise<string> {
        const stepSummaries = stepResults
            .map(result => {
                const status = result.status === 'completed' ? '✅' : '❌';
                const keyInfo = result.outputKey ? ` [key=${result.outputKey}]` : '';
                return `${status} Step ${result.stepIndex + 1}${keyInfo}: ${result.summary}`;
            })
            .join('\n');

        const synthesisPrompt = `Using the step outputs below, answer the user question.

User question:
"${userQuery}"

Step outputs:
${stepSummaries}

Instructions:
- Synthesize results into a concise, data-driven answer.
- Include concrete numbers from successful steps.
- Mention limitations for failed steps.
- Present tabular outputs as markdown tables when useful.
- When trends/comparisons have 3+ numeric points, include a chart block:
  \`\`\`chart
  {"type":"line","title":"Title","data":[{"label":"A","value":10}],"xKey":"label","yKey":"value"}
  \`\`\`
- Do not claim calculations that were not produced by tool outputs.`;

        const synthesisCompletionOptions: ChatCompletionOptions = {
            temperature: 0.25,
            ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {})
        };

        const response = await azureOpenAIService.getChatCompletion(
            [
                { role: 'system', content: 'You are an analytics assistant synthesizing execution results. Keep answers factual and concise.' },
                ...(options.conversationHistory?.slice(-2) || []),
                { role: 'user', content: synthesisPrompt }
            ],
            synthesisCompletionOptions
        );

        if (typeof response === 'string') {
            return response;
        }
        return response?.choices?.[0]?.message?.content ?? 'Analysis complete but final synthesis was unavailable.';
    }

    // ========================================================================
    // HELPERS
    // ========================================================================

    private normalizeGeneratedPlan(
        parsed: Partial<GeneratedPlan>,
        maxSteps: number,
        availableToolNames: string[],
        defaultToolsByStepType: Record<PlanStepType, string[]>,
        queryIntent?: QueryIntent
    ): GeneratedPlan {
        if (!parsed.steps || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
            return this.fallbackPlan(undefined, maxSteps, queryIntent, defaultToolsByStepType);
        }

        const normalizedSteps: GeneratedPlan['steps'] = [];
        let previousOutputKey: string | undefined;

        for (let index = 0; index < parsed.steps.length && normalizedSteps.length < maxSteps; index++) {
            const rawStep = parsed.steps[index] as Record<string, unknown>;
            const stepType = this.normalizeStepType(rawStep.stepType);
            const outputKey = this.normalizeOutputKey(rawStep.outputKey, stepType, normalizedSteps.length);
            const inputKeys = this.normalizeInputKeys(rawStep.inputKeys, previousOutputKey);
            const allowedTools = this.normalizeAllowedTools(
                rawStep.allowedTools,
                stepType,
                availableToolNames,
                defaultToolsByStepType
            );

            normalizedSteps.push({
                description: this.normalizeDescription(rawStep.description, stepType, normalizedSteps.length),
                stepType,
                toolHint: this.normalizeOptionalString(rawStep.toolHint) ?? allowedTools[0],
                allowedTools,
                inputKeys,
                outputKey,
                expectedOutput: this.normalizeOptionalString(rawStep.expectedOutput),
                successCriteria: this.normalizeOptionalString(rawStep.successCriteria)
            });

            previousOutputKey = outputKey;
        }

        if (normalizedSteps.length === 0) {
            return this.fallbackPlan(undefined, maxSteps, queryIntent, defaultToolsByStepType);
        }

        return {
            reasoning: this.normalizeOptionalString(parsed.reasoning) || 'Decomposed plan generated.',
            estimatedComplexity: parsed.estimatedComplexity === 'low' || parsed.estimatedComplexity === 'high' ? parsed.estimatedComplexity : 'medium',
            steps: normalizedSteps
        };
    }

    private normalizeStepType(rawType: unknown): PlanStepType {
        if (typeof rawType === 'string') {
            const normalized = rawType.trim().toLowerCase();
            const aliasMap: Record<string, PlanStepType> = {
                triage: 'discovery',
                acquire: 'discovery',
                analyze: 'query',
                validate: 'verification',
                synthesize: 'synthesis',
                discover: 'discovery',
                discovery: 'discovery',
                schema: 'schema',
                rules: 'domain_rules',
                domain_rules: 'domain_rules',
                domain: 'domain_rules',
                value_validation: 'value_validation',
                value_check: 'value_validation',
                distinct_values: 'value_validation',
                query: 'query',
                sql: 'query',
                verification: 'verification',
                verify: 'verification',
                synthesis: 'synthesis',
                summarize: 'synthesis'
            };

            if (aliasMap[normalized]) {
                return aliasMap[normalized];
            }
        }

        return 'query';
    }

    private normalizeAllowedTools(
        rawTools: unknown,
        stepType: PlanStepType,
        availableToolNames: string[],
        defaultToolsByStepType: Record<PlanStepType, string[]>
    ): string[] {
        const nonMemoryTools = availableToolNames.filter((toolName) => !toolName.startsWith(MEMORY_TOOL_PREFIX));
        const availableToolSet = new Set(nonMemoryTools);
        const policyTools = this.uniqueTools(
            (defaultToolsByStepType[stepType] || []).filter((toolName) => availableToolSet.has(toolName))
        );
        const fallback = policyTools.length > 0 ? policyTools : this.uniqueTools(nonMemoryTools);
        const policySet = new Set(fallback);

        if (!Array.isArray(rawTools)) {
            return fallback;
        }

        const normalized = rawTools
            .filter((toolName): toolName is string => typeof toolName === 'string' && toolName.trim().length > 0)
            .map(toolName => toolName.trim())
            .filter(toolName => policySet.has(toolName));

        return normalized.length > 0 ? this.uniqueTools(normalized) : fallback;
    }

    private normalizeInputKeys(rawInputKeys: unknown, previousOutputKey?: string): string[] {
        if (!Array.isArray(rawInputKeys)) {
            return previousOutputKey ? [previousOutputKey] : [];
        }

        const keys = rawInputKeys
            .filter((key): key is string => typeof key === 'string' && key.trim().length > 0)
            .map(key => key.trim());

        if (keys.length === 0 && previousOutputKey) {
            return [previousOutputKey];
        }
        return [...new Set(keys)];
    }

    private normalizeOutputKey(rawOutputKey: unknown, stepType: PlanStepType, index: number): string {
        const fallback = `step_${index + 1}_${stepType}`.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
        if (typeof rawOutputKey !== 'string' || rawOutputKey.trim().length === 0) {
            return fallback;
        }
        return rawOutputKey.trim().replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
    }

    private normalizeDescription(rawDescription: unknown, stepType: PlanStepType, index: number): string {
        if (typeof rawDescription === 'string' && rawDescription.trim().length > 0) {
            return rawDescription.trim();
        }
        return `Execute ${stepType} step ${index + 1}`;
    }

    private normalizeOptionalString(value: unknown): string | undefined {
        if (typeof value === 'string' && value.trim().length > 0) {
            return value.trim();
        }
        return undefined;
    }

    private async persistSessionQuery(sessionId: string, userQuery: string): Promise<void> {
        try {
            await mcpService.storeMemoryValue(sessionId, 'user_query', { query: userQuery, capturedAt: new Date().toISOString() });
        } catch (error) {
            logger.warn(`⚠️ [PlannerExecutor] Failed to persist user query in memory: ${String(error)}`);
        }
    }

    private async readStepInputs(
        step: PlanStep,
        stepIndex: number,
        sessionId: string,
        emitter: SSEEmitter
    ): Promise<MemoryInputSnapshot[]> {
        const inputKeys = step.inputKeys || [];
        const snapshots: MemoryInputSnapshot[] = [];

        for (const key of inputKeys) {
            if (!emitter.isClosed()) {
                emitter.emit({
                    type: 'step_progress',
                    stepIndex,
                    detail: `Loading memory key '${key}'`,
                    phase: 'memory_read',
                    outputKey: key
                });
            }

            try {
                const memory = await mcpService.retrieveMemoryValue(sessionId, key);
                snapshots.push({
                    key,
                    found: memory.found,
                    value: memory.value,
                    preview: memory.found
                        ? this.toPreview(memory.value)
                        : `not found (available: ${(memory.availableKeys || []).join(', ') || 'none'})`,
                    availableKeys: memory.availableKeys || []
                });
            } catch (error: any) {
                snapshots.push({
                    key,
                    found: false,
                    value: null,
                    preview: `memory read error: ${error.message}`,
                    availableKeys: []
                });
            }
        }

        return snapshots;
    }

    private buildStepInstruction(
        userQuery: string,
        step: PlanStep,
        previousResults: StepExecutionResult[],
        inputSnapshots: MemoryInputSnapshot[]
    ): string {
        const contextLines = previousResults
            .slice(-3)
            .map(result => `- Step ${result.stepIndex + 1} [${result.stepType}] (${result.status}): ${result.summary.substring(0, 400)}`)
            .join('\n');

        const inputLines = inputSnapshots.length > 0
            ? inputSnapshots.map(snapshot => `- ${snapshot.key}: ${snapshot.preview}`).join('\n')
            : '- none';

        return `You are executing one atomic step in a decomposition workflow.

Original user query:
"${userQuery}"

Current step:
- stepIndex: ${step.index + 1}
- stepType: ${step.stepType}
- description: ${step.description}
- toolHint: ${step.toolHint || 'none'}
- expectedOutput: ${step.expectedOutput || 'not specified'}
- successCriteria: ${step.successCriteria || 'produce factual output from tool results'}
- outputKey: ${step.outputKey || 'none'}

Input artifacts:
${inputLines}

Recent completed-step context:
${contextLines || '- none'}

Execution rules:
1. Focus only on this step.
2. Use allowed tools to produce factual output.
3. Choose the tool family that matches this step objective (GitHub repo/code, Confluence docs, or text2sql data analysis).
4. If this is SQL work, prefer focused and simple queries over a single monolithic query.
5. Keep calculations in tool calls; do not assume any host-side TypeScript computation layer.
6. If a tool fails, adapt and continue within this step scope.
7. Do not inherit analysis constraints from prior turns unless they appear in the current user query text.
8. Return concise, factual summary based strictly on tool outputs.`;
    }

    private evaluateReplanNeed(stepResult: StepExecutionResult): ReplanAssessment {
        if (stepResult.status === 'failed') {
            return {
                requires: true,
                reason: stepResult.error || 'Step failed'
            };
        }

        const combined = [
            stepResult.summary,
            stepResult.error,
            ...stepResult.toolErrors
        ]
            .filter((value): value is string => typeof value === 'string' && value.length > 0)
            .join(' ')
            .toLowerCase();

        if (!combined) {
            return { requires: false };
        }

        const decompositionSignals = [
            'decompose_required',
            'query complexity too high',
            'complexity too high',
            'break this into multiple simpler queries'
        ];

        if (decompositionSignals.some(signal => combined.includes(signal))) {
            return {
                requires: true,
                reason: 'Complex step detected; replanning into smaller tool-backed steps'
            };
        }

        const blockerSignals = [
            'column not found',
            'table does not exist',
            'table not found',
            'no data found',
            'no results',
            'timed out',
            'timeout',
            'permission denied',
            'validation failed'
        ];

        if (blockerSignals.some(signal => combined.includes(signal))) {
            return {
                requires: true,
                reason: 'Execution blocker detected; replanning with corrected discovery/validation steps'
            };
        }

        return { requires: false };
    }

    private shouldReplaceCurrentStep(stepResult: StepExecutionResult): boolean {
        return Boolean(stepResult.requiresReplan);
    }

    private buildFallbackReplanPlan(
        remainingCapacity: number,
        artifactKeys: string[],
        defaultToolsByStepType: Record<PlanStepType, string[]>
    ): GeneratedPlan {
        if (remainingCapacity <= 0) {
            return { reasoning: 'No capacity for fallback replan steps', estimatedComplexity: 'low', steps: [] };
        }

        const latestArtifactKey = artifactKeys.length > 0 ? artifactKeys[artifactKeys.length - 1]! : 'user_query';
        const queryTools = defaultToolsByStepType.query.length > 0
            ? defaultToolsByStepType.query
            : this.uniqueTools(Object.values(defaultToolsByStepType).flat());
        const verificationTools = defaultToolsByStepType.verification.length > 0
            ? defaultToolsByStepType.verification
            : queryTools;
        const fallbackSteps = [
            {
                description: 'Run a narrower baseline step with the best-matched tool set to recover from the previous failure.',
                stepType: 'query' as PlanStepType,
                toolHint: queryTools[0],
                allowedTools: queryTools,
                inputKeys: [latestArtifactKey],
                outputKey: 'replan_baseline_result',
                expectedOutput: 'A successful baseline result from the selected tools',
                successCriteria: 'Step executes successfully and returns interpretable output'
            },
            {
                description: 'Execute one focused verification step to confirm and extend the recovered baseline.',
                stepType: 'verification' as PlanStepType,
                toolHint: verificationTools[0],
                allowedTools: verificationTools,
                inputKeys: ['replan_baseline_result'],
                outputKey: 'replan_verification_result',
                expectedOutput: 'Validated extension of baseline findings',
                successCriteria: 'Follow-up results are consistent and usable for synthesis'
            }
        ].slice(0, remainingCapacity);

        return {
            reasoning: 'Fallback revised plan generated after replanning parse failure.',
            estimatedComplexity: 'medium',
            steps: fallbackSteps
        };
    }

    private async persistStepArtifact(
        sessionId: string,
        step: PlanStep,
        stepResult: StepExecutionResult,
        stepIndex: number,
        emitter: SSEEmitter
    ): Promise<{ success: boolean; error?: string }> {
        const outputKey = step.outputKey;
        if (!outputKey) {
            return { success: false, error: 'Missing outputKey for memory artifact persistence' };
        }

        if (!emitter.isClosed()) {
            emitter.emit({
                type: 'step_progress',
                stepIndex,
                detail: `Persisting step artifact to memory key '${outputKey}'`,
                phase: 'memory_write',
                outputKey
            });
        }

        const payload = {
            stepIndex: step.index,
            stepType: step.stepType,
            description: step.description,
            summary: stepResult.summary,
            expectedOutput: step.expectedOutput,
            successCriteria: step.successCriteria,
            toolsUsed: stepResult.toolsUsed,
            successfulToolCalls: stepResult.successfulToolCalls,
            failedToolCalls: stepResult.failedToolCalls,
            toolErrors: stepResult.toolErrors,
            data: this.sanitizeArtifactData(stepResult.data),
            capturedAt: new Date().toISOString()
        };

        try {
            const stored = await mcpService.storeMemoryValue(sessionId, outputKey, payload);
            if (!stored.success) {
                return { success: false, error: stored.error || 'memory_store returned unsuccessful response' };
            }
            return { success: true };
        } catch (error: any) {
            return { success: false, error: error.message };
        }
    }

    private async appendStepAudit(
        sessionId: string,
        step: PlanStep,
        stepResult: StepExecutionResult,
        statusLabel: 'completed' | 'failed'
    ): Promise<void> {
        try {
            await mcpService.appendMemoryStep(
                sessionId,
                `Step ${step.index + 1} [${step.stepType}] ${statusLabel}: ${step.description}`,
                {
                    outputKey: step.outputKey,
                    summary: stepResult.summary,
                    toolsUsed: stepResult.toolsUsed,
                    failedToolCalls: stepResult.failedToolCalls,
                    memoryStored: stepResult.memoryStored
                }
            );
        } catch (error) {
            logger.warn(`⚠️ [PlannerExecutor] Failed to append memory step audit: ${String(error)}`);
        }
    }

    private async resolveMemoryKeys(sessionId: string, localArtifactKeys: Set<string>): Promise<string[]> {
        try {
            const memory = await mcpService.listMemoryKeys(sessionId);
            if (memory.keys.length > 0) {
                return memory.keys;
            }
        } catch {
            // ignore and fall through to local snapshot
        }
        return Array.from(localArtifactKeys);
    }

    private sanitizeArtifactData(data: unknown): unknown {
        if (data === undefined) {
            return null;
        }

        try {
            const serialized = JSON.stringify(data);
            if (serialized.length <= 40000) {
                return data;
            }

            return {
                truncated: true,
                preview: `${serialized.substring(0, 40000)}...(truncated)`,
                originalSize: serialized.length
            };
        } catch {
            return {
                note: 'Artifact data is not JSON-serializable',
                valueType: typeof data
            };
        }
    }

    private toPreview(value: unknown): string {
        try {
            const serialized = JSON.stringify(value);
            if (serialized.length <= 800) {
                return serialized;
            }
            return `${serialized.substring(0, 800)}...(truncated)`;
        } catch {
            return String(value);
        }
    }

    private fallbackPlan(
        memoryContext?: PlanningMemoryContext,
        maxSteps: number = MAX_STEPS,
        queryIntent?: QueryIntent,
        defaultToolsByStepType?: Record<PlanStepType, string[]>
    ): GeneratedPlan {
        const context = memoryContext ?? {
            availableKeys: [],
            keyPreviews: [],
            hasTableInventory: false,
            hasSchemaContext: false,
            hasDomainRulesContext: false,
            hasValidatedFilters: false
        };
        const intent = queryIntent ?? {
            consistencyAcrossMonths: false,
            growthTrend: false,
            asksForCounts: false,
            mentionsGithub: false,
            mentionsConfluence: false,
            mentionsData: true,
            requestsConfluenceWrite: false
        };

        const defaults = defaultToolsByStepType ?? this.buildDefaultToolsByStepType(
            intent,
            this.buildToolCatalog([])
        );
        const fallbackTools = this.uniqueTools(Object.values(defaults).flat());
        const safeFallbackTools = fallbackTools.length > 0
            ? fallbackTools
            : this.uniqueTools(Object.values(TEXT2SQL_TOOLS_BY_STEP_TYPE).flat());
        const text2sqlQueryTools = defaults.query.filter((toolName) => toolName.startsWith(TEXT2SQL_TOOL_PREFIX));
        const shouldUseDataFallback = intent.mentionsData && text2sqlQueryTools.length > 0;

        const steps: GeneratedPlan['steps'] = [];

        if (!shouldUseDataFallback) {
            const discoveryTools = defaults.discovery.length > 0 ? defaults.discovery : safeFallbackTools;
            const queryTools = defaults.query.length > 0 ? defaults.query : safeFallbackTools;
            const verificationTools = defaults.verification.length > 0 ? defaults.verification : queryTools;

            const genericSteps: GeneratedPlan['steps'] = [
                {
                    description: 'Run an initial discovery step with the most relevant tool family for this question.',
                    stepType: 'discovery',
                    toolHint: discoveryTools[0],
                    allowedTools: discoveryTools,
                    inputKeys: ['user_query'],
                    outputKey: 'domain_discovery_result',
                    expectedOutput: 'Primary evidence and context aligned to the user request',
                    successCriteria: 'Tool output identifies concrete evidence to drive the main answer'
                },
                {
                    description: 'Execute the primary analysis step using the selected tools and discovered context.',
                    stepType: 'query',
                    toolHint: queryTools[0],
                    allowedTools: queryTools,
                    inputKeys: ['domain_discovery_result'],
                    outputKey: 'primary_query_result',
                    expectedOutput: 'Primary findings that directly answer the question',
                    successCriteria: 'Step returns factual, interpretable output'
                },
                {
                    description: 'Run one verification step to confirm or refine the primary findings.',
                    stepType: 'verification',
                    toolHint: verificationTools[0],
                    allowedTools: verificationTools,
                    inputKeys: ['primary_query_result'],
                    outputKey: 'verification_result',
                    expectedOutput: 'Validated or qualified findings for synthesis',
                    successCriteria: 'Verification result is consistent and usable for final response'
                }
            ];

            return {
                reasoning: 'Fallback decomposition plan generated for universal multi-tool execution.',
                estimatedComplexity: 'medium',
                steps: genericSteps.slice(0, Math.max(1, maxSteps))
            };
        }

        const discoveryTools = defaults.discovery.length > 0 ? defaults.discovery : text2sqlQueryTools;
        const schemaTools = defaults.schema.length > 0 ? defaults.schema : discoveryTools;
        const domainTools = defaults.domain_rules.length > 0 ? defaults.domain_rules : discoveryTools;
        const validationTools = defaults.value_validation.length > 0 ? defaults.value_validation : discoveryTools;
        const queryTools = defaults.query.length > 0 ? defaults.query : text2sqlQueryTools;
        const verificationTools = defaults.verification.length > 0 ? defaults.verification : queryTools;

        if (!context.hasTableInventory && !context.hasSchemaContext) {
            steps.push({
                description: 'Discover available analytical tables and identify candidate datasets.',
                stepType: 'discovery',
                toolHint: discoveryTools[0],
                allowedTools: discoveryTools,
                inputKeys: ['user_query'],
                outputKey: 'table_inventory',
                expectedOutput: 'Relevant tables for the question',
                successCriteria: 'A short list of likely tables and why they are relevant'
            });
        }

        if (!context.hasSchemaContext) {
            steps.push({
                description: 'Inspect schema for selected table(s) and confirm required columns.',
                stepType: 'schema',
                toolHint: schemaTools[0],
                allowedTools: schemaTools,
                inputKeys: ['table_inventory'],
                outputKey: 'schema_context',
                expectedOutput: 'Verified column names and types',
                successCriteria: 'All key fields needed for filters and aggregations are identified'
            });
        }

        if (!context.hasDomainRulesContext) {
            steps.push({
                description: 'Load domain knowledge rules for business-safe counting/filter logic.',
                stepType: 'domain_rules',
                toolHint: domainTools[0],
                allowedTools: domainTools,
                inputKeys: ['schema_context'],
                outputKey: 'domain_rules_context',
                expectedOutput: 'Table-specific business rules',
                successCriteria: 'Mandatory filters and counting semantics are captured'
            });
        }

        if (!context.hasValidatedFilters) {
            steps.push({
                description: 'Validate filter literals using distinct-value lookups.',
                stepType: 'value_validation',
                toolHint: validationTools[0],
                allowedTools: validationTools,
                inputKeys: ['schema_context', 'domain_rules_context'],
                outputKey: 'validated_filters',
                expectedOutput: 'Valid filter values for key dimensions',
                successCriteria: 'Final SQL will use real values that exist in data'
            });
        }

        const baseQueryDescription = intent.consistencyAcrossMonths && !intent.growthTrend
            ? 'Compute segment keys that are present in every available month and return monthly counts for those consistent segments.'
            : 'Execute the primary query objective using validated filters and rules.';

        steps.push({
            description: baseQueryDescription,
            stepType: 'query',
            toolHint: queryTools[0],
            allowedTools: queryTools,
            inputKeys: ['schema_context', 'domain_rules_context', 'validated_filters'],
            outputKey: 'primary_query_result',
            expectedOutput: 'Primary dataset answering the user question',
            successCriteria: 'Successful query with interpretable result rows'
        });

        steps.push({
            description: 'Run a focused verification query to cross-check the primary result.',
            stepType: 'verification',
            toolHint: verificationTools[0],
            allowedTools: verificationTools,
            inputKeys: ['primary_query_result'],
            outputKey: 'verification_result',
            expectedOutput: 'Consistency check result',
            successCriteria: 'Verification query confirms or qualifies primary result'
        });

        return {
            reasoning: 'Fallback decomposition plan for resilient text2sql execution.',
            estimatedComplexity: 'medium',
            steps: steps.slice(0, Math.max(1, maxSteps))
        };
    }

    private buildDirectPlan(
        queryIntent: QueryIntent,
        defaultToolsByStepType: Record<PlanStepType, string[]>
    ): GeneratedPlan {
        const queryTools = defaultToolsByStepType.query.length > 0
            ? defaultToolsByStepType.query
            : this.uniqueTools(Object.values(defaultToolsByStepType).flat());
        const description = queryIntent.mentionsGithub
            ? 'Run one focused GitHub analysis step and produce a direct answer.'
            : queryIntent.mentionsConfluence
                ? 'Run one focused Confluence lookup step and produce a direct answer.'
                : queryIntent.mentionsData
                    ? 'Run one focused data query step to answer the question directly.'
                    : 'Run one focused best-fit tool step and answer directly.';

        return {
            reasoning: 'Direct strategy selected for a simple request.',
            estimatedComplexity: 'low',
            steps: [
                {
                    description,
                    stepType: 'query',
                    toolHint: queryTools[0],
                    allowedTools: queryTools,
                    inputKeys: ['user_query'],
                    outputKey: 'primary_query_result',
                    expectedOutput: 'Direct evidence for the final answer',
                    successCriteria: 'Returns enough factual evidence to answer without replanning'
                }
            ]
        };
    }

    private isSynthesisStep(stepType: PlanStepType): boolean {
        return stepType === 'synthesis' || stepType === 'synthesize';
    }

    private resolveStepDomain(allowedTools: string[]): 'github' | 'confluence' | 'data' | null {
        if (allowedTools.some((toolName) => KNOWN_GITHUB_TOOL_NAMES.has(toolName) || toolName.startsWith('github_'))) {
            return 'github';
        }
        if (allowedTools.some((toolName) => KNOWN_CONFLUENCE_TOOL_NAMES.has(toolName) || toolName.startsWith('confluence_') || toolName === 'search_confluence')) {
            return 'confluence';
        }
        if (allowedTools.some((toolName) => toolName.startsWith(TEXT2SQL_TOOL_PREFIX))) {
            return 'data';
        }
        return null;
    }

    private containsConfluenceWriteTool(allowedTools: string[]): boolean {
        return allowedTools.some((toolName) => CONFLUENCE_WRITE_TOOL_NAMES.has(toolName));
    }

    private isAcquisitionStep(step: PlanStep, stepResult: StepExecutionResult): boolean {
        const acquisitionSignals = ['initial', 'discover', 'inventory', 'fetch', 'gather', 'load', 'scan', 'list'];
        const normalizedDescription = step.description.toLowerCase();
        const acquisitionTools = new Set([
            'get_repository_code',
            'search_confluence',
            'confluence_read_page',
            'confluence_list_pages',
            'text2sql_list_tables',
            'text2sql_get_schema'
        ]);

        if (step.stepType === 'discovery' || step.stepType === 'schema' || step.stepType === 'acquire' || step.stepType === 'triage') {
            return true;
        }
        if (acquisitionSignals.some((signal) => normalizedDescription.includes(signal))) {
            return true;
        }
        return [...(step.allowedTools || []), ...stepResult.toolsUsed].some((toolName) => acquisitionTools.has(toolName));
    }

    private shouldReuseAcquiredContext(
        step: PlanStep,
        stepDomain: 'github' | 'confluence' | 'data' | null,
        acquiredDomains: Set<'github' | 'confluence' | 'data'>,
        stepResults: StepExecutionResult[]
    ): boolean {
        if (!stepDomain || !acquiredDomains.has(stepDomain)) {
            return false;
        }
        if (stepDomain === 'data') {
            return false;
        }
        if (stepResults.length === 0) {
            return false;
        }

        const normalizedDescription = step.description.toLowerCase();
        const refreshSignals = ['refresh', 'latest', 're-fetch', 'rerun'];
        if (refreshSignals.some((signal) => normalizedDescription.includes(signal))) {
            return false;
        }

        return step.stepType === 'discovery' || step.stepType === 'schema' || step.stepType === 'acquire' || normalizedDescription.includes('full-repo');
    }

    private cleanJsonResponse(text: string): string {
        let cleaned = text.trim();
        if (cleaned.startsWith('```')) {
            cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
        }
        return cleaned.trim();
    }

    private extractSourcesFromResults(results: StepExecutionResult[]): MCPSourceReference[] {
        const sources: MCPSourceReference[] = [];
        for (const result of results) {
            if (result.data && typeof result.data === 'object') {
                const data = result.data as Record<string, unknown>;
                if (typeof data.url === 'string' || typeof data.webUrl === 'string') {
                    sources.push({
                        title: typeof data.title === 'string' ? data.title : `Step ${result.stepIndex + 1}`,
                        url: (data.url as string) || (data.webUrl as string)
                    });
                }
            }
        }
        return sources;
    }

    private buildAbortedResponse(conversationId: string, startTime: number): MCPResponse & { conversationId: string } {
        return {
            answer: 'Request was cancelled by the client.',
            sources: [],
            processingTimeMs: Date.now() - startTime,
            chunksProcessed: 0,
            metadata: {
                toolName: 'planner_executor',
                totalChunks: 0,
                successfulChunks: 0,
                failedChunks: 0,
                totalTokensProcessed: 0,
                parallelProcessingTime: 0,
                aggregationTime: 0,
                toolsUsed: [],
                memoryKeys: [],
                sessionId: '',
                iterations: 0
            },
            conversationId
        };
    }

    private buildPausedResponse(
        conversationId: string,
        startTime: number,
        answer: string,
        sessionId: string
    ): MCPResponse & { conversationId: string } {
        return {
            answer,
            sources: [],
            processingTimeMs: Date.now() - startTime,
            chunksProcessed: 0,
            metadata: {
                toolName: 'planner_executor',
                totalChunks: 0,
                successfulChunks: 0,
                failedChunks: 0,
                totalTokensProcessed: 0,
                parallelProcessingTime: 0,
                aggregationTime: 0,
                toolsUsed: [],
                memoryKeys: [],
                sessionId,
                iterations: 0
            },
            conversationId
        };
    }
}

export const plannerExecutorService = new PlannerExecutorService();

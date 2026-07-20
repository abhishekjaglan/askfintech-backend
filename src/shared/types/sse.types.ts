/**
 * SSE (Server-Sent Events) Types for ReAct Planner-Executor
 * Defines the streaming protocol between backend and frontend.
 */

import type { DagNode } from './dag.types.js';

// ============================================================================
// PLAN STEP
// ============================================================================

export type PlanStepStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped';
export type PlanStepType =
    | 'triage'
    | 'acquire'
    | 'analyze'
    | 'validate'
    | 'synthesize'
    | 'discovery'
    | 'schema'
    | 'domain_rules'
    | 'value_validation'
    | 'query'
    | 'verification'
    | 'synthesis';

export type AnalysisMode = 'auto' | 'fast' | 'deep';
export type ExecutionStrategy = 'direct' | 'compact' | 'deep';

export interface ClarificationQuestion {
    field: string;
    question: string;
    example?: string;
}

export interface PlanStep {
    index: number;
    description: string;
    stepType: PlanStepType;
    toolHint?: string | undefined;
    allowedTools?: string[] | undefined;
    inputKeys?: string[] | undefined;
    outputKey?: string | undefined;
    expectedOutput?: string | undefined;
    successCriteria?: string | undefined;
    status: PlanStepStatus;
    result?: string | undefined;
    error?: string | undefined;
    startedAt?: string | undefined;
    completedAt?: string | undefined;
}

// ============================================================================
// SSE EVENTS — union type of all possible streaming events
// ============================================================================

export type SSEEvent =
    | SSETriageCompleteEvent
    | SSEPlanCreatedEvent
    | SSEStepStartedEvent
    | SSEStepProgressEvent
    | SSEStepCompletedEvent
    | SSEStepFailedEvent
    | SSEClarificationRequiredEvent
    | SSEApprovalRequiredEvent
    | SSEExecutionPausedEvent
    | SSEReplanningEvent
    | SSESynthesizingEvent
    | SSECompleteEvent
    | SSEErrorEvent
    | SSEHeartbeatEvent
    | SSEDagCreatedEvent
    | SSENodeStartedEvent
    | SSENodeProgressEvent
    | SSENodeCompletedEvent
    | SSENodeFailedEvent
    | SSENodeSkippedEvent;

export interface SSETriageCompleteEvent {
    type: 'triage_complete';
    mode: AnalysisMode;
    strategy: ExecutionStrategy;
    complexity: 'simple' | 'medium' | 'high';
    domains: Array<'github' | 'confluence' | 'data' | 'general'>;
}

export interface SSEPlanCreatedEvent {
    type: 'plan_created';
    plan: { steps: PlanStep[] };
    reasoning?: string | undefined;
}

export interface SSEStepStartedEvent {
    type: 'step_started';
    stepIndex: number;
    description: string;
    toolHint?: string | undefined;
}

export interface SSEStepProgressEvent {
    type: 'step_progress';
    stepIndex: number;
    detail: string;
    phase?: 'analysis' | 'tool_call' | 'tool_result' | 'memory_read' | 'memory_write' | 'replan' | 'triage' | 'clarification' | 'approval' | undefined;
    toolName?: string | undefined;
    outputKey?: string | undefined;
}

export interface SSEStepCompletedEvent {
    type: 'step_completed';
    stepIndex: number;
    summary: string;
    data?: unknown;
}

export interface SSEStepFailedEvent {
    type: 'step_failed';
    stepIndex: number;
    error: string;
    willRetry: boolean;
}

export interface SSEClarificationRequiredEvent {
    type: 'clarification_required';
    missingFields: string[];
    questions: ClarificationQuestion[];
    prompt: string;
}

export interface SSEApprovalRequiredEvent {
    type: 'approval_required';
    actionType: 'confluence_write';
    tools: string[];
    reason: string;
    prompt: string;
}

export interface SSEExecutionPausedEvent {
    type: 'execution_paused';
    reason: 'clarification_required' | 'approval_required';
    resumeHint: string;
}

export interface SSEReplanningEvent {
    type: 'replanning';
    reason: string;
    newPlan: { steps: PlanStep[] };
    planVersion: number;
}

export interface SSESynthesizingEvent {
    type: 'synthesizing';
}

export interface SSECompleteEvent {
    type: 'complete';
    answer: string;
    sources: unknown[];
    visualization?: unknown;
    metadata: {
        totalSteps: number;
        completedSteps: number;
        failedSteps: number;
        replans: number;
        processingTimeMs: number;
        toolsUsed: string[];
        memoryKeys: string[];
    };
}

export interface SSEErrorEvent {
    type: 'error';
    message: string;
    recoverable: boolean;
}

export interface SSEHeartbeatEvent {
    type: 'heartbeat';
    timestamp: string;
}

// ============================================================================
// DAG EVENTS — text-to-SQL planner/executor only (see dag.types.ts)
// ============================================================================

export interface SSEDagCreatedEvent {
    type: 'dag_created';
    nodes: DagNode[];
    reasoning?: string | undefined;
}

export interface SSENodeStartedEvent {
    type: 'node_started';
    nodeId: string;
    description: string;
}

export interface SSENodeProgressEvent {
    type: 'node_progress';
    nodeId: string;
    detail: string;
}

export interface SSENodeCompletedEvent {
    type: 'node_completed';
    nodeId: string;
    summary: string;
}

export interface SSENodeFailedEvent {
    type: 'node_failed';
    nodeId: string;
    error: string;
    attempt: number;
    willRetry: boolean;
}

export interface SSENodeSkippedEvent {
    type: 'node_skipped';
    nodeId: string;
    reason: string;
}

// ============================================================================
// SSE EMITTER — interface for the event emission system
// ============================================================================

export interface SSEEmitter {
    emit(event: SSEEvent): void;
    close(): void;
    isClosed(): boolean;
}

// ============================================================================
// PLANNER-EXECUTOR OPTIONS
// ============================================================================

export interface PlannerExecutorOptions {
    sessionId: string;
    conversationId: string;
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }> | undefined;
    temperature?: number | undefined;
    maxTokens?: number | undefined;
    maxSteps?: number | undefined;
    maxReplans?: number | undefined;
    maxIterationsPerStep?: number | undefined;
    requireStepArtifacts?: boolean | undefined;
    analysisMode?: AnalysisMode | undefined;
    allowWriteTools?: boolean | undefined;
}

// ============================================================================
// PLAN GENERATION — structured output from the planning LLM call
// ============================================================================

export interface GeneratedPlan {
    reasoning: string;
    steps: Array<{
        description: string;
        stepType: PlanStepType;
        toolHint?: string | undefined;
        allowedTools?: string[] | undefined;
        inputKeys?: string[] | undefined;
        outputKey?: string | undefined;
        expectedOutput?: string | undefined;
        successCriteria?: string | undefined;
    }>;
    estimatedComplexity: 'low' | 'medium' | 'high';
}

// ============================================================================
// STEP EXECUTION RESULT — what each step produces
// ============================================================================

export interface StepExecutionResult {
    stepIndex: number;
    stepType: PlanStepType;
    outputKey?: string | undefined;
    inputKeys?: string[] | undefined;
    status: 'completed' | 'failed';
    summary: string;
    data?: unknown | undefined;
    error?: string | undefined;
    toolsUsed: string[];
    successfulToolCalls: number;
    failedToolCalls: number;
    toolErrors: string[];
    iterationsUsed: number;
    durationMs: number;
    memoryStored: boolean;
    requiresReplan?: boolean | undefined;
    replanReason?: string | undefined;
}

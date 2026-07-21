/**
 * confluenceWriteGate — shared Confluence write-approval boundary.
 *
 * Reused by `developerModeService` (pre-check before starting its tool-selection loop) and
 * `publishPipeline` (Business's sql_then_publish) so the "never auto-publish" gate is enforced
 * identically everywhere, never left to model judgment. Mirrors the exact event shapes/copy
 * already used by `plannerExecutorService.ts` (~L93-96, ~L222-243) for UX consistency —
 * intentionally NOT a rename/refactor of that file (it stays untouched), just a shared copy of
 * the same constant + emission pattern for the two new call sites.
 *
 * Confluence's `confluence_create_page`/`confluence_update_page` MCP tools have no gating at the
 * tool-implementation level — this module is the only enforcement point for the new code paths.
 */

import type { SSEEmitter } from '../../shared/types/sse.types.js';

export const CONFLUENCE_WRITE_TOOL_NAMES = new Set<string>([
    'confluence_create_page',
    'confluence_update_page'
]);

const CONFLUENCE_WRITE_SIGNALS = [
    'create confluence',
    'create page',
    'update confluence',
    'update page',
    'append to page',
    'publish to confluence',
    'write to confluence'
];

/**
 * Deterministic, zero-LLM check: does this prompt look like it wants to write/publish to
 * Confluence? This is a policy/safety boundary check, not a general intent classifier — it is
 * intentionally kept out of the model's discretion.
 */
export function requestsConfluenceWrite(userQuery: string): boolean {
    const normalized = userQuery.toLowerCase();
    return CONFLUENCE_WRITE_SIGNALS.some((signal) => normalized.includes(signal));
}

export interface ApprovalGateResult {
    answer: string;
}

/**
 * Emits the approval_required + execution_paused + complete SSE sequence (matching
 * plannerExecutorService's existing copy/shape) and returns the paused answer text for the
 * caller to persist/return without starting any tool call.
 */
export function emitApprovalRequired(emitter: SSEEmitter, startTime: number): ApprovalGateResult {
    const approvalPrompt = 'This request requires a Confluence write action. Enable "Allow Confluence write actions" and retry to continue.';

    emitter.emit({
        type: 'approval_required',
        actionType: 'confluence_write',
        tools: Array.from(CONFLUENCE_WRITE_TOOL_NAMES),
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

    return { answer: approvalPrompt };
}

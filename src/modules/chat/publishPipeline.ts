/**
 * publishPipeline — Business's sql_then_publish: a FIXED, deterministic sequence (gate check ->
 * single LLM draft call -> single Confluence write call), not a free-form tool-selection decision —
 * by the time this runs we already know exactly which SQL result to publish. Reuses the shared
 * write-approval gate from `confluenceWriteGate.ts` so the check never drifts from Developer mode's
 * own pre-check in `developerModeService.ts`.
 *
 * Developer mode's own "analyze GitHub repo then publish" need does NOT go through this file —
 * since `confluence_create_page`/`update_page` are already inside developerModeService's
 * `allowedToolNames` (when `allowWriteTools` is true), the same bounded `executeStep()` loop lets
 * the model chain "analyze -> publish" itself with zero extra orchestration code.
 */

import { mcpClient } from '../rag/mcpClient.js';
import { mcpService } from '../rag/mcpService.js';
import { azureOpenAIService } from '../../shared/utils/azureOpenAI.js';
import { logger } from '../../shared/utils/logger.js';
import type { SSEEmitter } from '../../shared/types/sse.types.js';
import type { DagRunResult } from '../../shared/types/dag.types.js';
import { requestsConfluenceWrite, emitApprovalRequired } from './confluenceWriteGate.js';
import { parseJsonCompletion } from './textToSqlDag/dagJsonUtil.js';
import { MEMORY_KEYS } from './memoryContracts.js';

const DEFAULT_SPACE_KEY = '~712020058d27bbe809426096aa5af2d0deb47a';

interface ConfluenceDraft {
    spaceKey: string;
    title: string;
    content: string;
}

export interface PublishOptions {
    sessionId: string;
    userQuery: string;
    allowWriteTools: boolean;
}

export interface PublishResult {
    answer: string;
    published: boolean;
}

/**
 * If the user's prompt asked to publish the SQL result to Confluence, runs the write-approval gate
 * and (if allowed) drafts + writes a page. Returns `published: false` (with the DAG's own answer
 * untouched) when publishing wasn't requested at all, so callers can call this unconditionally
 * after every Business DAG run.
 */
export async function publishSqlResultToConfluence(
    dagResult: DagRunResult,
    options: PublishOptions,
    emitter: SSEEmitter,
    startTime: number
): Promise<PublishResult> {
    if (!requestsConfluenceWrite(options.userQuery)) {
        return { answer: dagResult.answer, published: false };
    }

    if (!options.allowWriteTools) {
        const paused = emitApprovalRequired(emitter, startTime);
        return { answer: paused.answer, published: false };
    }

    emitter.emit({ type: 'step_started', stepIndex: 0, description: 'Publishing result to Confluence' });

    try {
        const draft = await draftConfluencePage(dagResult, options.userQuery);
        const toolResult = await mcpClient.callTool('confluence_create_page', {
            spaceKey: draft.spaceKey,
            title: draft.title,
            content: draft.content
        }, options.sessionId);

        const parsed = toolResult.parsed as Record<string, unknown> | undefined;
        if (parsed && parsed.success === false) {
            throw new Error(typeof parsed.error === 'string' ? parsed.error : 'Confluence publish failed.');
        }

        emitter.emit({ type: 'step_completed', stepIndex: 0, summary: `Published to Confluence: "${draft.title}"` });

        const finalAnswer = `${dagResult.answer}\n\n---\nPublished to Confluence: "${draft.title}".`;

        emitter.emit({
            type: 'complete',
            answer: finalAnswer,
            sources: dagResult.queries,
            metadata: {
                totalSteps: 2,
                completedSteps: 2,
                failedSteps: 0,
                replans: 0,
                processingTimeMs: Date.now() - startTime,
                toolsUsed: ['text2sql_validate_query', 'text2sql_execute_query', 'confluence_create_page'],
                memoryKeys: [MEMORY_KEYS.LAST_SQL_RESULT]
            }
        });

        try {
            await mcpService.storeMemoryValue(options.sessionId, MEMORY_KEYS.LAST_SQL_RESULT, {
                sql: dagResult.queries,
                answer: dagResult.answer,
                published: true,
                pageTitle: draft.title
            });
        } catch (memErr: any) {
            logger.warn(`⚠️ [PublishPipeline] Failed to persist last_sql_result to memory: ${memErr.message}`);
        }

        return { answer: finalAnswer, published: true };
    } catch (error: any) {
        const message = error.message ?? String(error);
        logger.error(`❌ [PublishPipeline] Confluence publish failed: ${message}`);
        emitter.emit({ type: 'step_failed', stepIndex: 0, error: message, willRetry: false });

        const finalAnswer = `${dagResult.answer}\n\n---\nI could not publish this to Confluence: ${message}`;
        emitter.emit({
            type: 'complete',
            answer: finalAnswer,
            sources: dagResult.queries,
            metadata: {
                totalSteps: 2,
                completedSteps: 1,
                failedSteps: 1,
                replans: 0,
                processingTimeMs: Date.now() - startTime,
                toolsUsed: ['text2sql_validate_query', 'text2sql_execute_query'],
                memoryKeys: []
            }
        });

        return { answer: finalAnswer, published: false };
    }
}

/** One plain, low-temperature LLM completion to draft page content from the SQL result — not a tool-selection decision, just formatting, per spec 3.6. */
async function draftConfluencePage(dagResult: DagRunResult, userQuery: string): Promise<ConfluenceDraft> {
    const systemPrompt = `You draft a Confluence page from a SQL analysis result. Respond with ONLY a JSON object, no markdown fences: {"spaceKey": "...", "title": "...", "content": "..."}.
- "spaceKey" must be one of: '${DEFAULT_SPACE_KEY}' (GL PFA Team), 'NCRSecureSDLC', 'CLOUDPLATFORMSERVICES', 'GAssist', 'EA', 'CTDEA'. If the user's request doesn't name a space, default to '${DEFAULT_SPACE_KEY}'.
- "title" is a short, descriptive page title.
- "content" MUST be valid Confluence Storage Format XHTML (e.g. <h1>, <p>, <table>) — no markdown syntax, all tags properly closed.`;

    const userMessage = `User request: "${userQuery}"\n\nAnalysis result to publish:\n${dagResult.answer}\n\nQueries run: ${JSON.stringify(dagResult.queries)}`;

    const responseText = await azureOpenAIService.getChatCompletion(
        [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage }
        ],
        { temperature: 0.2 }
    );

    const draft = parseJsonCompletion<Partial<ConfluenceDraft>>(responseText as string);
    return {
        spaceKey: draft.spaceKey || DEFAULT_SPACE_KEY,
        title: draft.title || 'Analysis Result',
        content: draft.content || `<p>${dagResult.answer}</p>`
    };
}

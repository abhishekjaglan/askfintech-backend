/**
 * Chat Stream Controller — SSE endpoint for ReAct Planner-Executor
 * 
 * Streams plan progress events to the frontend via Server-Sent Events.
 * POST /api/chat/stream — accepts the same body as POST /api/chat
 * but returns an SSE stream instead of a JSON response.
 */

import type { Request, Response } from 'express';
import { logger } from '../../shared/utils/logger.js';
import { plannerExecutorService } from './plannerExecutorService.js';
import { textToSqlDagService } from './textToSqlDag/textToSqlDagService.js';
import { conversationService } from '../conversation/conversationService.js';
import { messageRepository } from '../conversation/messageRepository.js';
import { conversationRepository } from '../conversation/conversationRepository.js';
import type { SSEEmitter, SSEEvent } from '../../shared/types/sse.types.js';
import type { ChatRequest } from '../../shared/types/rag.types.js';

/**
 * Creates an SSEEmitter that writes events to an Express Response
 */
function createSSEEmitter(res: Response): SSEEmitter {
    let closed = false;

    // Detect client disconnect
    res.on('close', () => { closed = true; });

    return {
        emit(event: SSEEvent): void {
            if (closed) return;
            try {
                const data = JSON.stringify(event);
                res.write(`data: ${data}\n\n`);
            } catch (err) {
                logger.error('❌ [SSE] Failed to write event:', err);
                closed = true;
            }
        },
        close(): void {
            if (closed) return;
            closed = true;
            try {
                res.write('data: [DONE]\n\n');
                res.end();
            } catch { /* ignore */ }
        },
        isClosed(): boolean {
            return closed;
        }
    };
}

/**
 * Heartbeat interval to keep SSE connection alive
 */
function startHeartbeat(emitter: SSEEmitter, intervalMs = 15000): NodeJS.Timeout {
    return setInterval(() => {
        if (!emitter.isClosed()) {
            emitter.emit({ type: 'heartbeat', timestamp: new Date().toISOString() });
        }
    }, intervalMs);
}

export class ChatStreamController {

    /**
     * POST /api/chat/stream — SSE streaming endpoint
     */
    public async streamChat(req: Request, res: Response): Promise<void> {
        // Validate auth
        const userId = req.user?.userId;
        if (!userId) {
            res.status(401).json({ success: false, message: 'User not authenticated' });
            return;
        }

        const { prompt, temperature, maxTokens, conversationId, analysisMode, allowWriteTools, selectedDatasets }: ChatRequest = req.body;

        // Validate prompt
        if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
            res.status(400).json({ success: false, message: 'Prompt is required' });
            return;
        }

        // Validate temperature
        const temp = temperature !== undefined ? temperature : 0.2;
        if (temp < 0 || temp > 2) {
            res.status(400).json({ success: false, message: 'Temperature must be between 0 and 2' });
            return;
        }

        const mode = analysisMode ?? 'auto';
        if (!['auto', 'fast', 'deep'].includes(mode)) {
            res.status(400).json({ success: false, message: "analysisMode must be one of: 'auto', 'fast', 'deep'" });
            return;
        }

        const executionBudgets = mode === 'fast'
            ? { maxSteps: 4, maxReplans: 1, maxIterationsPerStep: 3 }
            : mode === 'deep'
                ? { maxSteps: 10, maxReplans: 3, maxIterationsPerStep: 5 }
                : { maxSteps: 8, maxReplans: 2, maxIterationsPerStep: 5 };

        // Set SSE headers
        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no'  // Disable nginx buffering
        });

        const emitter = createSSEEmitter(res);
        const heartbeat = startHeartbeat(emitter);

        try {
            // 1. Resolve conversation
            let resolvedConversationId: string;
            if (!conversationId) {
                const conversation = await conversationService.createConversation(userId);
                resolvedConversationId = conversation._id.toString();
            } else {
                const conversation = await conversationService.getConversationById(conversationId, userId);
                if (!conversation) {
                    emitter.emit({ type: 'error', message: 'Conversation not found', recoverable: false });
                    emitter.close();
                    clearInterval(heartbeat);
                    return;
                }
                resolvedConversationId = conversationId;
            }

            // 2. Fetch conversation history
            const recentMessages = await messageRepository.getRecentContext(resolvedConversationId, 10);
            const conversationHistory = recentMessages?.map(msg => ({
                role: msg.role as 'user' | 'assistant',
                content: msg.content
            })) || [];

            // 3. Route to the DAG text-to-SQL engine when the frontend has selected dataset(s);
            // otherwise use the existing ReAct planner-executor (Confluence/GitHub/misc-MCP).
            const usesDagEngine = Boolean(selectedDatasets?.length);
            logger.info(`🚀 [Stream] Starting ${usesDagEngine ? 'DAG text-to-SQL engine' : 'planner-executor'} for user: ${userId}`);

            let answer: string;
            let assistantSources: unknown;
            let assistantMetadata: Record<string, unknown>;

            if (usesDagEngine) {
                const dagResult = await textToSqlDagService.run(
                    {
                        sessionId: resolvedConversationId,
                        conversationId: resolvedConversationId,
                        userId,
                        userQuery: prompt,
                        selectedDatasets: selectedDatasets!,
                        conversationHistory,
                    },
                    emitter
                );
                answer = dagResult.answer;
                assistantSources = dagResult.queries;
                assistantMetadata = {
                    processingTimeMs: dagResult.metadata.processingTimeMs,
                    temperature: temp,
                    ...(maxTokens && { maxTokens }),
                    dagEngine: true,
                    selectedDatasets,
                    totalNodes: dagResult.metadata.totalNodes,
                    completedNodes: dagResult.metadata.completedNodes,
                    failedNodes: dagResult.metadata.failedNodes,
                    skippedNodes: dagResult.metadata.skippedNodes
                };
            } else {
                const reactResult = await plannerExecutorService.execute(
                    prompt,
                    emitter,
                    {
                        sessionId: resolvedConversationId,
                        conversationId: resolvedConversationId,
                        conversationHistory,
                        temperature: temp,
                        maxTokens: maxTokens,
                        maxSteps: executionBudgets.maxSteps,
                        maxReplans: executionBudgets.maxReplans,
                        maxIterationsPerStep: executionBudgets.maxIterationsPerStep,
                        requireStepArtifacts: true,
                        analysisMode: mode,
                        allowWriteTools: allowWriteTools ?? false
                    }
                );
                answer = reactResult.answer;
                assistantSources = reactResult.sources;
                assistantMetadata = {
                    processingTimeMs: reactResult.processingTimeMs,
                    temperature: temp,
                    ...(maxTokens && { maxTokens }),
                    analysisMode: mode,
                    allowWriteTools: allowWriteTools ?? false,
                    plannerExecutor: true,
                    toolsUsed: reactResult.metadata.toolsUsed,
                    iterations: reactResult.metadata.iterations
                };
            }

            // 4. Persist messages to database
            const userMessage: any = {
                conversationId: resolvedConversationId,
                userId,
                role: 'user',
                content: prompt,
                timestamp: new Date()
            };

            const assistantMessage: any = {
                conversationId: resolvedConversationId,
                userId,
                role: 'assistant',
                content: answer,
                sources: assistantSources,
                timestamp: new Date(),
                metadata: assistantMetadata
            };

            await messageRepository.bulkCreate([userMessage, assistantMessage]);
            await conversationRepository.incrementMessageCount(resolvedConversationId, 2);

            // Auto-generate title from first message
            if (!recentMessages || recentMessages.length === 0) {
                await conversationService.updateTitleFromFirstMessage(resolvedConversationId, prompt);
            }

            logger.info(`✅ [Stream] Complete — conversation: ${resolvedConversationId}`);

        } catch (error: any) {
            logger.error('❌ [Stream] Error:', error);
            if (!emitter.isClosed()) {
                emitter.emit({
                    type: 'error',
                    message: error.message || 'An unexpected error occurred',
                    recoverable: false
                });
            }
        } finally {
            clearInterval(heartbeat);
            emitter.close();
        }
    }
}

export const chatStreamController = new ChatStreamController();

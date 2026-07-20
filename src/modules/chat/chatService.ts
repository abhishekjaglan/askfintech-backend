/**
 * Chat Service Orchestrator
 * Main entry point for MCP-first chat requests.
 */

import { logger } from '../../shared/utils/logger.js';
import { mcpService } from '../rag/mcpService.js';
import { conversationService } from '../conversation/conversationService.js';
import { messageRepository } from '../conversation/messageRepository.js';
import { conversationRepository } from '../conversation/conversationRepository.js';
import type { MCPResponse, MCPQueryOptions } from '../../shared/types/mcp.types.js';

export interface ChatQueryOptions {
    temperature?: number;
    maxTokens?: number;
    threadId?: string;
    conversationId?: string; // NEW: For conversation persistence
    // MCP-specific options
    maxTokensPerChunk?: number;
    excludePatterns?: string[];
}

export class ChatService {
    constructor() {
        logger.info('✅ ChatService Orchestrator initialized');
    }

    /**
     * Main orchestrator - Process chat request with conversation persistence
     */
    async processChat(
        prompt: string,
        userId: string,
        options?: ChatQueryOptions
    ): Promise<MCPResponse & { conversationId: string }> {
        const startTime = Date.now();
        
        try {
            // Validate request
            this.validateRequest(prompt);

            logger.info(`📨 Processing chat request for user: ${userId}`);
            logger.info(`   Prompt: "${prompt.substring(0, 100)}..."`);

            // 1. Get or create conversation
            let conversationId = options?.conversationId;
            if (!conversationId) {
                logger.info('Creating new conversation');
                const conversation = await conversationService.createConversation(userId);
                conversationId = conversation._id.toString();
            } else {
                // Verify user owns this conversation
                const conversation = await conversationService.getConversationById(conversationId, userId);
                if (!conversation) {
                    throw new Error('Conversation not found or unauthorized');
                }
            }
            const resolvedConversationId = conversationId!;

            // 2. Fetch recent conversation context (last 10 messages)
            const recentMessages = await messageRepository.getRecentContext(resolvedConversationId, 10);

            // 3. Route to MCP service with full conversation context
            logger.info('🔧 Routing to MCP Service');
            const mcpOptions: MCPQueryOptions = {};
            mcpOptions.conversationId = resolvedConversationId;
            mcpOptions.sessionId = resolvedConversationId;
            mcpOptions.parameters = { session_id: resolvedConversationId };

            if (options?.temperature !== undefined) mcpOptions.temperature = options.temperature;
            if (options?.maxTokens !== undefined) mcpOptions.maxTokens = options.maxTokens;
            if (options?.maxTokensPerChunk !== undefined) mcpOptions.maxTokensPerChunk = options.maxTokensPerChunk;
            if (options?.excludePatterns !== undefined) mcpOptions.excludePatterns = options.excludePatterns;

            if (recentMessages && recentMessages.length > 0) {
                mcpOptions.conversationHistory = recentMessages.map(msg => ({
                    role: msg.role as 'user' | 'assistant',
                    content: msg.content
                }));
            }

            const result = await mcpService.processMCPQuery(prompt, mcpOptions);

            const processingTimeMs = Date.now() - startTime;

            // 5. Save messages to database (user + assistant)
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
                content: 'answer' in result ? result.answer : (result as any).response || '',
                sources: ('sources' in result ? result.sources : undefined) as any,
                timestamp: new Date()
            };

            // Add metadata only if temperature is provided
            if (options?.temperature !== undefined) {
                assistantMessage.metadata = {
                    processingTimeMs,
                    temperature: options.temperature,
                    ...(options.maxTokens !== undefined && { maxTokens: options.maxTokens })
                };
            }

            await messageRepository.bulkCreate([userMessage, assistantMessage]);

            // 6. Update conversation metadata
            await conversationRepository.incrementMessageCount(resolvedConversationId, 2);

            // 7. Auto-generate title from first message if needed
            if (recentMessages.length === 0) {
                await conversationService.updateTitleFromFirstMessage(resolvedConversationId, prompt);
            }

            logger.info(`✅ Chat processed and persisted for conversation: ${resolvedConversationId}`);

            // 8. Format and return response with conversationId
            return {
                ...result,
                conversationId: resolvedConversationId
            };

        } catch (error: any) {
            return this.handleError(error, 'Chat processing');
        }
    }

    /**
     * Validate chat request
     */
    private validateRequest(prompt: string): void {
        // Validate prompt
        if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
            throw new Error('Prompt is required and must be a non-empty string');
        }
    }

    /**
     * Centralized error handling
     */
    private handleError(error: any, context: string): never {
        const errorMessage = error.message || 'Unknown error occurred';
        logger.error(`❌ Error in ${context}:`, error);
        
        // Re-throw with context
        throw new Error(`${context} failed: ${errorMessage}`);
    }

    /** Health check for all services */
    async healthCheck(): Promise<{
        chat: boolean;
        rag: boolean;
        mcp: boolean;
        details: any;
    }> {
        const health = {
            chat: true,
            rag: false,
            mcp: true,
            details: {} as any
        };

        try {
            // Check MCP service
            const mcpTools = await mcpService.getAvailableTools();
            health.details.mcpTools = mcpTools.length;
            health.details.rag = 'removed (MCP-only routing enabled)';
        } catch (error: any) {
            health.mcp = false;
            health.details.mcpError = error.message;
            health.chat = false;
        }

        return health;
    }
}

export const chatService = new ChatService();

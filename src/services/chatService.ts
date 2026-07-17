/**
 * Chat Service Orchestrator
 * Main entry point for all chat requests - routes to RAG or MCP services
 * Now with conversation history persistence
 */

import { logger } from '../utils/logger.js';
import { AgentType, getAgentConfig, isValidAgent } from '../types/agent.types.js';
import { ragService } from './ragService.js';
import { mcpService } from './mcpService.js';
import { conversationService } from './conversationService.js';
import { messageRepository } from '../repositories/messageRepository.js';
import { conversationRepository } from '../repositories/conversationRepository.js';
import type { ChatResponse } from '../types/rag.types.js';
import type { MCPResponse, MCPQueryOptions } from '../types/mcp.types.js';

export interface ChatQueryOptions {
    temperature?: number;
    maxTokens?: number;
    threadId?: string;
    conversationId?: string; // NEW: For conversation persistence
    // MCP-specific options
    maxTokensPerChunk?: number;
    excludePatterns?: string[];
    toolName?: string;
}

export class ChatService {
    constructor() {
        logger.info('✅ ChatService Orchestrator initialized');
    }

    /**
     * Main orchestrator - Process chat request and route to appropriate service
     * Now with conversation history persistence
     */
    async processChat(
        agentType: AgentType,
        prompt: string,
        userId: string, // NEW: User ID from JWT
        options?: ChatQueryOptions
    ): Promise<(ChatResponse | MCPResponse) & { conversationId: string }> {
        const startTime = Date.now();
        
        try {
            // Validate request
            this.validateRequest(prompt, agentType);

            logger.info(`📨 Processing chat request for user: ${userId}, agent: ${agentType}`);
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

            // 2. Fetch recent conversation context (last 10 messages)
            const recentMessages = conversationId 
                ? await messageRepository.getRecentContext(conversationId, 10)
                : [];
            
            // 3. Build context string from history
            const contextHistory = this.buildContextFromHistory(recentMessages);
            
            // 4. Route to appropriate service with context
            const service = this.routeToService(agentType);
            let result: ChatResponse | MCPResponse;

            if (service === 'mcp') {
                // Route to MCP service
                logger.info('🔧 Routing to MCP Service');
                const mcpOptions: MCPQueryOptions = {};
                if (options?.temperature !== undefined) mcpOptions.temperature = options.temperature;
                if (options?.maxTokens !== undefined) mcpOptions.maxTokens = options.maxTokens;
                if (options?.maxTokensPerChunk !== undefined) mcpOptions.maxTokensPerChunk = options.maxTokensPerChunk;
                if (options?.excludePatterns !== undefined) mcpOptions.excludePatterns = options.excludePatterns;
                if (options?.toolName !== undefined) mcpOptions.toolName = options.toolName;
                
                // Pass conversation history as structured messages
                if (recentMessages && recentMessages.length > 0) {
                    mcpOptions.conversationHistory = recentMessages.map(msg => ({
                        role: msg.role as 'user' | 'assistant',
                        content: msg.content
                    }));
                }
                
                result = await mcpService.processMCPQuery(prompt, mcpOptions);
            } else {
                // Route to RAG service
                logger.info('🔍 Routing to RAG Service');
                const ragOptions: any = {};
                if (options?.temperature !== undefined) ragOptions.temperature = options.temperature;
                if (options?.maxTokens !== undefined) ragOptions.maxTokens = options.maxTokens;
                
                // Prepend context history to prompt
                const enhancedPrompt = contextHistory ? `${contextHistory}\n\nCurrent Question: ${prompt}` : prompt;
                result = await ragService.processQuery(agentType, enhancedPrompt, ragOptions);
            }

            const processingTimeMs = Date.now() - startTime;

            // 5. Save messages to database (user + assistant)
            const userMessage: any = {
                conversationId: conversationId!,
                userId,
                role: 'user',
                content: prompt,
                agentType,
                timestamp: new Date()
            };

            const assistantMessage: any = {
                conversationId: conversationId!,
                userId,
                role: 'assistant',
                content: 'answer' in result ? result.answer : (result as any).response || '',
                sources: ('sources' in result ? result.sources : undefined) as any,
                agentType,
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
            await conversationRepository.incrementMessageCount(conversationId!, 2);

            // 7. Auto-generate title from first message if needed
            if (recentMessages.length === 0 && conversationId) {
                await conversationService.updateTitleFromFirstMessage(conversationId, prompt);
            }

            logger.info(`✅ Chat processed and persisted for conversation: ${conversationId}`);

            // 8. Format and return response with conversationId
            return {
                ...this.formatResponse(result, agentType),
                conversationId: conversationId!
            };

        } catch (error: any) {
            return this.handleError(error, `Chat processing for ${agentType}`);
        }
    }

    /**
     * Get all available agents (from both RAG and MCP services)
     */
    getAvailableAgents(): Array<{
        type: AgentType;
        name: string;
        description: string;
        enabled: boolean;
        category: string;
    }> {
        try {
            // Get RAG agents and add category field
            const ragAgents = ragService.getAvailableAgents().map(agent => ({
                ...agent,
                category: getAgentConfig(agent.type).category
            }));

            // Get MCP agent
            const mcpAgentConfig = getAgentConfig(AgentType.MISC_MCP);
            const mcpAgent = {
                type: AgentType.MISC_MCP,
                name: mcpAgentConfig.name,
                description: mcpAgentConfig.description,
                enabled: mcpAgentConfig.enabled,
                category: mcpAgentConfig.category
            };

            // Combine all agents
            const allAgents = [...ragAgents, mcpAgent];

            logger.info(`📋 Retrieved ${allAgents.length} available agents`);
            return allAgents;

        } catch (error: any) {
            logger.error('Error retrieving available agents:', error);
            throw new Error(`Failed to retrieve agents: ${error.message}`);
        }
    }

    /**
     * Validate chat request
     */
    private validateRequest(prompt: string, agentType: AgentType): void {
        // Validate prompt
        if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
            throw new Error('Prompt is required and must be a non-empty string');
        }

        // Validate agent type
        if (!agentType || !isValidAgent(agentType)) {
            throw new Error(
                `Invalid agent type: ${agentType}. Must be one of: ${Object.values(AgentType).join(', ')}`
            );
        }

        // Check if agent is enabled
        const agentConfig = getAgentConfig(agentType);
        if (!agentConfig.enabled) {
            throw new Error(`Agent '${agentConfig.name}' is currently unavailable`);
        }
    }

    /**
     * Route to appropriate service based on agent type
     */
    private routeToService(agentType: AgentType): 'rag' | 'mcp' {
        const agentConfig = getAgentConfig(agentType);

        switch (agentConfig.strategy) {
            case 'mcp':
                return 'mcp';
            case 'vectorstore':
            case 'aisearch':
            case 'sql':
                return 'rag';
            default:
                logger.warn(`Unknown strategy '${agentConfig.strategy}' for agent ${agentType}, defaulting to RAG`);
                return 'rag';
        }
    }

    /**
     * Format response consistently
     */
    private formatResponse(
        result: ChatResponse | MCPResponse,
        agentType: AgentType
    ): ChatResponse | MCPResponse {
        // Add agent type to response if not already present
        if (!('agentType' in result)) {
            (result as any).agentType = agentType;
        }

        return result;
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

    /**
     * Build context string from conversation history
     */
    private buildContextFromHistory(messages: any[]): string {
        if (!messages || messages.length === 0) {
            return '';
        }

        const contextLines = messages.map(msg => {
            const role = msg.role === 'user' ? 'User' : 'Assistant';
            return `${role}: ${msg.content}`;
        });

        return `Previous conversation:\n${contextLines.join('\n')}`;
    }

    /**
     * Health check for all services
     */
    async healthCheck(): Promise<{
        chat: boolean;
        rag: boolean;
        mcp: boolean;
        details: any;
    }> {
        const health = {
            chat: true,
            rag: true,
            mcp: true,
            details: {} as any
        };

        try {
            // Check RAG service
            const ragAgents = ragService.getAvailableAgents();
            health.details.ragAgents = ragAgents.length;
        } catch (error: any) {
            health.rag = false;
            health.chat = false;
            health.details.ragError = error.message;
        }

        try {
            // Check MCP service
            const mcpTools = await mcpService.getAvailableTools();
            health.details.mcpTools = mcpTools.length;
        } catch (error: any) {
            health.mcp = false;
            health.details.mcpError = error.message;
        }

        return health;
    }
}

export const chatService = new ChatService();

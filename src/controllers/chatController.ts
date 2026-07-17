import type { Request, Response } from 'express';
import { chatService } from '../services/chatService.js';
import { logger } from '../utils/logger.js';
import { AgentType, isValidAgent, getAgentConfig } from '../types/agent.types.js';
import type { ChatRequest } from '../types/rag.types.js';

export const chatController = {
    /**
     * Handle chat requests with RAG
     */
    async chat(req: Request, res: Response): Promise<void> {
        try {
            const { prompt, agentType, temperature, maxTokens, conversationId }: ChatRequest & { conversationId?: string } = req.body;
            
            // Validate prompt
            if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
                res.status(400).json({
                    success: false,
                    message: 'Prompt is required and must be a non-empty string'
                });
                return;
            }
            
            // Validate agent type
            if (!agentType || !isValidAgent(agentType)) {
                res.status(400).json({
                    success: false,
                    message: `Invalid agent type. Must be one of: ${Object.values(AgentType).join(', ')}`
                });
                return;
            }
            
            // Check if agent is enabled
            const agentConfig = getAgentConfig(agentType);
            if (!agentConfig.enabled) {
                res.status(400).json({
                    success: false,
                    message: `Agent '${agentConfig.name}' is currently unavailable`
                });
                return;
            }
            
            // Validate temperature (optional)
            const temp = temperature !== undefined ? temperature : 0.7;
            if (temp < 0 || temp > 2) {
                res.status(400).json({
                    success: false,
                    message: 'Temperature must be between 0 and 2'
                });
                return;
            }
            
            // Get userId from authenticated user
            const userId = req.user?.userId;
            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }
            
            logger.info(`Processing chat request from user: ${userId}`);
            logger.info(`Agent: ${agentType}, Prompt: ${prompt.substring(0, 100)}...`);
            if (conversationId) {
                logger.info(`Conversation ID: ${conversationId}`);
            }
            
            // Build query options
            const queryOptions: any = {};
            if (temp >= 0 && temp <= 2) {
                queryOptions.temperature = temp;
            }
            if (maxTokens && maxTokens > 0) {
                queryOptions.maxTokens = maxTokens;
            }
            if (conversationId) {
                queryOptions.conversationId = conversationId;
            }
            
            // Process query through Chat Service (routes to RAG or MCP)
            const result = await chatService.processChat(agentType, prompt, userId, queryOptions);
            
            // Return result directly (sources already formatted by strategy)
            res.json({
                success: true,
                data: result
            });
            
        } catch (error: any) {
            logger.error('Error in chat controller:', error);
            res.status(500).json({
                success: false,
                message: error.message || 'An error occurred while processing your request'
            });
        }
    },
    
    /**
     * Get list of available agents
     */
    async getAgents(req: Request, res: Response): Promise<void> {
        try {
            const agents = chatService.getAvailableAgents();
            
            res.json({
                success: true,
                data: { agents }
            });
            
        } catch (error: any) {
            logger.error('Error retrieving agents:', error);
            res.status(500).json({
                success: false,
                message: error.message || 'Failed to retrieve agents'
            });
        }
    },
    
    /**
     * Get conversation history
     * Note: This endpoint is deprecated as we moved from Vector Store to AI Search
     */
    async getHistory(req: Request, res: Response): Promise<void> {
        try {
            res.status(501).json({
                success: false,
                message: 'Thread history is not supported with AI Search strategy'
            });
            
        } catch (error: any) {
            logger.error('Error retrieving thread history:', error);
            res.status(500).json({
                success: false,
                message: error.message || 'Failed to retrieve conversation history'
            });
        }
    }
};
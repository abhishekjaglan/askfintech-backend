import type { Request, Response } from 'express';
import { chatService, type ChatService, type ChatQueryOptions } from './chatService.js';
import { logger } from '../../shared/utils/logger.js';
import type { ChatRequest } from '../../shared/types/rag.types.js';

/**
 * Controller for chat-related endpoints
 */
export class ChatController {
    private readonly chatSvc: ChatService;

    constructor(chatSvc: ChatService = chatService) {
        this.chatSvc = chatSvc;
    }

    /**
     * Handle chat requests with MCP-backed tooling
     */
    public async chat(req: Request, res: Response): Promise<void> {
        try {
            const { prompt, temperature, maxTokens, conversationId }: ChatRequest = req.body;
            
            // Validate prompt
            if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
                res.status(400).json({
                    success: false,
                    message: 'Prompt is required and must be a non-empty string'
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
            logger.info(`Prompt: ${prompt.substring(0, 100)}...`);
            if (conversationId) {
                logger.info(`Conversation ID: ${conversationId}`);
            }
            
            // Build query options
            const queryOptions: ChatQueryOptions = {};
            if (temp >= 0 && temp <= 2) {
                queryOptions.temperature = temp;
            }
            if (maxTokens && maxTokens > 0) {
                queryOptions.maxTokens = maxTokens;
            }
            if (conversationId) {
                queryOptions.conversationId = conversationId;
            }
            
            // Process query through MCP-first chat service
            const result = await this.chatSvc.processChat(prompt, userId, queryOptions);
            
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
    }

    /**
     * Get conversation history
     * Note: This endpoint is deprecated as we moved from Vector Store to AI Search
     */
    public async getHistory(req: Request, res: Response): Promise<void> {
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
}

/** Singleton instance for route compatibility */
export const chatController = new ChatController();

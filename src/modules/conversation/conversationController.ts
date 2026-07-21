/**
 * Conversation Controller
 * Handles HTTP requests for conversation management operations.
 * OOP singleton pattern — use `conversationController` instance.
 */

import type { Request, Response } from 'express';
import { conversationService } from './conversationService.js';
import { logger } from '../../shared/utils/logger.js';

/**
 * ConversationController - OOP wrapper for conversation HTTP handlers.
 * Singleton exported as `conversationController`.
 */
export class ConversationController {
    private readonly logger = logger;
    private readonly conversationService = conversationService;

    /**
     * GET /api/conversations
     * Get all conversations for the logged-in user
     */
    public async getConversations(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;

            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }

            const conversations = await this.conversationService.getConversations(userId);

            res.status(200).json({
                success: true,
                data: conversations
            });
        } catch (error: any) {
            this.logger.error('Error fetching conversations:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch conversations',
                error: error.message
            });
        }
    }

    /**
     * POST /api/conversations
     * Create a new conversation
     */
    public async createConversation(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;
            const { title } = req.body;

            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }

            const conversation = await this.conversationService.createConversation(userId, title);

            res.status(201).json({
                success: true,
                data: conversation
            });
        } catch (error: any) {
            this.logger.error('Error creating conversation:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to create conversation',
                error: error.message
            });
        }
    }

    /**
     * GET /api/conversations/:id
     * Get a specific conversation by ID
     */
    public async getConversationById(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;
            const { id } = req.params;

            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }

            if (!id) {
                res.status(400).json({
                    success: false,
                    message: 'Conversation ID is required'
                });
                return;
            }

            const conversation = await this.conversationService.getConversationById(id, userId);

            if (!conversation) {
                res.status(404).json({
                    success: false,
                    message: 'Conversation not found or unauthorized'
                });
                return;
            }

            res.status(200).json({
                success: true,
                data: conversation
            });
        } catch (error: any) {
            this.logger.error('Error fetching conversation:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch conversation',
                error: error.message
            });
        }
    }

    /**
     * GET /api/conversations/:id/messages
     * Get messages for a specific conversation (with pagination)
     */
    public async getConversationMessages(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;
            const { id } = req.params;
            const limit = parseInt(req.query.limit as string) || 50;
            const offset = parseInt(req.query.offset as string) || 0;

            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }

            if (!id) {
                res.status(400).json({
                    success: false,
                    message: 'Conversation ID is required'
                });
                return;
            }

            const result = await this.conversationService.getConversationWithMessages(id, userId, limit, offset);

            if (!result) {
                res.status(404).json({
                    success: false,
                    message: 'Conversation not found or unauthorized'
                });
                return;
            }

            res.status(200).json({
                success: true,
                data: {
                    conversation: result.conversation,
                    messages: result.messages.messages,
                    pagination: {
                        total: result.messages.total,
                        limit: result.messages.limit,
                        offset: result.messages.offset,
                        hasMore: result.messages.hasMore
                    }
                }
            });
        } catch (error: any) {
            this.logger.error('Error fetching conversation messages:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch messages',
                error: error.message
            });
        }
    }

    /**
     * PATCH /api/conversations/:id
     * Update conversation (rename)
     */
    public async updateConversation(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;
            const { id } = req.params;
            const { title } = req.body;

            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }

            if (!id) {
                res.status(400).json({
                    success: false,
                    message: 'Conversation ID is required'
                });
                return;
            }

            if (!title || typeof title !== 'string' || title.trim().length === 0) {
                res.status(400).json({
                    success: false,
                    message: 'Title is required and must be a non-empty string'
                });
                return;
            }

            const conversation = await this.conversationService.updateTitle(id, userId, title);

            if (!conversation) {
                res.status(404).json({
                    success: false,
                    message: 'Conversation not found or unauthorized'
                });
                return;
            }

            res.status(200).json({
                success: true,
                data: conversation
            });
        } catch (error: any) {
            this.logger.error('Error updating conversation:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update conversation',
                error: error.message
            });
        }
    }

    /**
     * DELETE /api/conversations/:id
     * Delete conversation (soft delete)
     */
    public async deleteConversation(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;
            const { id } = req.params;

            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }

            if (!id) {
                res.status(400).json({
                    success: false,
                    message: 'Conversation ID is required'
                });
                return;
            }

            const deleted = await this.conversationService.deleteConversation(id, userId);

            if (!deleted) {
                res.status(404).json({
                    success: false,
                    message: 'Conversation not found or unauthorized'
                });
                return;
            }

            res.status(200).json({
                success: true,
                message: 'Conversation deleted successfully'
            });
        } catch (error: any) {
            this.logger.error('Error deleting conversation:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to delete conversation',
                error: error.message
            });
        }
    }
}

// Singleton instance
export const conversationController = new ConversationController();

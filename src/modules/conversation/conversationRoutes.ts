/**
 * Conversation Routes
 * Defines API routes for conversation management.
 * All routes use the ConversationController with .bind() pattern.
 */

import { Router } from 'express';
import { conversationController } from './conversationController.js';
import { authMiddleware } from '../../shared/middlewares/authMiddleware.js';

export const conversationRouter = Router();

// Apply auth middleware to all conversation routes
conversationRouter.use(authMiddleware);

// GET /api/conversations — Get all conversations for the logged-in user
conversationRouter.get('/', conversationController.getConversations.bind(conversationController));

// POST /api/conversations — Create a new conversation
conversationRouter.post('/', conversationController.createConversation.bind(conversationController));

// GET /api/conversations/:id — Get a specific conversation by ID
conversationRouter.get('/:id', conversationController.getConversationById.bind(conversationController));

// GET /api/conversations/:id/messages — Get messages for a specific conversation (with pagination)
conversationRouter.get('/:id/messages', conversationController.getConversationMessages.bind(conversationController));

// PATCH /api/conversations/:id — Update conversation (rename)
conversationRouter.patch('/:id', conversationController.updateConversation.bind(conversationController));

// DELETE /api/conversations/:id — Delete conversation (soft delete)
conversationRouter.delete('/:id', conversationController.deleteConversation.bind(conversationController));

// export default conversationRouter;

/**
 * Conversation Routes
 * Defines API routes for conversation management.
 * All routes use the ConversationController with .bind() pattern.
 */

import { Router } from 'express';
import { conversationController } from './conversationController.js';
import { authMiddleware } from '../../shared/middlewares/authMiddleware.js';

const router = Router();

// Apply auth middleware to all conversation routes
router.use(authMiddleware);

// GET /api/conversations — Get all conversations for the logged-in user
router.get('/', conversationController.getConversations.bind(conversationController));

// POST /api/conversations — Create a new conversation
router.post('/', conversationController.createConversation.bind(conversationController));

// GET /api/conversations/:id — Get a specific conversation by ID
router.get('/:id', conversationController.getConversationById.bind(conversationController));

// GET /api/conversations/:id/messages — Get messages for a specific conversation (with pagination)
router.get('/:id/messages', conversationController.getConversationMessages.bind(conversationController));

// PATCH /api/conversations/:id — Update conversation (rename)
router.patch('/:id', conversationController.updateConversation.bind(conversationController));

// DELETE /api/conversations/:id — Delete conversation (soft delete)
router.delete('/:id', conversationController.deleteConversation.bind(conversationController));

export default router;

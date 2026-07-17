import { Router, type Request, type Response } from 'express';
import { conversationService } from '../services/conversationService.js';
import { messageRepository } from '../repositories/messageRepository.js';
import { logger } from '../utils/logger.js';
import { authMiddleware } from '../middlewares/authMiddleware.js';

const router = Router();

// Apply auth middleware to all conversation routes
router.use(authMiddleware);

/**
 * GET /api/conversations
 * Get all conversations for the logged-in user
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      res.status(401).json({
        success: false,
        message: 'User not authenticated'
      });
      return;
    }

    const conversations = await conversationService.getConversations(userId);

    res.status(200).json({
      success: true,
      data: conversations
    });
  } catch (error: any) {
    logger.error('Error fetching conversations:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch conversations',
      error: error.message
    });
  }
});

/**
 * POST /api/conversations
 * Create a new conversation
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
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

    const conversation = await conversationService.createConversation(userId, title);

    res.status(201).json({
      success: true,
      data: conversation
    });
  } catch (error: any) {
    logger.error('Error creating conversation:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to create conversation',
      error: error.message
    });
  }
});

/**
 * GET /api/conversations/:id
 * Get a specific conversation by ID
 */
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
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

    const conversation = await conversationService.getConversationById(id, userId);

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
    logger.error('Error fetching conversation:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch conversation',
      error: error.message
    });
  }
});

/**
 * GET /api/conversations/:id/messages
 * Get messages for a specific conversation (with pagination)
 */
router.get('/:id/messages', async (req: Request, res: Response): Promise<void> => {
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

    const result = await conversationService.getConversationWithMessages(id, userId, limit, offset);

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
    logger.error('Error fetching conversation messages:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch messages',
      error: error.message
    });
  }
});

/**
 * PATCH /api/conversations/:id
 * Update conversation (rename)
 */
router.patch('/:id', async (req: Request, res: Response): Promise<void> => {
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

    const conversation = await conversationService.updateTitle(id, userId, title);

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
    logger.error('Error updating conversation:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to update conversation',
      error: error.message
    });
  }
});

/**
 * DELETE /api/conversations/:id
 * Delete conversation (soft delete)
 */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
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

    const deleted = await conversationService.deleteConversation(id, userId);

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
    logger.error('Error deleting conversation:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to delete conversation',
      error: error.message
    });
  }
});

export default router;

import { conversationRepository } from '../repositories/conversationRepository.js';
import { messageRepository } from '../repositories/messageRepository.js';
import type { IConversation } from '../models/Conversation.js';
import type { IMessage } from '../models/Message.js';
import type { MessagePaginationResult } from '../repositories/messageRepository.js';
import { logger } from '../utils/logger.js';

export interface ConversationWithLastMessage extends IConversation {
  lastMessage?: {
    content: string;
    timestamp: Date;
    role: string;
  };
}

export class ConversationService {
  /**
   * Create a new conversation
   */
  async createConversation(userId: string, title?: string): Promise<IConversation> {
    try {
      logger.info(`Creating conversation for user: ${userId}`);
      
      const conversation = await conversationRepository.create({
        userId,
        title: title || 'New Chat'
      });

      return conversation;
    } catch (error: any) {
      logger.error('Error in createConversation:', error);
      throw new Error(`Failed to create conversation: ${error.message}`);
    }
  }

  /**
   * Get all conversations for a user
   */
  async getConversations(userId: string): Promise<ConversationWithLastMessage[]> {
    try {
      logger.info(`Fetching conversations for user: ${userId}`);
      
      const conversations = await conversationRepository.findByUserId(userId);

      // Enrich with last message for each conversation
      const enrichedConversations = await Promise.all(
        conversations.map(async (conv) => {
          const lastMessage = await messageRepository.getLastMessage(conv._id.toString());
          
          return {
            ...conv,
            lastMessage: lastMessage ? {
              content: lastMessage.content,
              timestamp: lastMessage.timestamp,
              role: lastMessage.role
            } : undefined
          } as ConversationWithLastMessage;
        })
      );

      return enrichedConversations;
    } catch (error: any) {
      logger.error('Error in getConversations:', error);
      throw new Error(`Failed to get conversations: ${error.message}`);
    }
  }

  /**
   * Get a specific conversation by ID (with authorization check)
   */
  async getConversationById(conversationId: string, userId: string): Promise<IConversation | null> {
    try {
      logger.info(`Fetching conversation: ${conversationId} for user: ${userId}`);
      
      const conversation = await conversationRepository.findByIdAndUserId(conversationId, userId);
      
      if (!conversation) {
        logger.warn(`Conversation not found or unauthorized: ${conversationId}`);
        return null;
      }

      return conversation;
    } catch (error: any) {
      logger.error('Error in getConversationById:', error);
      throw new Error(`Failed to get conversation: ${error.message}`);
    }
  }

  /**
   * Get conversation with messages (paginated)
   */
  async getConversationWithMessages(
    conversationId: string,
    userId: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<{ conversation: IConversation; messages: MessagePaginationResult } | null> {
    try {
      logger.info(`Fetching conversation with messages: ${conversationId}`);
      
      // Verify authorization
      const conversation = await conversationRepository.findByIdAndUserId(conversationId, userId);
      
      if (!conversation) {
        logger.warn(`Conversation not found or unauthorized: ${conversationId}`);
        return null;
      }

      // Fetch messages with pagination
      const messages = await messageRepository.findByConversationId(conversationId, limit, offset);

      return {
        conversation,
        messages
      };
    } catch (error: any) {
      logger.error('Error in getConversationWithMessages:', error);
      throw new Error(`Failed to get conversation with messages: ${error.message}`);
    }
  }

  /**
   * Update conversation title
   */
  async updateTitle(conversationId: string, userId: string, title: string): Promise<IConversation | null> {
    try {
      logger.info(`Updating title for conversation: ${conversationId}`);
      
      // Verify authorization
      const conversation = await conversationRepository.findByIdAndUserId(conversationId, userId);
      
      if (!conversation) {
        logger.warn(`Conversation not found or unauthorized: ${conversationId}`);
        return null;
      }

      // Update title
      const updatedConversation = await conversationRepository.update(conversationId, { title });

      return updatedConversation;
    } catch (error: any) {
      logger.error('Error in updateTitle:', error);
      throw new Error(`Failed to update conversation title: ${error.message}`);
    }
  }

  /**
   * Delete conversation (soft delete)
   */
  async deleteConversation(conversationId: string, userId: string): Promise<boolean> {
    try {
      logger.info(`Deleting conversation: ${conversationId}`);
      
      // Verify authorization
      const conversation = await conversationRepository.findByIdAndUserId(conversationId, userId);
      
      if (!conversation) {
        logger.warn(`Conversation not found or unauthorized: ${conversationId}`);
        return false;
      }

      // Soft delete conversation
      await conversationRepository.softDelete(conversationId);

      logger.info(`Conversation deleted successfully: ${conversationId}`);
      return true;
    } catch (error: any) {
      logger.error('Error in deleteConversation:', error);
      throw new Error(`Failed to delete conversation: ${error.message}`);
    }
  }

  /**
   * Generate title from first user message (truncate to 50 chars)
   */
  generateTitleFromMessage(message: string): string {
    const maxLength = 50;
    const cleaned = message.trim();
    
    if (cleaned.length <= maxLength) {
      return cleaned;
    }

    // Truncate and add ellipsis
    return cleaned.substring(0, maxLength).trim() + '...';
  }

  /**
   * Update conversation title from first message (if still default)
   */
  async updateTitleFromFirstMessage(
    conversationId: string,
    firstMessage: string
  ): Promise<void> {
    try {
      const conversation = await conversationRepository.findById(conversationId);
      
      // Only update if title is still "New Chat"
      if (conversation && conversation.title === 'New Chat') {
        const generatedTitle = this.generateTitleFromMessage(firstMessage);
        await conversationRepository.update(conversationId, { title: generatedTitle });
        logger.info(`Auto-generated title for conversation: ${conversationId}`);
      }
    } catch (error: any) {
      logger.error('Error in updateTitleFromFirstMessage:', error);
      // Don't throw - this is non-critical
    }
  }
}

export const conversationService = new ConversationService();

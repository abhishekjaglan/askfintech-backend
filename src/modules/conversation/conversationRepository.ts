import Conversation from '../../shared/models/Conversation.js';
import type { IConversation } from '../../shared/models/Conversation.js';
import { logger } from '../../shared/utils/logger.js';
import mongoose from 'mongoose';

export interface CreateConversationData {
  userId: string;
  title?: string;
}

export interface UpdateConversationData {
  title?: string;
  isActive?: boolean;
  messageCount?: number;
  updatedAt?: Date;
}

export class ConversationRepository {
  // Create
  async create(data: CreateConversationData): Promise<IConversation> {
    try {
      const conversation = new Conversation({
        userId: data.userId,
        title: data.title || 'New Chat'
      });
      const savedConversation = await conversation.save();
      logger.info(`Conversation created with ID: ${savedConversation._id}`);
      return savedConversation;
    } catch (error: any) {
      logger.error('Error creating conversation:', error);
      throw new Error(`Failed to create conversation: ${error.message}`);
    }
  }

  // Find by ID
  async findById(id: string): Promise<IConversation | null> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid conversation ID format');
      }
      
      const conversation = await Conversation.findById(id);
      return conversation;
    } catch (error: any) {
      logger.error('Error finding conversation by ID:', error);
      throw new Error(`Failed to find conversation: ${error.message}`);
    }
  }

  // Find by User ID
  async findByUserId(userId: string, includeInactive: boolean = false): Promise<IConversation[]> {
    try {
      if (!mongoose.Types.ObjectId.isValid(userId)) {
        throw new Error('Invalid user ID format');
      }

      const query: any = { userId };
      if (!includeInactive) {
        query.isActive = true;
      }

      const conversations = await Conversation.find(query)
        .sort({ updatedAt: -1 }) // Most recent first
        .lean();
      
      return conversations as IConversation[];
    } catch (error: any) {
      logger.error('Error finding conversations by user ID:', error);
      throw new Error(`Failed to find conversations: ${error.message}`);
    }
  }

  // Find active conversation by ID and User ID (for authorization)
  async findByIdAndUserId(id: string, userId: string): Promise<IConversation | null> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id) || !mongoose.Types.ObjectId.isValid(userId)) {
        throw new Error('Invalid ID format');
      }

      const conversation = await Conversation.findOne({
        _id: id,
        userId,
        isActive: true
      });
      
      return conversation;
    } catch (error: any) {
      logger.error('Error finding conversation by ID and user ID:', error);
      throw new Error(`Failed to find conversation: ${error.message}`);
    }
  }

  // Update
  async update(id: string, data: UpdateConversationData): Promise<IConversation | null> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid conversation ID format');
      }

      const conversation = await Conversation.findByIdAndUpdate(
        id,
        { $set: data },
        { new: true, runValidators: true }
      );

      if (conversation) {
        logger.info(`Conversation updated: ${id}`);
      }
      
      return conversation;
    } catch (error: any) {
      logger.error('Error updating conversation:', error);
      throw new Error(`Failed to update conversation: ${error.message}`);
    }
  }

  // Increment message count
  async incrementMessageCount(id: string, increment: number = 1): Promise<void> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid conversation ID format');
      }

      await Conversation.findByIdAndUpdate(
        id,
        { 
          $inc: { messageCount: increment },
          $set: { updatedAt: new Date() }
        }
      );
      
      logger.info(`Message count incremented for conversation: ${id}`);
    } catch (error: any) {
      logger.error('Error incrementing message count:', error);
      throw new Error(`Failed to increment message count: ${error.message}`);
    }
  }

  // Soft delete (set isActive to false)
  async softDelete(id: string): Promise<IConversation | null> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid conversation ID format');
      }

      const conversation = await Conversation.findByIdAndUpdate(
        id,
        { $set: { isActive: false } },
        { new: true }
      );

      if (conversation) {
        logger.info(`Conversation soft deleted: ${id}`);
      }
      
      return conversation;
    } catch (error: any) {
      logger.error('Error soft deleting conversation:', error);
      throw new Error(`Failed to delete conversation: ${error.message}`);
    }
  }

  // Hard delete (permanently remove)
  async hardDelete(id: string): Promise<boolean> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await Conversation.findByIdAndDelete(id);
      
      if (result) {
        logger.info(`Conversation hard deleted: ${id}`);
        return true;
      }
      
      return false;
    } catch (error: any) {
      logger.error('Error hard deleting conversation:', error);
      throw new Error(`Failed to delete conversation: ${error.message}`);
    }
  }

  // Count conversations by user
  async countByUserId(userId: string, includeInactive: boolean = false): Promise<number> {
    try {
      if (!mongoose.Types.ObjectId.isValid(userId)) {
        throw new Error('Invalid user ID format');
      }

      const query: any = { userId };
      if (!includeInactive) {
        query.isActive = true;
      }

      const count = await Conversation.countDocuments(query);
      return count;
    } catch (error: any) {
      logger.error('Error counting conversations:', error);
      throw new Error(`Failed to count conversations: ${error.message}`);
    }
  }
}

export const conversationRepository = new ConversationRepository();

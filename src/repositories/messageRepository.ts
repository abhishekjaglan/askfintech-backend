import Message from '../models/Message.js';
import type { IMessage, ISourceReference, IMessageMetadata } from '../models/Message.js';
import { logger } from '../utils/logger.js';
import mongoose from 'mongoose';
import { AgentType } from '../types/agent.types.js';

export interface CreateMessageData {
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  sources?: ISourceReference[];
  agentType?: AgentType;
  timestamp?: Date;
  metadata?: IMessageMetadata;
}

export interface MessagePaginationResult {
  messages: IMessage[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

export class MessageRepository {
  // Create single message
  async create(data: CreateMessageData): Promise<IMessage> {
    try {
      const message = new Message({
        ...data,
        timestamp: data.timestamp || new Date()
      });
      const savedMessage = await message.save();
      logger.info(`Message created with ID: ${savedMessage._id}`);
      return savedMessage;
    } catch (error: any) {
      logger.error('Error creating message:', error);
      throw new Error(`Failed to create message: ${error.message}`);
    }
  }

  // Bulk create messages (for user + assistant pair)
  async bulkCreate(messages: CreateMessageData[]): Promise<IMessage[]> {
    try {
      const messagesToInsert = messages.map(msg => ({
        ...msg,
        timestamp: msg.timestamp || new Date()
      }));

      const savedMessages = await Message.insertMany(messagesToInsert, { ordered: false });
      logger.info(`${savedMessages.length} messages created`);
      return savedMessages;
    } catch (error: any) {
      logger.error('Error bulk creating messages:', error);
      throw new Error(`Failed to bulk create messages: ${error.message}`);
    }
  }

  // Find messages by conversation ID with pagination
  async findByConversationId(
    conversationId: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<MessagePaginationResult> {
    try {
      if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const query = { conversationId };

      // Get total count
      const total = await Message.countDocuments(query);

      // Get paginated messages
      // Sort by timestamp first, then by _id to ensure correct order when timestamps are equal
      const messages = await Message.find(query)
        .sort({ timestamp: 1, _id: 1 }) // Oldest first, with _id as tiebreaker
        .skip(offset)
        .limit(limit)
        .lean();

      const hasMore = offset + messages.length < total;

      return {
        messages: messages as IMessage[],
        total,
        limit,
        offset,
        hasMore
      };
    } catch (error: any) {
      logger.error('Error finding messages by conversation ID:', error);
      throw new Error(`Failed to find messages: ${error.message}`);
    }
  }

  // Get recent messages for context (last N messages)
  async getRecentContext(conversationId: string, limit: number = 10): Promise<IMessage[]> {
    try {
      if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const messages = await Message.find({ conversationId })
        .sort({ timestamp: -1, _id: -1 }) // Most recent first, with _id as tiebreaker
        .limit(limit)
        .select('role content agentType timestamp')
        .lean();

      // Reverse to get chronological order (oldest to newest)
      return (messages as IMessage[]).reverse();
    } catch (error: any) {
      logger.error('Error getting recent context:', error);
      throw new Error(`Failed to get recent context: ${error.message}`);
    }
  }

  // Count messages in a conversation
  async countByConversation(conversationId: string): Promise<number> {
    try {
      if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const count = await Message.countDocuments({ conversationId });
      return count;
    } catch (error: any) {
      logger.error('Error counting messages:', error);
      throw new Error(`Failed to count messages: ${error.message}`);
    }
  }

  // Get last message in a conversation (for preview)
  async getLastMessage(conversationId: string): Promise<IMessage | null> {
    try {
      if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const message = await Message.findOne({ conversationId })
        .sort({ timestamp: -1 })
        .lean();

      return message as IMessage | null;
    } catch (error: any) {
      logger.error('Error getting last message:', error);
      throw new Error(`Failed to get last message: ${error.message}`);
    }
  }

  // Delete all messages in a conversation
  async deleteByConversationId(conversationId: string): Promise<number> {
    try {
      if (!mongoose.Types.ObjectId.isValid(conversationId)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await Message.deleteMany({ conversationId });
      logger.info(`${result.deletedCount} messages deleted for conversation: ${conversationId}`);
      return result.deletedCount || 0;
    } catch (error: any) {
      logger.error('Error deleting messages by conversation ID:', error);
      throw new Error(`Failed to delete messages: ${error.message}`);
    }
  }

  // Find messages by user ID (across all conversations)
  async findByUserId(
    userId: string,
    limit: number = 50,
    offset: number = 0
  ): Promise<MessagePaginationResult> {
    try {
      if (!mongoose.Types.ObjectId.isValid(userId)) {
        throw new Error('Invalid user ID format');
      }

      const query = { userId };

      const total = await Message.countDocuments(query);

      const messages = await Message.find(query)
        .sort({ timestamp: -1 }) // Most recent first
        .skip(offset)
        .limit(limit)
        .lean();

      const hasMore = offset + messages.length < total;

      return {
        messages: messages as IMessage[],
        total,
        limit,
        offset,
        hasMore
      };
    } catch (error: any) {
      logger.error('Error finding messages by user ID:', error);
      throw new Error(`Failed to find messages: ${error.message}`);
    }
  }
}

export const messageRepository = new MessageRepository();

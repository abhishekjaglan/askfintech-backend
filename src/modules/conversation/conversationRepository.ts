import type { IConversation } from '../../shared/models/Conversation.js';
import { logger } from '../../shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';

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
  private static readonly UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private static isValidUUID(id: string): boolean {
    return ConversationRepository.UUID_RE.test(id);
  }

  private static mapRowToConversation(row: any): IConversation {
    return {
      _id: row.id,
      userId: row.user_id,
      title: row.title,
      isActive: row.is_active,
      messageCount: row.message_count,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  // Create
  async create(data: CreateConversationData): Promise<IConversation> {
    try {
      if (!ConversationRepository.isValidUUID(data.userId)) {
        throw new Error('Invalid user ID format');
      }

      const result = await PostgresWriteConnection.executeQuery<any>(
        `INSERT INTO conversations (user_id, title) VALUES ($1, $2) RETURNING *`,
        [data.userId, data.title || 'New Chat']
      );
      const savedConversation = ConversationRepository.mapRowToConversation(result.rows[0]);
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
      if (!ConversationRepository.isValidUUID(id)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await PostgresConnection.executeQuery<any>(
        `SELECT * FROM conversations WHERE id = $1`,
        [id]
      );
      return result.rows[0] ? ConversationRepository.mapRowToConversation(result.rows[0]) : null;
    } catch (error: any) {
      logger.error('Error finding conversation by ID:', error);
      throw new Error(`Failed to find conversation: ${error.message}`);
    }
  }

  // Find by User ID
  async findByUserId(userId: string, includeInactive: boolean = false): Promise<IConversation[]> {
    try {
      if (!ConversationRepository.isValidUUID(userId)) {
        throw new Error('Invalid user ID format');
      }

      const sql = includeInactive
        ? `SELECT * FROM conversations WHERE user_id = $1 ORDER BY updated_at DESC`
        : `SELECT * FROM conversations WHERE user_id = $1 AND is_active = true ORDER BY updated_at DESC`;

      const result = await PostgresConnection.executeQuery<any>(sql, [userId]);
      return result.rows.map(ConversationRepository.mapRowToConversation);
    } catch (error: any) {
      logger.error('Error finding conversations by user ID:', error);
      throw new Error(`Failed to find conversations: ${error.message}`);
    }
  }

  // Find active conversation by ID and User ID (for authorization)
  async findByIdAndUserId(id: string, userId: string): Promise<IConversation | null> {
    try {
      if (!ConversationRepository.isValidUUID(id) || !ConversationRepository.isValidUUID(userId)) {
        throw new Error('Invalid ID format');
      }

      const result = await PostgresConnection.executeQuery<any>(
        `SELECT * FROM conversations WHERE id = $1 AND user_id = $2 AND is_active = true`,
        [id, userId]
      );
      return result.rows[0] ? ConversationRepository.mapRowToConversation(result.rows[0]) : null;
    } catch (error: any) {
      logger.error('Error finding conversation by ID and user ID:', error);
      throw new Error(`Failed to find conversation: ${error.message}`);
    }
  }

  // Update
  async update(id: string, data: UpdateConversationData): Promise<IConversation | null> {
    try {
      if (!ConversationRepository.isValidUUID(id)) {
        throw new Error('Invalid conversation ID format');
      }

      const columnMap: Record<string, string> = {
        title: 'title',
        isActive: 'is_active',
        messageCount: 'message_count'
      };

      const setClauses: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      for (const [key, column] of Object.entries(columnMap)) {
        if (Object.prototype.hasOwnProperty.call(data, key)) {
          setClauses.push(`${column} = $${paramIndex}`);
          values.push((data as any)[key]);
          paramIndex++;
        }
      }

      if (setClauses.length === 0) {
        return this.findById(id);
      }

      values.push(id);
      const result = await PostgresWriteConnection.executeQuery<any>(
        `UPDATE conversations SET ${setClauses.join(', ')} WHERE id = $${paramIndex} RETURNING *`,
        values
      );

      const conversation = result.rows[0] ? ConversationRepository.mapRowToConversation(result.rows[0]) : null;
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
      if (!ConversationRepository.isValidUUID(id)) {
        throw new Error('Invalid conversation ID format');
      }

      await PostgresWriteConnection.executeQuery(
        `UPDATE conversations SET message_count = message_count + $1 WHERE id = $2`,
        [increment, id]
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
      if (!ConversationRepository.isValidUUID(id)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await PostgresWriteConnection.executeQuery<any>(
        `UPDATE conversations SET is_active = false WHERE id = $1 RETURNING *`,
        [id]
      );

      const conversation = result.rows[0] ? ConversationRepository.mapRowToConversation(result.rows[0]) : null;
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
      if (!ConversationRepository.isValidUUID(id)) {
        throw new Error('Invalid conversation ID format');
      }

      const result = await PostgresWriteConnection.executeQuery<any>(
        `DELETE FROM conversations WHERE id = $1 RETURNING id`,
        [id]
      );

      if (result.rows[0]) {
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
      if (!ConversationRepository.isValidUUID(userId)) {
        throw new Error('Invalid user ID format');
      }

      const sql = includeInactive
        ? `SELECT COUNT(*)::int AS count FROM conversations WHERE user_id = $1`
        : `SELECT COUNT(*)::int AS count FROM conversations WHERE user_id = $1 AND is_active = true`;

      const result = await PostgresConnection.executeQuery<{ count: number }>(sql, [userId]);
      return result.rows[0]?.count ?? 0;
    } catch (error: any) {
      logger.error('Error counting conversations:', error);
      throw new Error(`Failed to count conversations: ${error.message}`);
    }
  }
}

export const conversationRepository = new ConversationRepository();

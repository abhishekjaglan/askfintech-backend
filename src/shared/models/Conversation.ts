/**
 * Conversation type — backed by the Postgres `conversations` table (see
 * backend/postgres-init/14-user-chat-schema.sql).
 *
 * `_id` (string UUID) is kept for backward compatibility with existing
 * call sites that do `conversation._id.toString()`.
 */
export interface IConversation {
  _id: string;
  userId: string;
  title: string;
  isActive: boolean;
  messageCount: number;
  createdAt: Date;
  updatedAt: Date;
}

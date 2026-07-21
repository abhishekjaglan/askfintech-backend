export interface ISourceReference {
  title: string;
  url: string;
  score?: number;
  snippet?: string;
}

export interface IMessageMetadata {
  processingTimeMs?: number;
  tokens?: number;
  temperature?: number;
  maxTokens?: number;
}

/**
 * Message type — backed by the Postgres `messages` table (see
 * backend/postgres-init/14-user-chat-schema.sql). The `metadata` object is
 * flattened into individual columns (processing_time_ms, tokens,
 * temperature, max_tokens) in Postgres and reassembled by the repository
 * when rows are read back.
 *
 * `_id` (string UUID) is kept for backward compatibility with existing
 * call sites.
 */
export interface IMessage {
  _id: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  sources?: ISourceReference[];
  timestamp: Date;
  metadata?: IMessageMetadata;
}


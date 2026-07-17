import mongoose from "mongoose";
import { AgentType } from "../types/agent.types.js";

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

export interface IMessage extends mongoose.Document {
  conversationId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  role: 'user' | 'assistant' | 'system';
  content: string;
  sources?: ISourceReference[];
  agentType?: AgentType;
  timestamp: Date;
  metadata?: IMessageMetadata;
}

const messageSchema = new mongoose.Schema<IMessage>(
  {
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Conversation',
      required: [true, 'Conversation ID is required'],
      index: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User ID is required'],
      index: true
    },
    role: {
      type: String,
      enum: ['user', 'assistant', 'system'],
      required: [true, 'Role is required']
    },
    content: {
      type: String,
      required: [true, 'Content is required'],
      trim: true
    },
    sources: [{
      title: String,
      url: String,
      score: Number,
      snippet: String
    }],
    agentType: {
      type: String,
      enum: Object.values(AgentType),
      required: false // Optional - only for user/assistant messages with agent context
    },
    timestamp: {
      type: Date,
      default: Date.now,
      required: true
    },
    metadata: {
      processingTimeMs: Number,
      tokens: Number,
      temperature: Number,
      maxTokens: Number
    }
  },
  {
    timestamps: false, // We use custom timestamp field
    collection: 'messages'
  }
);

// Compound indexes for efficient queries
messageSchema.index({ conversationId: 1, timestamp: -1 }); // For fetching conversation messages
messageSchema.index({ userId: 1, timestamp: -1 }); // For user message history
messageSchema.index({ conversationId: 1, role: 1 }); // For filtering by role

const Message = mongoose.model<IMessage>('Message', messageSchema);

export default Message;

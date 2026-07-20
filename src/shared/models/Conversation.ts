import mongoose from "mongoose";

export interface IConversation extends mongoose.Document {
  userId: mongoose.Types.ObjectId;
  title: string;
  isActive: boolean;
  messageCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const conversationSchema = new mongoose.Schema<IConversation>(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User ID is required'],
      index: true
    },
    title: {
      type: String,
      required: [true, 'Title is required'],
      trim: true,
      maxlength: [200, 'Title cannot exceed 200 characters'],
      default: 'New Chat'
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true
    },
    messageCount: {
      type: Number,
      default: 0,
      min: [0, 'Message count cannot be negative']
    }
  },
  {
    timestamps: true, // Automatically adds createdAt and updatedAt
    collection: 'conversations'
  }
);

// Compound index for efficient user conversation queries
conversationSchema.index({ userId: 1, updatedAt: -1 });
conversationSchema.index({ userId: 1, isActive: 1, updatedAt: -1 });

const Conversation = mongoose.model<IConversation>('Conversation', conversationSchema);

export default Conversation;

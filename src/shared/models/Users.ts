import mongoose from "mongoose";

interface IUser extends mongoose.Document {
  username: string;
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  /** @deprecated Use permissions[] instead */
  role: 'user' | 'admin' | 'moderator';
  permissions: string[];
  isActive: boolean;
  lastLogin?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new mongoose.Schema<IUser>({
  username: {
    type: String,
    required: [true, 'Username is required'],
    trim: true,
    minlength: [3, 'Username must be at least 3 characters long'],
    maxlength: [20, 'Username cannot exceed 20 characters']
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    lowercase: true,
    trim: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please enter a valid email']
  },
  password: {
    type: String,
    required: [true, 'Password is required'],
    minlength: [6, 'Password must be at least 6 characters long'],
    select: false // Don't include password in query results by default
  },
  firstName: {
    type: String,
    trim: true,
    maxlength: [50, 'First name cannot exceed 50 characters']
  },
  lastName: {
    type: String,
    trim: true,
    maxlength: [50, 'Last name cannot exceed 50 characters']
  },
  avatar: {
    type: String,
    default: null
  },
  role: {
    type: String,
    enum: ['user', 'admin', 'moderator'],
    default: 'user'
  },
  permissions: {
    type: [String],
    default: ['rag:confluence']
  },
  isActive: {
    type: Boolean,
    default: true
  },
  lastLogin: {
    type: Date,
    default: null
  }
}, {
  timestamps: true, 
  toJSON: { 
    transform: function(doc, ret) {
      delete (ret as any).password; // Remove password from JSON output
      return ret;
    }
  }
});

// Database Optimized Indexes
// Works with both MongoDB and Azure Cosmos DB
// MongoDB/Cosmos DB automatically creates index on _id

// Compound index for common queries
userSchema.index({ email: 1 }, { unique: true }); // Partition key index
userSchema.index({ username: 1 }, { unique: true }); // Frequently queried
userSchema.index({ role: 1, isActive: 1 }); // Filter by role and status
userSchema.index({ permissions: 1 }); // Filter by permissions
userSchema.index({ createdAt: -1 }); // Sort by creation date

// Sparse index for lastLogin (only for users who have logged in)
userSchema.index({ lastLogin: -1 }, { sparse: true });

// Create and export the model
const User = mongoose.model<IUser>('User', userSchema);

export default User;
export type { IUser };
import User from '../models/Users.js';
import type { IUser } from '../models/Users.js';
import { logger } from '../utils/logger.js';
import mongoose from 'mongoose';

export interface CreateUserData {
  username: string;
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  role?: 'user' | 'admin' | 'moderator';
}

export interface UpdateUserData {
  username?: string;
  email?: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  role?: 'user' | 'admin' | 'moderator';
  isActive?: boolean;
  lastLogin?: Date;
}

export class UserRepository {
  // Create
  async create(userData: CreateUserData): Promise<IUser> {
    try {
      const user = new User(userData);
      const savedUser = await user.save();
      logger.info(`User created with ID: ${savedUser._id}`);
      return savedUser;
    } catch (error: any) {
      logger.error('Error creating user:', error);
      throw new Error(`Failed to create user: ${error.message}`);
    }
  }

  // Read
  async findById(id: string): Promise<IUser | null> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid user ID format');
      }
      
      const user = await User.findById(id);
      return user;
    } catch (error: any) {
      logger.error('Error finding user by ID:', error);
      throw new Error(`Failed to find user by ID: ${error.message}`);
    }
  }

  async findAll(): Promise<IUser[]> {
    try {
      const users = await User.find();
      return users;
    } catch (error: any) {
      logger.error('Error finding users:', error);
      throw new Error(`Failed to find users: ${error.message}`);
    }
  }

  // Auth-specific methods
  async findByEmail(email: string): Promise<IUser | null> {
    try {
      const user = await User.findOne({ email: email.toLowerCase() });
      return user;
    } catch (error: any) {
      logger.error('Error finding user by email:', error);
      throw new Error(`Failed to find user by email: ${error.message}`);
    }
  }

  async findByEmailWithPassword(email: string): Promise<IUser | null> {
    try {
      const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
      return user;
    } catch (error: any) {
      logger.error('Error finding user by email with password:', error);
      throw new Error(`Failed to find user by email: ${error.message}`);
    }
  }

  // Update
  async updateById(id: string, updateData: UpdateUserData): Promise<IUser | null> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid user ID format');
      }

      const updatedUser = await User.findByIdAndUpdate(
        id,
        { $set: updateData },
        { new: true, runValidators: true }
      );

      if (updatedUser) {
        logger.info(`User updated with ID: ${updatedUser._id}`);
      }

      return updatedUser;
    } catch (error: any) {
      logger.error('Error updating user:', error);
      throw new Error(`Failed to update user: ${error.message}`);
    }
  }

  // Delete
  async deleteById(id: string): Promise<boolean> {
    try {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        throw new Error('Invalid user ID format');
      }

      const result = await User.findByIdAndDelete(id);
      
      if (result) {
        logger.info(`User deleted with ID: ${result._id}`);
        return true;
      }
      
      return false;
    } catch (error: any) {
      logger.error('Error deleting user:', error);
      throw new Error(`Failed to delete user: ${error.message}`);
    }
  }
}

export const userRepository = new UserRepository();
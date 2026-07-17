import { userRepository } from '../repositories/userRepository.js';
import type { CreateUserData, UpdateUserData } from '../repositories/userRepository.js';
import type { IUser } from '../models/Users.js';
import bcrypt from 'bcrypt';
import { logger } from '../utils/logger.js';

export interface CreateUserRequest {
  username: string;
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  role?: 'user' | 'admin' | 'moderator';
}

export interface UpdateUserRequest {
  username?: string;
  email?: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  role?: 'user' | 'admin' | 'moderator';
  isActive?: boolean;
}

export class UserService {
  private readonly SALT_ROUNDS = 10;

  async createUser(userData: CreateUserRequest): Promise<IUser> {
    try {
      if (!userData.username || !userData.email || !userData.password) {
        throw new Error('Username, email, and password are required');
      }

      const hashedPassword = await bcrypt.hash(userData.password, this.SALT_ROUNDS);

      const createData: CreateUserData = {
        ...userData,
        email: userData.email.toLowerCase(),
        password: hashedPassword
      };

      const user = await userRepository.create(createData);
      logger.info(`User service: Created user ${user.username}`);
      
      return user;
    } catch (error: any) {
      logger.error('User service: Error creating user:', error);
      throw new Error(`Failed to create user: ${error.message}`);
    }
  }

  async getUserById(id: string): Promise<IUser | null> {
    try {
      const user = await userRepository.findById(id);
      return user;
    } catch (error: any) {
      logger.error('User service: Error getting user by ID:', error);
      throw new Error(`Failed to get user: ${error.message}`);
    }
  }

  async getAllUsers(): Promise<IUser[]> {
    try {
      const users = await userRepository.findAll();
      return users;
    } catch (error: any) {
      logger.error('User service: Error getting all users:', error);
      throw new Error(`Failed to get users: ${error.message}`);
    }
  }

  async updateUser(id: string, updateData: UpdateUserRequest): Promise<IUser | null> {
    try {
      const existingUser = await userRepository.findById(id);
      if (!existingUser) {
        throw new Error('User not found');
      }

      const updateUserData: UpdateUserData = {
        ...updateData
      };

      if (updateData.email) {
        updateUserData.email = updateData.email.toLowerCase();
      }

      const updatedUser = await userRepository.updateById(id, updateUserData);
      logger.info(`User service: Updated user ${id}`);
      
      return updatedUser;
    } catch (error: any) {
      logger.error('User service: Error updating user:', error);
      throw new Error(`Failed to update user: ${error.message}`);
    }
  }

  async deleteUser(id: string): Promise<boolean> {
    try {
      const existingUser = await userRepository.findById(id);
      if (!existingUser) {
        throw new Error('User not found');
      }

      const deleted = await userRepository.deleteById(id);
      
      if (deleted) {
        logger.info(`User service: Deleted user ${id}`);
      }
      
      return deleted;
    } catch (error: any) {
      logger.error('User service: Error deleting user:', error);
      throw new Error(`Failed to delete user: ${error.message}`);
    }
  }

  async changePassword(id: string, newPassword: string): Promise<IUser | null> {
    try {
      if (!newPassword || newPassword.length < 6) {
        throw new Error('Password must be at least 6 characters long');
      }

      const hashedPassword = await bcrypt.hash(newPassword, this.SALT_ROUNDS);
      
      const updatedUser = await userRepository.updateById(id, { 
        password: hashedPassword as string 
      });
      
      logger.info(`User service: Changed password for user ${id}`);
      return updatedUser;
    } catch (error: any) {
      logger.error('User service: Error changing password:', error);
      throw new Error(`Failed to change password: ${error.message}`);
    }
  }

  async deactivateUser(id: string): Promise<IUser | null> {
    try {
      const updatedUser = await userRepository.updateById(id, { isActive: false });
      logger.info(`User service: Deactivated user ${id}`);
      return updatedUser;
    } catch (error: any) {
      logger.error('User service: Error deactivating user:', error);
      throw new Error(`Failed to deactivate user: ${error.message}`);
    }
  }

  async activateUser(id: string): Promise<IUser | null> {
    try {
      const updatedUser = await userRepository.updateById(id, { isActive: true });
      logger.info(`User service: Activated user ${id}`);
      return updatedUser;
    } catch (error: any) {
      logger.error('User service: Error activating user:', error);
      throw new Error(`Failed to activate user: ${error.message}`);
    }
  }
}

export const userService = new UserService();
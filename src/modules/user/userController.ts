import type { Request, Response } from 'express';
import { userService } from './userService.js';
import { logger } from '../../shared/utils/logger.js';

export class UserController {
  
  async createUser(req: Request, res: Response): Promise<void> {
    try {
      const userData = req.body;
      
      const user = await userService.createUser(userData);

      const { password, ...userResponse } = user.toObject();
      
      res.status(201).json({
        success: true,
        message: 'User created successfully',
        data: userResponse
      });
    } catch (error: any) {
      logger.error('Controller: Error creating user:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to create user',
        error: error.message
      });
    }
  }

  async getUserById(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      if(!id){
        res.status(400).json({
          success: false,
          message: 'User ID is required'
        });
        return;
      }
      
      const user = await userService.getUserById(id);
      
      if (!user) {
        res.status(404).json({
          success: false,
          message: 'User not found'
        });
        return;
      }

      const { password, ...userResponse } = user.toObject();
      
      res.status(200).json({
        success: true,
        data: userResponse
      });
    } catch (error: any) {
      logger.error('Controller: Error getting user by ID:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to get user',
        error: error.message
      });
    }
  }

  async getAllUsers(req: Request, res: Response): Promise<void> {
    try {
      const users = await userService.getAllUsers();
      
      // Remove passwords from response
      const usersResponse = users.map(user => {
        const { password, ...userWithoutPassword } = user.toObject();
        return userWithoutPassword;
      });
      
      res.status(200).json({
        success: true,
        data: usersResponse,
        count: usersResponse.length
      });
    } catch (error: any) {
      logger.error('Controller: Error getting all users:', error);
      res.status(500).json({
        success: false,
        message: error.message || 'Failed to get users',
        error: error.message
      });
    }
  }

  async updateUser(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;

      if(!id){
        res.status(400).json({
          success: false,
          message: 'User ID is required'
        });
        return;
      }
      const updateData = req.body;
      
      const updatedUser = await userService.updateUser(id, updateData);
      
      if (!updatedUser) {
        res.status(404).json({
          success: false,
          message: 'User not found'
        });
        return;
      }

      const { password, ...userResponse } = updatedUser.toObject();
      
      res.status(200).json({
        success: true,
        message: 'User updated successfully',
        data: userResponse
      });
    } catch (error: any) {
      logger.error('Controller: Error updating user:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to update user',
        error: error.message
      });
    }
  }

  async deleteUser(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      if(!id){
        res.status(400).json({
          success: false,
          message: 'User ID is required'
        });
        return;
      }
      
      const deleted = await userService.deleteUser(id);
      
      if (!deleted) {
        res.status(404).json({
          success: false,
          message: 'User not found'
        });
        return;
      }
      
      res.status(200).json({
        success: true,
        message: 'User deleted successfully'
      });
    } catch (error: any) {
      logger.error('Controller: Error deleting user:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to delete user',
        error: error.message
      });
    }
  }

  async changePassword(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { newPassword } = req.body;

      if (!id) {
        res.status(400).json({
          success: false,
          message: 'New password is required'
        });
        return;
      }

      if (!newPassword) {
        res.status(400).json({
          success: false,
          message: 'New password is required'
        });
        return;
      }
      
      const updatedUser = await userService.changePassword(id, newPassword);
      
      if (!updatedUser) {
        res.status(404).json({
          success: false,
          message: 'User not found'
        });
        return;
      }
      
      res.status(200).json({
        success: true,
        message: 'Password changed successfully'
      });
    } catch (error: any) {
      logger.error('Controller: Error changing password:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to change password',
        error: error.message
      });
    }
  }

  async deactivateUser(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      if(!id){
        res.status(400).json({
          success: false,
          message: 'User ID is required'
        });
        return;
      }
      
      const updatedUser = await userService.deactivateUser(id);
      
      if (!updatedUser) {
        res.status(404).json({
          success: false,
          message: 'User not found'
        });
        return;
      }
      
      res.status(200).json({
        success: true,
        message: 'User deactivated successfully'
      });
    } catch (error: any) {
      logger.error('Controller: Error deactivating user:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to deactivate user',
        error: error.message
      });
    }
  }

  async activateUser(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      if(!id){
        res.status(400).json({
          success: false,
          message: 'User ID is required'
        });
        return;
      }
      
      const updatedUser = await userService.activateUser(id);
      
      if (!updatedUser) {
        res.status(404).json({
          success: false,
          message: 'User not found'
        });
        return;
      }
      
      res.status(200).json({
        success: true,
        message: 'User activated successfully'
      });
    } catch (error: any) {
      logger.error('Controller: Error activating user:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to activate user',
        error: error.message
      });
    }
  }
}

export const userController = new UserController();
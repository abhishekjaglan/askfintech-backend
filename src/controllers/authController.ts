import type { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { userRepository } from '../repositories/userRepository.js';
import { generateToken } from '../utils/jwt.js';
import { logger } from '../utils/logger.js';

export class AuthController {
  async signup(req: Request, res: Response): Promise<void> {
    try {
      const { username, email, password, firstName, lastName } = req.body;

      if (!username || !email || !password) {
        res.status(400).json({
          success: false,
          message: 'Username, email, and password are required'
        });
        return;
      }

      // Check if user exists
      const existingUser = await userRepository.findByEmail(email);
      if (existingUser) {
        res.status(400).json({
          success: false,
          message: 'User already exists'
        });
        return;
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 12);

      // Create user
      const userData = {
        username,
        email: email.toLowerCase(),
        password: hashedPassword,
        firstName,
        lastName
      };

      const user = await userRepository.create(userData);

      // Generate token
      const token = generateToken((user._id as any).toString(), user.email, user.role);

      res.status(201).json({
        success: true,
        message: 'User created successfully',
        data: {
          user: {
            id: user._id,
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            role: user.role
          },
          token
        }
      });
    } catch (error: any) {
      logger.error('Auth Controller: Signup error:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Signup failed'
      });
    }
  }

  async login(req: Request, res: Response): Promise<void> {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        res.status(400).json({
          success: false,
          message: 'Email and password are required'
        });
        return;
      }

      // Find user with password
      const user = await userRepository.findByEmailWithPassword(email);
      if (!user) {
        res.status(401).json({
          success: false,
          message: 'Invalid credentials'
        });
        return;
      }

      // Check if user is active
      if (!user.isActive) {
        res.status(401).json({
          success: false,
          message: 'Account is deactivated'
        });
        return;
      }

      // Verify password
      const isValidPassword = await bcrypt.compare(password, user.password);
      if (!isValidPassword) {
        res.status(401).json({
          success: false,
          message: 'Invalid credentials'
        });
        return;
      }

      // Update last login
      await userRepository.updateById((user._id as any).toString(), { 
        lastLogin: new Date() 
      });

      // Generate token
      const token = generateToken((user._id as any).toString(), user.email, user.role);

      res.status(200).json({
        success: true,
        message: 'Login successful',
        data: {
          user: {
            id: user._id,
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            role: user.role
          },
          token
        }
      });
    } catch (error: any) {
      logger.error('Auth Controller: Login error:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Login failed'
      });
    }
  }

  async me(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.userId;
      
      if (!userId) {
        res.status(401).json({
          success: false,
          message: 'User not authenticated'
        });
        return;
      }

      const user = await userRepository.findById(userId);
      if (!user) {
        res.status(404).json({
          success: false,
          message: 'User not found'
        });
        return;
      }

      res.status(200).json({
        success: true,
        data: {
          id: user._id,
          username: user.username,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          isActive: user.isActive,
          lastLogin: user.lastLogin
        }
      });
    } catch (error: any) {
      logger.error('Auth Controller: Me error:', error);
      res.status(400).json({
        success: false,
        message: error.message || 'Failed to get user info'
      });
    }
  }
}

export const authController = new AuthController();
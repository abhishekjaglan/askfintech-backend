/**
 * Authentication Service
 * 
 * Handles all authentication business logic including:
 * - JWT token generation and verification
 * - User signup and login
 * - Password hashing and verification
 */

import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { config } from '../../shared/utils/config.js';
import { userRepository } from '../user/userRepository.js';
import { logger } from '../../shared/utils/logger.js';
import { rbacRepository } from '../rbac/rbacRepository.js';

// ============================================================================
// Types
// ============================================================================

export interface JwtPayload {
    userId: string;
    email: string;
    role: string;
    permissions: string[];
}

export interface SignupInput {
    username: string;
    email: string;
    password: string;
    firstName?: string;
    lastName?: string;
}

export interface LoginInput {
    email: string;
    password: string;
}

export interface AuthResult {
    user: {
        id: string;
        username: string;
        email: string;
        firstName?: string | undefined;
        lastName?: string | undefined;
        role: string;
        permissions: string[];
    };
    token: string;
}

export interface UserInfo {
    id: string;
    username: string;
    email: string;
    firstName?: string | undefined;
    lastName?: string | undefined;
    role: string;
    permissions: string[];
    isActive: boolean;
    lastLogin?: Date | undefined;
}

// ============================================================================
// Service Class
// ============================================================================

export class AuthService {
    private readonly SALT_ROUNDS = 12;
    private readonly TOKEN_EXPIRY = '24h';

    constructor() {
        logger.info('✅ AuthService initialized');
    }

    // ========================================================================
    // JWT Methods (absorbed from jwt.ts)
    // ========================================================================

    /** Email that receives all permissions (including admin:assign_roles) on signup/login */
    private readonly ADMIN_EMAIL = 'aj385009@ncratleos.com';

    /**
     * Generate a JWT token for a user
     */
    public generateToken(userId: string, email: string, role: string, permissions: string[]): string {
        return jwt.sign(
            { userId, email, role, permissions },
            config.jwt_secret as string,
            { expiresIn: this.TOKEN_EXPIRY }
        );
    }

    /**
     * Verify and decode a JWT token
     * @throws Error if token is invalid or expired
     */
    public verifyToken(token: string): JwtPayload {
        return jwt.verify(token, config.jwt_secret as string) as unknown as JwtPayload;
    }

    // ========================================================================
    // Authentication Business Logic
    // ========================================================================

    /**
     * Register a new user
     * @throws Error if user already exists or validation fails
     */
    public async signup(input: SignupInput): Promise<AuthResult> {
        const { username, email, password, firstName, lastName } = input;

        // Check if user already exists
        const existingUser = await userRepository.findByEmail(email);
        if (existingUser) {
            throw new Error('User already exists');
        }

        // Hash password
        const hashedPassword = await bcrypt.hash(password, this.SALT_ROUNDS);

        // Create user - only include optional fields if defined
        const userData: {
            username: string;
            email: string;
            password: string;
            firstName?: string;
            lastName?: string;
            permissions?: string[];
        } = {
            username,
            email: email.toLowerCase(),
            password: hashedPassword,
        };
        if (firstName !== undefined) userData.firstName = firstName;
        if (lastName !== undefined) userData.lastName = lastName;

        // Admin seed: Abhishek Jaglan gets all permissions on signup (read from Postgres catalog)
        if (email.toLowerCase() === this.ADMIN_EMAIL) {
            try {
                const allPerms = await rbacRepository.getAllPermissionStrings();
                userData.permissions = allPerms;
            } catch (err) {
                logger.warn('Could not read permissions from Postgres catalog during signup, using default', err);
            }
        }

        const user = await userRepository.create(userData);
        const userId = (user._id as any).toString();
        const permissions = user.permissions || ['rag:confluence'];

        // Generate token
        const token = this.generateToken(userId, user.email, user.role, permissions);

        logger.info(`User signed up: ${user.email}`);

        return {
            user: {
                id: userId,
                username: user.username,
                email: user.email,
                firstName: user.firstName,
                lastName: user.lastName,
                role: user.role,
                permissions
            },
            token
        };
    }

    /**
     * Authenticate a user with email and password
     * @throws Error if credentials are invalid or account is deactivated
     */
    public async login(input: LoginInput): Promise<AuthResult> {
        const { email, password } = input;
        logger.debug("Login attempt for email:", email);

        // Find user with password
        const user = await userRepository.findByEmailWithPassword(email);
        if (!user) {
            throw new Error('Invalid credentials');
        }

        // Check if user is active
        if (!user.isActive) {
            throw new Error('Account is deactivated');
        }

        // Verify password
        const isValidPassword = await bcrypt.compare(password, user.password);
        if (!isValidPassword) {
            throw new Error('Invalid credentials');
        }

        const userId = (user._id as any).toString();

        // Update last login
        await userRepository.updateById(userId, { lastLogin: new Date() });

        logger.debug(user);
        logger.debug("Permissions:ß", user.permissions);
        console.debug(typeof(user.permissions));
        logger.debug("Object.values(user.permissions):", Object.values(user.permissions));
        let permissions = Object.values(user.permissions) || ['rag:confluence'];
        console.log(typeof(permissions), permissions);
        // Admin sync: ensure admin always has all permissions from catalog
        if (user.email.toLowerCase() === this.ADMIN_EMAIL) {
            try {
                const allPerms = await rbacRepository.getAllPermissionStrings();
                if (allPerms.length > 0) {
                    await userRepository.setPermissions(userId, allPerms);
                    permissions = allPerms;
                    logger.info(`Admin permissions synced from catalog for ${user.email}`);
                }
            } catch (err) {
                logger.warn('Could not sync admin permissions from Postgres catalog on login', err);
            }
        }
        logger.debug("Final permissions used for token:", permissions);

        // Generate token
        const token = this.generateToken(userId, user.email, user.role, permissions);

        logger.info(`User logged in: ${user.email}`);

        return {
            user: {
                id: userId,
                username: user.username,
                email: user.email,
                firstName: user.firstName,
                lastName: user.lastName,
                role: user.role,
                permissions
            },
            token
        };
    }

    /**
     * Get current user info by ID
     * @throws Error if user not found
     */
    public async getCurrentUser(userId: string): Promise<UserInfo> {
        const user = await userRepository.findById(userId);
        if (!user) {
            throw new Error('User not found');
        }

        return {
            id: (user._id as any).toString(),
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            role: user.role,
            permissions: user.permissions || ['rag:confluence'],
            isActive: user.isActive,
            lastLogin: user.lastLogin
        };
    }

    /**
     * Hash a password (utility method for other services)
     */
    public async hashPassword(password: string): Promise<string> {
        return bcrypt.hash(password, this.SALT_ROUNDS);
    }

    /**
     * Compare a plain password with a hashed password
     */
    public async comparePasswords(plainPassword: string, hashedPassword: string): Promise<boolean> {
        return bcrypt.compare(plainPassword, hashedPassword);
    }
}

// ============================================================================
// Singleton Export
// ============================================================================

export const authService = new AuthService();

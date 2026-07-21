import type { IUser } from '../../shared/models/Users.js';
import { logger } from '../../shared/utils/logger.js';
import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';

export interface CreateUserData {
  username: string;
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  role?: 'user' | 'admin' | 'moderator';
  permissions?: string[];
}

export interface UpdateUserData {
  username?: string;
  email?: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  avatar?: string;
  role?: 'user' | 'admin' | 'moderator';
  permissions?: string[];
  isActive?: boolean;
  lastLogin?: Date;
}

export class UserRepository {
  private static readonly UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // Columns safe to return to callers (excludes password, matches the
  // Mongoose `select: false` default that used to hide it).
  private static readonly SAFE_COLUMNS = `id, username, email, first_name, last_name, avatar, role, permissions, is_active, last_login, created_at, updated_at`;
  private static readonly WITH_PASSWORD_COLUMNS = `${UserRepository.SAFE_COLUMNS}, password`;

  private static isValidUUID(id: string): boolean {
    return UserRepository.UUID_RE.test(id);
  }

  private static mapRowToUser(row: any): IUser {
    return {
      _id: row.id,
      username: row.username,
      email: row.email,
      password: row.password,
      firstName: row.first_name ?? undefined,
      lastName: row.last_name ?? undefined,
      avatar: row.avatar ?? undefined,
      role: row.role,
      permissions: row.permissions ?? [],
      isActive: row.is_active,
      lastLogin: row.last_login ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  // Create
  async create(userData: CreateUserData): Promise<IUser> {
    try {
      const result = await PostgresWriteConnection.executeQuery<any>(
        `INSERT INTO users (username, email, password, first_name, last_name, avatar, role, permissions)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING ${UserRepository.WITH_PASSWORD_COLUMNS}`,
        [
          userData.username,
          userData.email.toLowerCase(),
          userData.password,
          userData.firstName ?? null,
          userData.lastName ?? null,
          userData.avatar ?? null,
          userData.role ?? 'user',
          userData.permissions ?? ['rag:confluence']
        ]
      );
      const savedUser = UserRepository.mapRowToUser(result.rows[0]);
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
      if (!UserRepository.isValidUUID(id)) {
        throw new Error('Invalid user ID format');
      }

      const result = await PostgresConnection.executeQuery<any>(
        `SELECT ${UserRepository.SAFE_COLUMNS} FROM users WHERE id = $1`,
        [id]
      );
      return result.rows[0] ? UserRepository.mapRowToUser(result.rows[0]) : null;
    } catch (error: any) {
      logger.error('Error finding user by ID:', error);
      throw new Error(`Failed to find user by ID: ${error.message}`);
    }
  }

  async findAll(): Promise<IUser[]> {
    try {
      const result = await PostgresConnection.executeQuery<any>(
        `SELECT ${UserRepository.SAFE_COLUMNS} FROM users`
      );
      return result.rows.map(UserRepository.mapRowToUser);
    } catch (error: any) {
      logger.error('Error finding users:', error);
      throw new Error(`Failed to find users: ${error.message}`);
    }
  }

  // Auth-specific methods
  async findByEmail(email: string): Promise<IUser | null> {
    try {
      const result = await PostgresConnection.executeQuery<any>(
        `SELECT ${UserRepository.SAFE_COLUMNS} FROM users WHERE LOWER(email) = LOWER($1)`,
        [email]
      );
      return result.rows[0] ? UserRepository.mapRowToUser(result.rows[0]) : null;
    } catch (error: any) {
      logger.error('Error finding user by email:', error);
      throw new Error(`Failed to find user by email: ${error.message}`);
    }
  }

  async findByEmailWithPassword(email: string): Promise<IUser | null> {
    try {
      const result = await PostgresConnection.executeQuery<any>(
        `SELECT ${UserRepository.WITH_PASSWORD_COLUMNS} FROM users WHERE LOWER(email) = LOWER($1)`,
        [email]
      );
      return result.rows[0] ? UserRepository.mapRowToUser(result.rows[0]) : null;
    } catch (error: any) {
      logger.error('Error finding user by email with password:', error);
      throw new Error(`Failed to find user by email: ${error.message}`);
    }
  }

  // Update
  async updateById(id: string, updateData: UpdateUserData): Promise<IUser | null> {
    try {
      if (!UserRepository.isValidUUID(id)) {
        throw new Error('Invalid user ID format');
      }

      const columnMap: Record<string, string> = {
        username: 'username',
        email: 'email',
        password: 'password',
        firstName: 'first_name',
        lastName: 'last_name',
        avatar: 'avatar',
        role: 'role',
        permissions: 'permissions',
        isActive: 'is_active',
        lastLogin: 'last_login'
      };

      const setClauses: string[] = [];
      const values: any[] = [];
      let paramIndex = 1;

      for (const [key, column] of Object.entries(columnMap)) {
        if (Object.prototype.hasOwnProperty.call(updateData, key)) {
          let value = (updateData as any)[key];
          if (key === 'email' && typeof value === 'string') {
            value = value.toLowerCase();
          }
          setClauses.push(`${column} = $${paramIndex}`);
          values.push(value);
          paramIndex++;
        }
      }

      if (setClauses.length === 0) {
        return this.findById(id);
      }

      values.push(id);
      const result = await PostgresWriteConnection.executeQuery<any>(
        `UPDATE users SET ${setClauses.join(', ')}, updated_at = NOW() WHERE id = $${paramIndex}
         RETURNING ${UserRepository.SAFE_COLUMNS}`,
        values
      );

      const updatedUser = result.rows[0] ? UserRepository.mapRowToUser(result.rows[0]) : null;
      if (updatedUser) {
        logger.info(`User updated with ID: ${updatedUser._id}`);
      }

      return updatedUser;
    } catch (error: any) {
      logger.error('Error updating user:', error);
      throw new Error(`Failed to update user: ${error.message}`);
    }
  }

  // Permission helpers
  async addPermission(id: string, permission: string): Promise<IUser | null> {
    try {
      if (!UserRepository.isValidUUID(id)) {
        throw new Error('Invalid user ID format');
      }
      const result = await PostgresWriteConnection.executeQuery<any>(
        `UPDATE users
         SET permissions = CASE WHEN $1 = ANY(permissions) THEN permissions ELSE array_append(permissions, $1) END,
             updated_at = NOW()
         WHERE id = $2
         RETURNING ${UserRepository.SAFE_COLUMNS}`,
        [permission, id]
      );
      const user = result.rows[0] ? UserRepository.mapRowToUser(result.rows[0]) : null;
      if (user) logger.info(`Permission '${permission}' added to user ${id}`);
      return user;
    } catch (error: any) {
      logger.error('Error adding permission:', error);
      throw new Error(`Failed to add permission: ${error.message}`);
    }
  }

  async removePermission(id: string, permission: string): Promise<IUser | null> {
    try {
      if (!UserRepository.isValidUUID(id)) {
        throw new Error('Invalid user ID format');
      }
      const result = await PostgresWriteConnection.executeQuery<any>(
        `UPDATE users SET permissions = array_remove(permissions, $1), updated_at = NOW()
         WHERE id = $2
         RETURNING ${UserRepository.SAFE_COLUMNS}`,
        [permission, id]
      );
      const user = result.rows[0] ? UserRepository.mapRowToUser(result.rows[0]) : null;
      if (user) logger.info(`Permission '${permission}' removed from user ${id}`);
      return user;
    } catch (error: any) {
      logger.error('Error removing permission:', error);
      throw new Error(`Failed to remove permission: ${error.message}`);
    }
  }

  async setPermissions(id: string, permissions: string[]): Promise<IUser | null> {
    try {
      if (!UserRepository.isValidUUID(id)) {
        throw new Error('Invalid user ID format');
      }
      const result = await PostgresWriteConnection.executeQuery<any>(
        `UPDATE users SET permissions = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING ${UserRepository.SAFE_COLUMNS}`,
        [permissions, id]
      );
      const user = result.rows[0] ? UserRepository.mapRowToUser(result.rows[0]) : null;
      if (user) logger.info(`Permissions set for user ${id}: ${permissions.join(', ')}`);
      return user;
    } catch (error: any) {
      logger.error('Error setting permissions:', error);
      throw new Error(`Failed to set permissions: ${error.message}`);
    }
  }

  // Delete
  async deleteById(id: string): Promise<boolean> {
    try {
      if (!UserRepository.isValidUUID(id)) {
        throw new Error('Invalid user ID format');
      }

      const result = await PostgresWriteConnection.executeQuery<any>(
        `DELETE FROM users WHERE id = $1 RETURNING id`,
        [id]
      );

      if (result.rows[0]) {
        logger.info(`User deleted with ID: ${result.rows[0].id}`);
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
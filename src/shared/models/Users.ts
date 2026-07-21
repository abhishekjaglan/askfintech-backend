/**
 * User type — backed by the Postgres `users` table (see
 * backend/postgres-init/14-user-chat-schema.sql).
 *
 * `_id` is kept (as a string UUID) instead of switching every call site to
 * `id`, since existing services/controllers already do `user._id.toString()`.
 * Calling `.toString()` on a string is a no-op, so this stays compatible.
 */
export interface IUser {
  _id: string;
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
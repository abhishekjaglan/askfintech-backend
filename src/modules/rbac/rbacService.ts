/**
 * RBAC Service
 * 
 * Business logic for permission management.
 * Dual-write: MongoDB User.permissions[] (source of truth) + Postgres audit trail.
 */

import { rbacRepository, type PermissionRecord, type AuditRecord } from './rbacRepository.js';
import { userRepository } from '../user/userRepository.js';
import { logger } from '../../shared/utils/logger.js';

export class RbacService {

    constructor() {
        logger.info('✅ RbacService initialized');
    }

    // ========================================================================
    // Read operations (from MongoDB)
    // ========================================================================

    /**
     * Get a user's current permissions from MongoDB
     */
    async getUserPermissions(userId: string): Promise<string[]> {
        const user = await userRepository.findById(userId);
        if (!user) throw new Error('User not found');
        return user.permissions || [];
    }

    /**
     * Check if a user has a specific permission
     */
    async hasPermission(userId: string, module: string, feature: string): Promise<boolean> {
        const permissions = await this.getUserPermissions(userId);
        return permissions.includes(`${module}:${feature}`);
    }

    // ========================================================================
    // Write operations (dual-write: MongoDB + Postgres audit)
    // ========================================================================

    /**
     * Grant a permission to a user
     * @throws if permission string is invalid
     */
    async grantPermission(userId: string, permissionString: string, grantedBy: string): Promise<string[]> {
        // Validate the permission exists in catalog
        const isValid = await rbacRepository.isValidPermission(permissionString);
        if (!isValid) {
            throw new Error(`Invalid permission: '${permissionString}'`);
        }

        // Write 1: Update MongoDB user
        const user = await userRepository.addPermission(userId, permissionString);
        if (!user) throw new Error('User not found');

        // Write 2: Audit trail in Postgres
        await rbacRepository.logPermissionChange(userId, permissionString, 'granted', grantedBy);

        logger.info(`Permission '${permissionString}' granted to user ${userId} by ${grantedBy}`);
        return user.permissions;
    }

    /**
     * Revoke a permission from a user
     */
    async revokePermission(userId: string, permissionString: string, revokedBy: string): Promise<string[]> {
        // Write 1: Update MongoDB user
        const user = await userRepository.removePermission(userId, permissionString);
        if (!user) throw new Error('User not found');

        // Write 2: Audit trail in Postgres
        await rbacRepository.logPermissionChange(userId, permissionString, 'revoked', revokedBy);

        logger.info(`Permission '${permissionString}' revoked from user ${userId} by ${revokedBy}`);
        return user.permissions;
    }

    /**
     * Set all permissions for a user (full replace)
     */
    async setPermissions(userId: string, permissions: string[], performedBy: string): Promise<string[]> {
        // Validate all permissions
        for (const p of permissions) {
            const isValid = await rbacRepository.isValidPermission(p);
            if (!isValid) {
                throw new Error(`Invalid permission: '${p}'`);
            }
        }

        // Get current permissions to calculate diff for audit
        const currentPermissions = await this.getUserPermissions(userId);
        const added = permissions.filter(p => !currentPermissions.includes(p));
        const removed = currentPermissions.filter(p => !permissions.includes(p));

        // Write 1: Update MongoDB user
        const user = await userRepository.setPermissions(userId, permissions);
        if (!user) throw new Error('User not found');

        // Write 2: Audit trail for each change
        for (const p of added) {
            await rbacRepository.logPermissionChange(userId, p, 'granted', performedBy);
        }
        for (const p of removed) {
            await rbacRepository.logPermissionChange(userId, p, 'revoked', performedBy);
        }

        logger.info(`Permissions set for user ${userId} by ${performedBy}: ${permissions.join(', ')}`);
        return user.permissions;
    }

    // ========================================================================
    // Catalog & audit reads (from Postgres)
    // ========================================================================

    /**
     * Get all available permissions from the catalog
     */
    async getAllPermissions(): Promise<PermissionRecord[]> {
        return rbacRepository.getAllPermissions();
    }

    /**
     * Get all active permission strings from Postgres catalog.
     * Single source of truth — used by authService for admin seeding.
     */
    async getAllPermissionStrings(): Promise<string[]> {
        return rbacRepository.getAllPermissionStrings();
    }

    /**
     * Get the audit trail for a user
     */
    async getAuditTrail(userId: string): Promise<AuditRecord[]> {
        return rbacRepository.getAuditTrail(userId);
    }
}

export const rbacService = new RbacService();

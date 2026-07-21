/**
 * RBAC Repository
 * 
 * Postgres queries for the permissions catalog and audit trail.
 * MongoDB permission reads/writes are handled via UserRepository.
 */

import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';
import { logger } from '../../shared/utils/logger.js';

export interface PermissionRecord {
    id: number;
    module: string;
    feature: string;
    description: string;
    is_active: boolean;
}

export interface AuditRecord {
    id: number;
    user_id: string;
    permission_string: string;
    action: 'granted' | 'revoked';
    performed_by: string;
    performed_at: Date;
}

export class RbacRepository {
    /**
     * Get all permission definitions from the catalog
     */
    async getAllPermissions(): Promise<PermissionRecord[]> {
        const result = await PostgresConnection.executeQuery<PermissionRecord>(
            'SELECT id, module, feature, description, is_active FROM permissions WHERE is_active = true ORDER BY module, feature'
        );
        return result.rows;
    }

    /**
     * Log a permission grant or revoke to the audit trail
     */
    async logPermissionChange(
        userId: string,
        permissionString: string,
        action: 'granted' | 'revoked',
        performedBy: string
    ): Promise<void> {
        await PostgresWriteConnection.executeQuery(
            'INSERT INTO user_permissions_audit (user_id, permission_string, action, performed_by) VALUES ($1, $2, $3, $4)',
            [userId, permissionString, action, performedBy]
        );
        logger.info(`RBAC Audit: ${action} '${permissionString}' for user ${userId} by ${performedBy}`);
    }

    /**
     * Get audit trail for a specific user
     */
    async getAuditTrail(userId: string): Promise<AuditRecord[]> {
        const result = await PostgresConnection.executeQuery<AuditRecord>(
            'SELECT id, user_id, permission_string, action, performed_by, performed_at FROM user_permissions_audit WHERE user_id = $1 ORDER BY performed_at DESC',
            [userId]
        );
        return result.rows;
    }

    /**
     * Validate that a permission string exists in the catalog
     */
    async isValidPermission(permissionString: string): Promise<boolean> {
        const [module, feature] = permissionString.split(':');
        if (!module || !feature) return false;

        const result = await PostgresConnection.executeQuery<{ count: string }>(
            'SELECT COUNT(*)::text as count FROM permissions WHERE module = $1 AND feature = $2 AND is_active = true',
            [module, feature]
        );
        return parseInt(result.rows[0]?.count || '0', 10) > 0;
    }

    /**
     * Get all active permission strings from the catalog (e.g. ['rag:confluence', 'dashboard:mje', ...])
     * This is the single source of truth — no hardcoded lists anywhere.
     */
    async getAllPermissionStrings(): Promise<string[]> {
        const result = await PostgresConnection.executeQuery<{ permission_string: string }>(
            `SELECT module || ':' || feature AS permission_string FROM permissions WHERE is_active = true ORDER BY module, feature`
        );
        return result.rows.map(r => r.permission_string);
    }
}

export const rbacRepository = new RbacRepository();

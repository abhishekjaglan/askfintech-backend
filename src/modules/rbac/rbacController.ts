/**
 * RBAC Controller
 * 
 * HTTP endpoints for permission management.
 * All routes require admin:assign_roles permission.
 */

import type { Request, Response } from 'express';
import { rbacService } from './rbacService.js';
import { userRepository } from '../user/userRepository.js';
import { logger } from '../../shared/utils/logger.js';

type IdParams = { id: string };

export class RbacController {

    /**
     * GET /rbac/permissions — List all available permissions from catalog
     */
    async getAllPermissions(req: Request, res: Response): Promise<void> {
        try {
            const permissions = await rbacService.getAllPermissions();
            res.json({ success: true, data: { permissions } });
        } catch (error: any) {
            logger.error('RBAC Controller: getAllPermissions error:', error);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * GET /rbac/users — List all users with their permissions
     */
    async getAllUsersWithPermissions(req: Request, res: Response): Promise<void> {
        try {
            const users = await userRepository.findAll();
            const data = users.map(u => ({
                id: (u._id as any).toString(),
                username: u.username,
                email: u.email,
                firstName: u.firstName,
                lastName: u.lastName,
                permissions: u.permissions || [],
                isActive: u.isActive,
            }));
            res.json({ success: true, data: { users: data } });
        } catch (error: any) {
            logger.error('RBAC Controller: getAllUsersWithPermissions error:', error);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * GET /rbac/users/:id/permissions — Get a user's permissions
     */
    async getUserPermissions(req: Request<IdParams>, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const permissions = await rbacService.getUserPermissions(id);
            res.json({ success: true, data: { userId: id, permissions } });
        } catch (error: any) {
            logger.error('RBAC Controller: getUserPermissions error:', error);
            const status = error.message === 'User not found' ? 404 : 500;
            res.status(status).json({ success: false, message: error.message });
        }
    }

    /**
     * POST /rbac/users/:id/permissions — Grant a permission
     * Body: { permission: "dashboard:mje" }
     */
    async grantPermission(req: Request<IdParams>, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const { permission } = req.body;

            if (!permission || typeof permission !== 'string') {
                res.status(400).json({ success: false, message: 'permission string is required' });
                return;
            }

            const grantedBy = req.user!.userId;
            const permissions = await rbacService.grantPermission(id, permission, grantedBy);
            res.json({ success: true, data: { userId: id, permissions } });
        } catch (error: any) {
            logger.error('RBAC Controller: grantPermission error:', error);
            const status = error.message.startsWith('Invalid permission') ? 400
                : error.message === 'User not found' ? 404 : 500;
            res.status(status).json({ success: false, message: error.message });
        }
    }

    /**
     * DELETE /rbac/users/:id/permissions — Revoke a permission
     * Body: { permission: "dashboard:mje" }
     */
    async revokePermission(req: Request<IdParams>, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const { permission } = req.body;

            if (!permission || typeof permission !== 'string') {
                res.status(400).json({ success: false, message: 'permission string is required' });
                return;
            }

            const revokedBy = req.user!.userId;
            const permissions = await rbacService.revokePermission(id, permission, revokedBy);
            res.json({ success: true, data: { userId: id, permissions } });
        } catch (error: any) {
            logger.error('RBAC Controller: revokePermission error:', error);
            const status = error.message === 'User not found' ? 404 : 500;
            res.status(status).json({ success: false, message: error.message });
        }
    }

    /**
     * PUT /rbac/users/:id/permissions — Set all permissions (full replace)
     * Body: { permissions: ["rag:confluence", "dashboard:mje"] }
     */
    async setPermissions(req: Request<IdParams>, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const { permissions } = req.body;

            if (!Array.isArray(permissions)) {
                res.status(400).json({ success: false, message: 'permissions array is required' });
                return;
            }

            const performedBy = req.user!.userId;
            const updated = await rbacService.setPermissions(id, permissions, performedBy);
            res.json({ success: true, data: { userId: id, permissions: updated } });
        } catch (error: any) {
            logger.error('RBAC Controller: setPermissions error:', error);
            const status = error.message.startsWith('Invalid permission') ? 400
                : error.message === 'User not found' ? 404 : 500;
            res.status(status).json({ success: false, message: error.message });
        }
    }

    /**
     * GET /rbac/users/:id/audit — Get audit trail for a user
     */
    async getAuditTrail(req: Request<IdParams>, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const trail = await rbacService.getAuditTrail(id);
            res.json({ success: true, data: { userId: id, audit: trail } });
        } catch (error: any) {
            logger.error('RBAC Controller: getAuditTrail error:', error);
            res.status(500).json({ success: false, message: error.message });
        }
    }
}

export const rbacController = new RbacController();

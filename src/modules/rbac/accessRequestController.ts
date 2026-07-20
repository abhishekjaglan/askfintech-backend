/**
 * Access Request Controller
 * 
 * HTTP endpoints for self-service permission requests.
 * Public endpoints (any authenticated user): submit, my requests, my pending permissions
 * Admin endpoints (admin:approve_requests): pending list, count, approve, reject
 */

import type { Request, Response } from 'express';
import { accessRequestService } from './accessRequestService.js';
import { logger } from '../../shared/utils/logger.js';

export class AccessRequestController {

    /**
     * POST /access-requests — Submit a new access request
     * Body: { permission: "dashboard:mje", reason?: "Need MJE dashboard access" }
     */
    async submitRequest(req: Request, res: Response): Promise<void> {
        try {
            const { permission, reason } = req.body;

            if (!permission || typeof permission !== 'string') {
                res.status(400).json({ success: false, message: 'permission string is required' });
                return;
            }

            const user = req.user!;
            const request = await accessRequestService.submitRequest(
                user.userId,
                user.email,
                user.email, // name fallback — will be overridden below if available
                permission,
                reason
            );

            res.status(201).json({ success: true, data: { request } });
        } catch (error: any) {
            logger.error('AccessRequest Controller: submitRequest error:', error);
            const message = error.message;
            const status =
                message.startsWith('Invalid permission') ? 400 :
                message === 'You already have this permission' ? 409 :
                message.includes('already exists') ? 409 : 500;
            res.status(status).json({ success: false, message });
        }
    }

    /**
     * GET /access-requests/mine — Get current user's requests
     */
    async getMyRequests(req: Request, res: Response): Promise<void> {
        try {
            const requests = await accessRequestService.getMyRequests(req.user!.userId);
            res.json({ success: true, data: { requests } });
        } catch (error: any) {
            logger.error('AccessRequest Controller: getMyRequests error:', error);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * GET /access-requests/mine/pending-permissions — Get permission strings the user has pending requests for
     */
    async getMyPendingPermissions(req: Request, res: Response): Promise<void> {
        try {
            const permissions = await accessRequestService.getMyPendingPermissions(req.user!.userId);
            res.json({ success: true, data: { permissions } });
        } catch (error: any) {
            logger.error('AccessRequest Controller: getMyPendingPermissions error:', error);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * GET /access-requests/pending — Get all pending requests (admin)
     */
    async getPendingRequests(req: Request, res: Response): Promise<void> {
        try {
            const requests = await accessRequestService.getPendingRequests();
            res.json({ success: true, data: { requests } });
        } catch (error: any) {
            logger.error('AccessRequest Controller: getPendingRequests error:', error);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * GET /access-requests/pending/count — Get count of pending requests (admin, for badge)
     */
    async getPendingCount(req: Request, res: Response): Promise<void> {
        try {
            const count = await accessRequestService.getPendingCount();
            res.json({ success: true, data: { count } });
        } catch (error: any) {
            logger.error('AccessRequest Controller: getPendingCount error:', error);
            res.status(500).json({ success: false, message: error.message });
        }
    }

    /**
     * POST /access-requests/:id/approve — Approve a pending request (admin)
     * Body: { reviewNote?: "Approved for Q1 audit needs" }
     */
    async approveRequest(req: Request, res: Response): Promise<void> {
        try {
            const id = parseInt(req.params.id ?? '', 10);
            if (isNaN(id)) {
                res.status(400).json({ success: false, message: 'Invalid request ID' });
                return;
            }

            const { reviewNote } = req.body;
            const request = await accessRequestService.approveRequest(id, req.user!.userId, reviewNote);
            res.json({ success: true, data: { request } });
        } catch (error: any) {
            logger.error('AccessRequest Controller: approveRequest error:', error);
            const status =
                error.message === 'Request not found' ? 404 :
                error.message === 'Request is no longer pending' ? 409 : 500;
            res.status(status).json({ success: false, message: error.message });
        }
    }

    /**
     * POST /access-requests/:id/reject — Reject a pending request (admin)
     * Body: { reviewNote?: "Not needed for your role" }
     */
    async rejectRequest(req: Request, res: Response): Promise<void> {
        try {
            const id = parseInt(req.params.id ?? '', 10);
            if (isNaN(id)) {
                res.status(400).json({ success: false, message: 'Invalid request ID' });
                return;
            }

            const { reviewNote } = req.body;
            const request = await accessRequestService.rejectRequest(id, req.user!.userId, reviewNote);
            res.json({ success: true, data: { request } });
        } catch (error: any) {
            logger.error('AccessRequest Controller: rejectRequest error:', error);
            const status =
                error.message === 'Request not found' ? 404 :
                error.message === 'Request is no longer pending' ? 409 : 500;
            res.status(status).json({ success: false, message: error.message });
        }
    }
}

export const accessRequestController = new AccessRequestController();

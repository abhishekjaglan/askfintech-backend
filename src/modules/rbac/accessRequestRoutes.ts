/**
 * Access Request Routes
 * 
 * Split middleware:
 *   - Auth-only for submit + user's own requests
 *   - Auth + admin:approve_requests for admin endpoints
 * 
 * Mounted at /api/access-requests in route.ts
 */

import { Router } from 'express';
import { authMiddleware } from '../../shared/middlewares/authMiddleware.js';
import { requirePermission } from '../../shared/middlewares/authorizationMiddleware.js';
import { accessRequestController } from './accessRequestController.js';

export const accessRequestRouter = Router();

// All routes require authentication
accessRequestRouter.use(authMiddleware);

// ---- User endpoints (any authenticated user) ----
accessRequestRouter.post('/', accessRequestController.submitRequest.bind(accessRequestController));
accessRequestRouter.get('/mine', accessRequestController.getMyRequests.bind(accessRequestController));
accessRequestRouter.get('/mine/pending-permissions', accessRequestController.getMyPendingPermissions.bind(accessRequestController));

// ---- Admin endpoints (require admin:approve_requests) ----
accessRequestRouter.get('/pending', requirePermission('admin', 'approve_requests'), accessRequestController.getPendingRequests.bind(accessRequestController));
accessRequestRouter.get('/pending/count', requirePermission('admin', 'approve_requests'), accessRequestController.getPendingCount.bind(accessRequestController));
accessRequestRouter.post('/:id/approve', requirePermission('admin', 'approve_requests'), accessRequestController.approveRequest.bind(accessRequestController));
accessRequestRouter.post('/:id/reject', requirePermission('admin', 'approve_requests'), accessRequestController.rejectRequest.bind(accessRequestController));

// export default accessRequestRouter;

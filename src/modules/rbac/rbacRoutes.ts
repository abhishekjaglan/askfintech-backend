/**
 * RBAC Routes
 * 
 * All routes require authentication + admin:assign_roles permission.
 * Mounted at /api/rbac in route.ts
 */

import { rbacController } from './rbacController.js';
import { createFeatureRouter } from '../../shared/middlewares/authorizationMiddleware.js';

// All RBAC routes require authentication + admin:assign_roles permission
export const rbacRouter = createFeatureRouter('admin', 'assign_roles');

// Permission catalog
rbacRouter.get('/permissions', rbacController.getAllPermissions.bind(rbacController));

// User permission management
rbacRouter.get('/users', rbacController.getAllUsersWithPermissions.bind(rbacController));
rbacRouter.get('/users/:id/permissions', rbacController.getUserPermissions.bind(rbacController));
rbacRouter.post('/users/:id/permissions', rbacController.grantPermission.bind(rbacController));
rbacRouter.delete('/users/:id/permissions', rbacController.revokePermission.bind(rbacController));
rbacRouter.put('/users/:id/permissions', rbacController.setPermissions.bind(rbacController));

// Audit trail
rbacRouter.get('/users/:id/audit', rbacController.getAuditTrail.bind(rbacController));

// export default rbacRouter;

/**
 * Authorization Middleware
 * 
 * Checks that an authenticated user has the required permission(s).
 * Must be used AFTER authMiddleware (relies on req.user being set).
 */

import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { authMiddleware } from './authMiddleware.js';

/**
 * Factory: require a specific permission (module:feature).
 * Returns 403 if the user lacks it.
 */
export const requirePermission = (module: string, feature: string) => {
    const required = `${module}:${feature}`;

    return (req: Request, res: Response, next: NextFunction): void => {
        const permissions: string[] = req.user?.permissions ?? [];

        if (!permissions.includes(required)) {
            res.status(403).json({
                success: false,
                message: `Forbidden: requires '${required}' permission`,
            });
            return;
        }

        next();
    };
};

/**
 * Factory: require ANY of the listed permissions (OR logic).
 */
export const requireAnyPermission = (requiredPermissions: string[]) => {
    return (req: Request, res: Response, next: NextFunction): void => {
        const permissions: string[] = req.user?.permissions ?? [];

        const hasAny = requiredPermissions.some(p => permissions.includes(p));
        if (!hasAny) {
            res.status(403).json({
                success: false,
                message: `Forbidden: requires one of [${requiredPermissions.join(', ')}]`,
            });
            return;
        }

        next();
    };
};

/**
 * Feature Router Factory — the canonical way to create a new feature's router.
 *
 * Every router returned here already has:
 *   1. authMiddleware   — verifies JWT and hydrates req.user with fresh permissions
 *   2. requirePermission(module, feature) — returns 403 if user lacks the permission
 *
 * Usage in a new feature's routes file:
 *   const router = createFeatureRouter('dashboard', 'catm');
 *   router.get('/summary', catmController.getSummary);
 *   export default router;
 *
 * This makes it impossible to forget RBAC when adding new feature routes.
 */
export function createFeatureRouter(module: string, feature: string): Router {
    const router = Router();
    router.use(authMiddleware);
    router.use(requirePermission(module, feature));
    return router;
}

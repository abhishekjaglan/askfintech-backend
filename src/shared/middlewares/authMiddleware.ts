import type { Request, Response, NextFunction } from 'express';
import { authService, type JwtPayload } from '../../modules/auth/authService.js';
import { userRepository } from '../../modules/user/userRepository.js';

declare global {
    namespace Express {
        interface Request {
            user?: JwtPayload;
        }
    }
}

export const authMiddleware = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
        const authHeader = req.headers.authorization;
        
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            res.status(401).json({ 
                success: false, 
                message: 'Access token required' 
            });
            return;
        }

        const token = authHeader.split(' ')[1];
        
        if (!token) {
            res.status(401).json({ 
                success: false, 
                message: 'Invalid token format' 
            });
            return;
        }

        const decoded = authService.verifyToken(token);

        // Hydrate permissions from MongoDB (source of truth) instead of
        // relying on stale JWT payload — ensures permission changes take
        // effect immediately without requiring re-login.
        const freshUser = await userRepository.findById(decoded.userId);
        if (freshUser) {
            decoded.permissions = freshUser.permissions || [];
        }

        req.user = decoded;
        next();
    } catch (error) {
        res.status(401).json({ 
            success: false, 
            message: 'Invalid or expired token' 
        });
    }
};
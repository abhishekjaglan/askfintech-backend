import type { Request, Response } from 'express';
import { authService, type AuthService } from './authService.js';
import { ssoService, type SSOService } from './ssoService.js';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';

/**
 * Authentication Controller
 * 
 * Thin HTTP layer that delegates to AuthService.
 * Handles request/response parsing and HTTP status codes.
 */
export class AuthController {
    private readonly auth: AuthService;
    private readonly sso: SSOService;

    constructor(auth: AuthService = authService, sso: SSOService = ssoService) {
        this.auth = auth;
        this.sso = sso;
    }

    public async signup(req: Request, res: Response): Promise<void> {
        try {
            const { username, email, password, firstName, lastName } = req.body;

            // Validate required fields
            if (!username || !email || !password) {
                res.status(400).json({
                    success: false,
                    message: 'Username, email, and password are required'
                });
                return;
            }

            const result = await this.auth.signup({ username, email, password, firstName, lastName });

            res.status(201).json({
                success: true,
                message: 'User created successfully',
                data: result
            });
        } catch (error: any) {
            logger.error('Auth Controller: Signup error:', error);
            
            // Handle specific errors with appropriate status codes
            if (error.message === 'User already exists') {
                res.status(400).json({
                    success: false,
                    message: error.message
                });
                return;
            }

            res.status(400).json({
                success: false,
                message: error.message || 'Signup failed'
            });
        }
    }

    public async login(req: Request, res: Response): Promise<void> {
        try {
            const { email, password } = req.body;

            // Validate required fields
            if (!email || !password) {
                res.status(400).json({
                    success: false,
                    message: 'Email and password are required'
                });
                return;
            }

            const result = await this.auth.login({ email, password });

            res.status(200).json({
                success: true,
                message: 'Login successful',
                data: result
            });
        } catch (error: any) {
            logger.error('Auth Controller: Login error:', error);
            
            // Handle auth errors with 401
            if (error.message === 'Invalid credentials' || error.message === 'Account is deactivated') {
                res.status(401).json({
                    success: false,
                    message: error.message
                });
                return;
            }

            res.status(400).json({
                success: false,
                message: error.message || 'Login failed'
            });
        }
    }

    public async me(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;
            
            if (!userId) {
                res.status(401).json({
                    success: false,
                    message: 'User not authenticated'
                });
                return;
            }

            const userInfo = await this.auth.getCurrentUser(userId);

            res.status(200).json({
                success: true,
                data: userInfo
            });
        } catch (error: any) {
            logger.error('Auth Controller: Me error:', error);
            
            if (error.message === 'User not found') {
                res.status(404).json({
                    success: false,
                    message: error.message
                });
                return;
            }

            res.status(400).json({
                success: false,
                message: error.message || 'Failed to get user info'
            });
        }
    }

    // ========================================================================
    // SSO Handlers
    // ========================================================================

    /**
     * GET /auth/sso/login
     * Redirects the browser to Azure AD login page.
     */
    public async ssoLogin(req: Request, res: Response): Promise<void> {
        try {
            const loginHint = typeof req.query.login_hint === 'string' ? req.query.login_hint : undefined;
            const { url } = this.sso.buildAuthorizeUrl(loginHint);
            res.redirect(url);
        } catch (error: any) {
            logger.error('Auth Controller: SSO login redirect error:', error);
            res.redirect(`${config.frontend_url}/login?error=sso_init_failed`);
        }
    }

    /**
     * GET /auth/callback
     * Azure AD redirects here with ?code=...&state=...
     * Exchanges code for tokens, finds/creates user, issues JWT,
     * then redirects to frontend with the token.
     */
    public async ssoCallback(req: Request, res: Response): Promise<void> {
        try {
            const { code, state, error: azureError, error_description } = req.query;

            // Azure may redirect with an error (e.g. user cancelled)
            if (azureError) {
                logger.warn(`SSO callback error from Azure: ${azureError} — ${error_description}`);
                res.redirect(`${config.frontend_url}/login?error=${encodeURIComponent(String(azureError))}`);
                return;
            }

            if (!code || !state) {
                res.redirect(`${config.frontend_url}/login?error=missing_code_or_state`);
                return;
            }

            // Validate state (CSRF protection)
            if (!this.sso.validateState(String(state))) {
                logger.warn('SSO callback: invalid or expired state parameter');
                res.redirect(`${config.frontend_url}/login?error=invalid_state`);
                return;
            }

            // Exchange code → tokens → Graph profile → find/create user → issue JWT
            const result = await this.sso.handleCallback(String(code));

            // Redirect to frontend with token
            const frontendCallback = `${config.frontend_url}/sso/callback?token=${encodeURIComponent(result.token)}`;
            res.redirect(frontendCallback);
        } catch (error: any) {
            logger.error('Auth Controller: SSO callback error:', error);
            res.redirect(`${config.frontend_url}/login?error=sso_failed`);
        }
    }
}

export const authController = new AuthController();
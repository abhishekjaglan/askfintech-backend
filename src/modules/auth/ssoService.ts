/**
 * SSO Service — Azure AD OAuth 2.0 / OpenID Connect
 *
 * Handles:
 * - Building the Azure AD authorization URL
 * - Exchanging the authorization code for tokens
 * - Fetching user profile from Microsoft Graph
 * - Finding or creating the local MongoDB user
 * - Issuing the app's own JWT
 */

import crypto from 'crypto';
import { config } from '../../shared/utils/config.js';
import { userRepository } from '../user/userRepository.js';
import { authService } from './authService.js';
import { rbacRepository } from '../rbac/rbacRepository.js';
import { logger } from '../../shared/utils/logger.js';

// ============================================================================
// Types
// ============================================================================

interface AzureTokenResponse {
    access_token: string;
    id_token: string;
    refresh_token?: string;
    expires_in: number;
    token_type: string;
}

interface GraphProfile {
    displayName: string;
    mail: string;
    givenName?: string;
    surname?: string;
    userPrincipalName: string;
    id: string;
}

// ============================================================================
// Service
// ============================================================================

export class SSOService {

    /** Admin emails that get all permissions (quicklook + Graph mail) */
    private readonly ADMIN_EMAILS = ['aj385009@ncratleos.com', 'abhishek.jaglan@ncratleos.com'];
    private readonly CLIENT_ID = config.azure_ad_client_id;
    private readonly CLIENT_SECRET = config.azure_ad_client_secret;
    private readonly REDIRECT_URI = config.azure_ad_redirect_uri;

    private readonly AUTHORIZE_URL = `https://login.microsoftonline.com/${config.azure_ad_tenant_id}/oauth2/v2.0/authorize`;
    private readonly TOKEN_URL = `https://login.microsoftonline.com/${config.azure_ad_tenant_id}/oauth2/v2.0/token`;
    private readonly GRAPH_ME_URL = 'https://graph.microsoft.com/v1.0/me';
    private readonly SCOPES = 'openid profile email User.Read offline_access';
    // In-memory state store with expiry (CSRF protection)
    private stateStore = new Map<string, number>();
    private STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

    /**
     * Generate the Azure AD authorization URL.
     * Returns { url, state } — state must be validated on callback.
     */
    public buildAuthorizeUrl(loginHint?: string): { url: string; state: string } {
        const state = crypto.randomBytes(32).toString('hex');
        this.stateStore.set(state, Date.now());

        // Housekeep expired states
        for (const [s, ts] of this.stateStore) {
            if (Date.now() - ts > this.STATE_TTL_MS) this.stateStore.delete(s);
        }

        const params = new URLSearchParams({
            client_id: this.CLIENT_ID!,
            response_type: 'code',
            redirect_uri: this.REDIRECT_URI!,
            scope: this.SCOPES,
            state,
            response_mode: 'query',
            prompt: 'select_account',
        });

        if (loginHint) {
            params.set('login_hint', loginHint);
        }

        return { url: `${this.AUTHORIZE_URL}?${params.toString()}`, state };
    }

    /**
     * Validate the state parameter from the callback.
     * Deletes the state so it can't be reused.
     */
    public validateState(state: string): boolean {
        const ts = this.stateStore.get(state);
        if (!ts) return false;
        this.stateStore.delete(state);
        return (Date.now() - ts) < this.STATE_TTL_MS;
    }

    /**
     * Exchange the authorization code for access + id tokens.
     */
    public async exchangeCodeForTokens(code: string): Promise<AzureTokenResponse> {
        const body = new URLSearchParams({
            client_id: this.CLIENT_ID!,
            client_secret: this.CLIENT_SECRET!,
            code,
            redirect_uri: this.REDIRECT_URI!,
            grant_type: 'authorization_code',
            scope: this.SCOPES,
        });

        const response = await fetch(this.TOKEN_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
        });

        if (!response.ok) {
            const err = await response.text();
            logger.error('SSO token exchange failed:', err);
            throw new Error('Failed to exchange authorization code for tokens');
        }

        return response.json() as Promise<AzureTokenResponse>;
    }

    /**
     * Fetch the user's profile from Microsoft Graph using the access token.
     */
    public async fetchGraphProfile(accessToken: string): Promise<GraphProfile> {
        const response = await fetch(this.GRAPH_ME_URL, {
            headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (!response.ok) {
            const err = await response.text();
            logger.error('Graph /me call failed:', err);
            throw new Error('Failed to fetch user profile from Microsoft Graph');
        }

        return response.json() as Promise<GraphProfile>;
    }

    /**
     * Full SSO callback handler:
     * 1. Exchange code for tokens
     * 2. Fetch Graph profile
     * 3. Find or create local user
     * 4. Sync admin permissions
     * 5. Issue app JWT
     */
    public async handleCallback(code: string): Promise<{ token: string; user: any }> {
        // Step 1 — tokens
        const tokens = await this.exchangeCodeForTokens(code);
        logger.info('SSO: Tokens obtained from Azure AD');

        // Step 2 — Graph profile
        const profile = await this.fetchGraphProfile(tokens.access_token);
        const email = (profile.mail || profile.userPrincipalName).toLowerCase();
        logger.info(`SSO: Graph profile for ${email} (${profile.displayName})`);

        // Step 3 — find or create user in MongoDB
        let user = await userRepository.findByEmail(email);

        if (!user) {
            // Auto-create with SSO data, no password needed
            const createData: any = {
                username: profile.displayName ?? email.split('@')[0],
                email,
                password: crypto.randomBytes(64).toString('hex'), // random unusable password
            };
            if (profile.givenName) createData.firstName = profile.givenName;
            if (profile.surname) createData.lastName = profile.surname;

            user = await userRepository.create(createData);
            logger.info(`SSO: Created new user for ${email}`);
        } else {
            // Update lastLogin + name if changed
            await userRepository.updateById((user._id as any).toString(), {
                lastLogin: new Date(),
                ...(profile.givenName && { firstName: profile.givenName }),
                ...(profile.surname && { lastName: profile.surname }),
            });
        }

        const userId = (user._id as any).toString();
        let permissions = user.permissions || ['rag:confluence'];

        // Step 4 — Admin sync (same logic as authService.login)
        if (this.ADMIN_EMAILS.includes(email)) {
            try {
                const allPerms = await rbacRepository.getAllPermissionStrings();
                if (allPerms.length > 0) {
                    await userRepository.setPermissions(userId, allPerms);
                    permissions = allPerms;
                    logger.info(`SSO: Admin permissions synced for ${email}`);
                }
            } catch (err) {
                logger.warn('SSO: Could not sync admin permissions', err);
            }
        }

        // Step 5 — Issue app JWT
        const token = authService.generateToken(userId, email, user.role, permissions);

        return {
            token,
            user: {
                id: userId,
                username: user.username,
                email: user.email,
                firstName: user.firstName || profile.givenName,
                lastName: user.lastName || profile.surname,
                role: user.role,
                permissions,
            },
        };
    }
}

export const ssoService = new SSOService();

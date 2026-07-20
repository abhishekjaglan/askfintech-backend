/**
 * Access Request Service
 * 
 * Business logic for self-service permission requests.
 * Users submit requests → admins approve/reject → permission granted on approval.
 */

import { accessRequestRepository, type AccessRequestRecord } from './accessRequestRepository.js';
import { rbacRepository } from './rbacRepository.js';
import { rbacService } from './rbacService.js';
import { userRepository } from '../user/userRepository.js';

import { logger } from '../../shared/utils/logger.js';
import { accessRequestNotifier } from './accessRequestNotifier.js';

export class AccessRequestService {

    /**
     * Submit a new access request
     */
    async submitRequest(
        requesterId: string,
        requesterEmail: string,
        requesterName: string,
        permissionString: string,
        reason?: string
    ): Promise<AccessRequestRecord> {
        // Validate the permission exists in the catalog
        const isValid = await rbacRepository.isValidPermission(permissionString);
        if (!isValid) {
            throw new Error(`Invalid permission: '${permissionString}'`);
        }

        // Check user doesn't already have the permission
        const currentPermissions = await rbacService.getUserPermissions(requesterId);
        if (currentPermissions.includes(permissionString)) {
            throw new Error('You already have this permission');
        }

        // Check no duplicate pending request
        const hasPending = await accessRequestRepository.hasPendingRequest(requesterId, permissionString);
        if (hasPending) {
            throw new Error('A pending request for this permission already exists');
        }

        // Create the request
        const request = await accessRequestRepository.createRequest(
            requesterId, requesterEmail, requesterName, permissionString, reason
        );

        // Send email notification to admins (fire-and-forget)
        this.notifyAdmins(request).catch(err =>
            logger.error('Failed to send access request notification:', err)
        );

        return request;
    }

    /**
     * Approve a pending request — grants the permission
     */
    async approveRequest(requestId: number, adminUserId: string, reviewNote?: string): Promise<AccessRequestRecord> {
        const request = await accessRequestRepository.getRequestById(requestId);
        if (!request) throw new Error('Request not found');
        if (request.status !== 'pending') throw new Error('Request is no longer pending');

        // Grant the permission via RBAC service (dual-write: MongoDB + audit trail)
        await rbacService.grantPermission(request.requester_id, request.permission_string, adminUserId);

        // Update request status
        const updated = await accessRequestRepository.approveRequest(requestId, adminUserId, reviewNote);
        if (!updated) throw new Error('Failed to update request status');

        // Notify requestor of approval (fire-and-forget)
        accessRequestNotifier.sendApprovalNotification(
            request.requester_email,
            request.requester_name,
            request.permission_string,
            reviewNote
        ).catch(err => logger.error('Failed to send approval notification:', err));

        logger.info(`Access request ${requestId} approved: '${request.permission_string}' granted to ${request.requester_id}`);
        return updated;
    }

    /**
     * Reject a pending request
     */
    async rejectRequest(requestId: number, adminUserId: string, reviewNote?: string): Promise<AccessRequestRecord> {
        const request = await accessRequestRepository.getRequestById(requestId);
        if (!request) throw new Error('Request not found');
        if (request.status !== 'pending') throw new Error('Request is no longer pending');

        const updated = await accessRequestRepository.rejectRequest(requestId, adminUserId, reviewNote);
        if (!updated) throw new Error('Failed to update request status');

        // Notify requestor of rejection (fire-and-forget)
        accessRequestNotifier.sendRejectionNotification(
            request.requester_email,
            request.requester_name,
            request.permission_string,
            reviewNote
        ).catch(err => logger.error('Failed to send rejection notification:', err));

        logger.info(`Access request ${requestId} rejected for ${request.requester_id}`);
        return updated;
    }

    /**
     * Get all pending requests (for admin view)
     */
    async getPendingRequests(): Promise<AccessRequestRecord[]> {
        return accessRequestRepository.getPendingRequests();
    }

    /**
     * Get the current user's requests
     */
    async getMyRequests(userId: string): Promise<AccessRequestRecord[]> {
        return accessRequestRepository.getRequestsByUser(userId);
    }

    /**
     * Get count of pending requests (for notification badge)
     */
    async getPendingCount(): Promise<number> {
        return accessRequestRepository.getPendingCount();
    }

    /**
     * Get all pending permission strings for a user (for frontend locked-state check)
     */
    async getMyPendingPermissions(userId: string): Promise<string[]> {
        const requests = await accessRequestRepository.getPendingRequestsByUser(userId);
        return requests.map(r => r.permission_string);
    }

    /**
     * Notify all admins with approve_requests permission
     */
    private async notifyAdmins(request: AccessRequestRecord): Promise<void> {
        // Find all users with admin:approve_requests permission
        const allUsers = await userRepository.findAll();
        const adminEmails = allUsers
            .filter(u => (u.permissions ?? []).includes('admin:approve_requests'))
            .map(u => u.email)
            .filter(Boolean);

        if (adminEmails.length === 0) {
            logger.warn('No admins with admin:approve_requests found — skipping email notification');
            return;
        }

        await accessRequestNotifier.sendRequestNotification(request, adminEmails);
    }
}

export const accessRequestService = new AccessRequestService();

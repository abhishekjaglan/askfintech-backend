/**
 * Access Request Repository
 * 
 * Postgres queries for the access_requests table.
 * Handles CRUD for user self-service permission requests.
 */

import { PostgresConnection, PostgresWriteConnection } from '../../shared/database/postgres.js';
import { logger } from '../../shared/utils/logger.js';

export interface AccessRequestRecord {
    id: number;
    requester_id: string;
    requester_email: string;
    requester_name: string;
    permission_string: string;
    status: 'pending' | 'approved' | 'rejected';
    reason: string | null;
    reviewed_by: string | null;
    review_note: string | null;
    created_at: Date;
    reviewed_at: Date | null;
}

const SELECT_COLUMNS = `
    id, requester_id, requester_email, requester_name,
    permission_string, status, reason,
    reviewed_by, review_note, created_at, reviewed_at
`;

export class AccessRequestRepository {

    async createRequest(
        requesterId: string,
        requesterEmail: string,
        requesterName: string,
        permissionString: string,
        reason?: string
    ): Promise<AccessRequestRecord> {
        const result = await PostgresWriteConnection.executeQuery<AccessRequestRecord>(
            `INSERT INTO access_requests (requester_id, requester_email, requester_name, permission_string, reason)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING ${SELECT_COLUMNS}`,
            [requesterId, requesterEmail, requesterName, permissionString, reason ?? null]
        );
        logger.info(`Access request created: user ${requesterId} requested '${permissionString}'`);
        return result.rows[0]!;
    }

    async getPendingRequests(): Promise<AccessRequestRecord[]> {
        const result = await PostgresConnection.executeQuery<AccessRequestRecord>(
            `SELECT ${SELECT_COLUMNS} FROM access_requests WHERE status = 'pending' ORDER BY created_at DESC`
        );
        return result.rows;
    }

    async getRequestsByUser(requesterId: string): Promise<AccessRequestRecord[]> {
        const result = await PostgresConnection.executeQuery<AccessRequestRecord>(
            `SELECT ${SELECT_COLUMNS} FROM access_requests WHERE requester_id = $1 ORDER BY created_at DESC`,
            [requesterId]
        );
        return result.rows;
    }

    async getRequestById(id: number): Promise<AccessRequestRecord | null> {
        const result = await PostgresConnection.executeQuery<AccessRequestRecord>(
            `SELECT ${SELECT_COLUMNS} FROM access_requests WHERE id = $1`,
            [id]
        );
        return result.rows[0] ?? null;
    }

    async approveRequest(id: number, reviewedBy: string, reviewNote?: string): Promise<AccessRequestRecord | null> {
        const result = await PostgresWriteConnection.executeQuery<AccessRequestRecord>(
            `UPDATE access_requests
             SET status = 'approved', reviewed_by = $2, review_note = $3, reviewed_at = NOW()
             WHERE id = $1 AND status = 'pending'
             RETURNING ${SELECT_COLUMNS}`,
            [id, reviewedBy, reviewNote ?? null]
        );
        if (result.rows[0]) {
            logger.info(`Access request ${id} approved by ${reviewedBy}`);
        }
        return result.rows[0] ?? null;
    }

    async rejectRequest(id: number, reviewedBy: string, reviewNote?: string): Promise<AccessRequestRecord | null> {
        const result = await PostgresWriteConnection.executeQuery<AccessRequestRecord>(
            `UPDATE access_requests
             SET status = 'rejected', reviewed_by = $2, review_note = $3, reviewed_at = NOW()
             WHERE id = $1 AND status = 'pending'
             RETURNING ${SELECT_COLUMNS}`,
            [id, reviewedBy, reviewNote ?? null]
        );
        if (result.rows[0]) {
            logger.info(`Access request ${id} rejected by ${reviewedBy}`);
        }
        return result.rows[0] ?? null;
    }

    async hasPendingRequest(requesterId: string, permissionString: string): Promise<boolean> {
        const result = await PostgresConnection.executeQuery<{ exists: boolean }>(
            `SELECT EXISTS(
                SELECT 1 FROM access_requests
                WHERE requester_id = $1 AND permission_string = $2 AND status = 'pending'
            ) as exists`,
            [requesterId, permissionString]
        );
        return result.rows[0]?.exists ?? false;
    }

    async getPendingCount(): Promise<number> {
        const result = await PostgresConnection.executeQuery<{ count: string }>(
            `SELECT COUNT(*)::text as count FROM access_requests WHERE status = 'pending'`
        );
        return parseInt(result.rows[0]?.count ?? '0', 10);
    }

    async getPendingRequestsByUser(requesterId: string): Promise<AccessRequestRecord[]> {
        const result = await PostgresConnection.executeQuery<AccessRequestRecord>(
            `SELECT ${SELECT_COLUMNS} FROM access_requests WHERE requester_id = $1 AND status = 'pending' ORDER BY created_at DESC`,
            [requesterId]
        );
        return result.rows;
    }
}

export const accessRequestRepository = new AccessRequestRepository();

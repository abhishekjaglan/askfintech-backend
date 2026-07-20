/**
 * Jira Intake Repository
 *
 * Persists submission records to PostgreSQL for audit/tracking.
 */

import { logger } from '../../shared/utils/logger.js';
import { PostgresWriteConnection, PostgresConnection } from '../../shared/database/postgres.js';

export interface JiraIntakeSubmissionRow {
    userId: string;
    userEmail: string;
    userName: string;
    jiraIssueId: string;
    jiraIssueKey: string;
    summary: string;
    improvementType?: string;
    componentId?: string;
    componentName?: string;
    priorityId?: string;
    priorityName?: string;
    tshirtSize?: string;
    needByDate?: string;
    riskDependency?: string;
    hasAttachment: boolean;
}

class JiraIntakeRepository {
    async logSubmission(row: JiraIntakeSubmissionRow): Promise<void> {
        try {
            await PostgresWriteConnection.executeQuery(
                `INSERT INTO jira_intake_submissions
                    (user_id, user_email, user_name, jira_issue_id, jira_issue_key,
                     summary, improvement_type, component_id, component_name,
                     priority_id, priority_name, tshirt_size, need_by_date,
                     risk_dependency, has_attachment)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
                [
                    row.userId,
                    row.userEmail,
                    row.userName,
                    row.jiraIssueId,
                    row.jiraIssueKey,
                    row.summary,
                    row.improvementType || null,
                    row.componentId || null,
                    row.componentName || null,
                    row.priorityId || null,
                    row.priorityName || null,
                    row.tshirtSize || null,
                    row.needByDate || null,
                    row.riskDependency || null,
                    row.hasAttachment,
                ],
            );
            logger.info(`✅ Jira intake submission logged: ${row.jiraIssueKey} by ${row.userEmail}`);
        } catch (error) {
            // Non-blocking — don't fail the request if logging fails
            logger.error('Failed to log Jira intake submission to Postgres', error);
        }
    }

    async getSubmissions(limit = 50, offset = 0): Promise<{ rows: Record<string, unknown>[]; total: number }> {
        const countRes = await PostgresConnection.executeQuery<{ total: number }>(
            'SELECT count(*)::int AS total FROM jira_intake_submissions',
        );
        const total = countRes.rows[0]?.total ?? 0;
        const res = await PostgresConnection.executeQuery(
            'SELECT * FROM jira_intake_submissions ORDER BY created_at DESC LIMIT $1 OFFSET $2',
            [limit, offset],
        );
        return { rows: res.rows, total };
    }

    async getSubmissionsByUser(userId: string): Promise<Record<string, unknown>[]> {
        const res = await PostgresConnection.executeQuery(
            'SELECT * FROM jira_intake_submissions WHERE user_id = $1 ORDER BY created_at DESC',
            [userId],
        );
        return res.rows;
    }
}

export const jiraIntakeRepository = new JiraIntakeRepository();

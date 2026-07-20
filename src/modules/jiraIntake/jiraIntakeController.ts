/**
 * Jira Intake Controller
 *
 * Handles HTTP requests for Jira intake form metadata and issue creation.
 */

import type { Request, Response } from 'express';
import { jiraIntakeService, type JiraIntakeService } from './jiraIntakeService.js';
import { jiraIntakeRepository } from './jiraIntakeRepository.js';
import { jiraIntakeNotifier } from './jiraIntakeNotifier.js';
import { logger } from '../../shared/utils/logger.js';
import type { JiraIntakeRequest } from './jiraIntakeTypes.js';

export class JiraIntakeController {
    private readonly svc: JiraIntakeService;

    constructor(svc: JiraIntakeService = jiraIntakeService) {
        this.svc = svc;
    }

    /**
     * GET /jira-intake/metadata
     * Returns form dropdown options (components, priorities, custom fields).
     */
    public async getMetadata(_req: Request, res: Response): Promise<void> {
        try {
            const metadata = await this.svc.getFormMetadata();
            res.json({ success: true, data: metadata });
        } catch (error) {
            logger.error('Failed to fetch Jira form metadata', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch Jira form metadata',
            });
        }
    }

    /**
     * POST /jira-intake/issues
     * Creates a Jira Story in FTCRI and optionally uploads attachments.
     */
    public async createIssue(req: Request, res: Response): Promise<void> {
        try {
            const body: JiraIntakeRequest = req.body;

            // Validate required fields
            if (!body.summary?.trim()) {
                res.status(400).json({ success: false, message: 'summary is required' });
                return;
            }
            if (!body.componentId) {
                res.status(400).json({ success: false, message: 'componentId is required' });
                return;
            }
            if (!body.requestDetails?.trim()) {
                res.status(400).json({ success: false, message: 'requestDetails is required' });
                return;
            }
            if (!body.businessJustification?.trim()) {
                res.status(400).json({ success: false, message: 'businessJustification is required' });
                return;
            }
            if (!body.priorityId) {
                res.status(400).json({ success: false, message: 'priorityId is required' });
                return;
            }

            const issue = await this.svc.createIssue(body);

            // Log the submission for audit tracking (non-blocking)
            jiraIntakeRepository.logSubmission({
                userId: req.user?.userId ?? 'unknown',
                userEmail: req.user?.email ?? 'unknown',
                userName: req.user?.email ?? 'unknown',
                jiraIssueId: issue.id,
                jiraIssueKey: issue.key,
                summary: body.summary,
                improvementType: body.improvementType,
                componentId: body.componentId,
                ...(body.componentName !== undefined && { componentName: body.componentName }),
                priorityId: body.priorityId,
                ...(body.priorityName !== undefined && { priorityName: body.priorityName }),
                ...(body.tshirtSize !== undefined && { tshirtSize: body.tshirtSize }),
                ...(body.needByDate !== undefined && { needByDate: body.needByDate }),
                ...(body.riskDependency !== undefined && { riskDependency: body.riskDependency }),
                hasAttachment: false,
            });

            logger.info(`Jira issue created by user ${req.user?.userId}: ${issue.key}`);

            // Send confirmation email to the submitter (fire-and-forget)
            if (req.user?.email) {
                jiraIntakeNotifier.sendCreationConfirmation(
                    req.user.email,
                    issue.key,
                    body.summary,
                ).catch(err => logger.error('Failed to send Jira creation confirmation:', err));
            }

            res.status(201).json({ success: true, data: issue });
        } catch (error: any) {
            const msg = error?.response?.data?.errors
                ? JSON.stringify(error.response.data.errors)
                : error?.message ?? 'Unknown error';
            logger.error(`Failed to create Jira issue: ${msg}`);
            res.status(500).json({
                success: false,
                message: 'Failed to create Jira issue',
            });
        }
    }

    /**
     * POST /jira-intake/issues/:issueKey/attachments
     * Uploads an attachment to an existing Jira issue.
     */
    public async uploadAttachment(req: Request, res: Response): Promise<void> {
        try {
            const issueKey = req.params.issueKey;
            const file = req.file;

            if (!issueKey) {
                res.status(400).json({ success: false, message: 'issueKey is required' });
                return;
            }

            if (!file) {
                res.status(400).json({ success: false, message: 'file is required' });
                return;
            }

            const result = await this.svc.uploadAttachment(
                issueKey,
                file.buffer,
                file.originalname,
            );

            res.json({ success: true, data: result });
        } catch (error) {
            logger.error('Failed to upload attachment', error);
            res.status(500).json({
                success: false,
                message: 'Failed to upload attachment',
            });
        }
    }

    /**
     * GET /jira-intake/mine
     * Returns the current user's submitted Jira intake requests.
     */
    public async getMySubmissions(req: Request, res: Response): Promise<void> {
        try {
            const userId = req.user?.userId;
            if (!userId) {
                res.status(401).json({ success: false, message: 'Unauthorized' });
                return;
            }
            const rows = await jiraIntakeRepository.getSubmissionsByUser(userId);
            res.json({ success: true, data: rows });
        } catch (error) {
            logger.error('Failed to fetch user submissions', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch submissions',
            });
        }
    }
}

export const jiraIntakeController = new JiraIntakeController();

/**
 * Jira Intake Email Notifier
 *
 * Sends a confirmation email to the user when a Jira issue is created successfully.
 */

import nodemailer from 'nodemailer';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';

class JiraIntakeNotifier {
    private transporter: nodemailer.Transporter | null = null;
    private isConfigured = false;

    constructor() {
        this.initializeTransporter();
    }

    private initializeTransporter(): void {
        if (!config.sender_email_id || !config.smtp_password) {
            logger.warn('⚠️ JiraIntakeNotifier: SMTP not configured, email notifications disabled');
            return;
        }

        try {
            this.transporter = nodemailer.createTransport({
                host: config.smtp_host,
                port: config.smtp_port,
                secure: config.smtp_secure,
                family: 4, // Force IPv4 — prod VM has no IPv6 route
                auth: {
                    user: config.sender_email_id,
                    pass: config.smtp_password,
                },
                tls: {
                    rejectUnauthorized: false,
                },
            } as Record<string, unknown>);
            this.isConfigured = true;
        } catch (error: any) {
            logger.error('❌ JiraIntakeNotifier: Failed to init transporter:', error.message);
        }
    }

    /**
     * Send confirmation email to the user after successful Jira issue creation.
     */
    async sendCreationConfirmation(
        userEmail: string,
        issueKey: string,
        summary: string,
    ): Promise<boolean> {
        if (!this.isConfigured || !this.transporter) {
            logger.warn('📧 JiraIntakeNotifier: skipping — not configured');
            return false;
        }

        const jiraUrl = `https://ncratleosengtools.atlassian.net/browse/${issueKey}`;
        const subject = `✅ Jira Request Created: ${issueKey}`;
        const html = `
<!DOCTYPE html>
<html>
<head>
    <style>
        body { font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5; margin: 0; }
        .container { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        .header { background: linear-gradient(135deg, #1868db, #0b4ea2); color: #fff; padding: 20px; }
        .header h2 { margin: 0; font-size: 18px; }
        .content { padding: 24px; }
        .field { padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
        .field-label { font-size: 12px; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; }
        .field-value { font-size: 14px; color: #111827; font-weight: 600; margin-top: 2px; }
        .cta { margin-top: 20px; text-align: center; }
        .cta a { display: inline-block; padding: 10px 28px; background: #2563eb; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; }
        .footer { padding: 16px 24px; background: #f8fafc; text-align: center; font-size: 12px; color: #9ca3af; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h2>✅ Your Jira Request Has Been Created</h2>
        </div>
        <div class="content">
            <div class="field">
                <div class="field-label">Issue Key</div>
                <div class="field-value">${issueKey}</div>
            </div>
            <div class="field">
                <div class="field-label">Summary</div>
                <div class="field-value">${summary}</div>
            </div>
            <div class="field">
                <div class="field-label">Created At</div>
                <div class="field-value">${new Date().toLocaleString()}</div>
            </div>
            <div class="cta">
                <a href="${jiraUrl}">View in Jira →</a>
            </div>
        </div>
        <div class="footer">AskFinanceTech — FinTech Centralized Request Intake</div>
    </div>
</body>
</html>`;

        try {
            const info = await this.transporter.sendMail({
                from: `"AskFinanceTech" <${config.sender_email_id}>`,
                to: userEmail,
                subject,
                html,
            });
            logger.info(`📧 Jira creation confirmation sent: ${info.messageId} to ${userEmail}`);
            return true;
        } catch (error: any) {
            logger.error('❌ JiraIntakeNotifier: Failed to send:', error.message);
            return false;
        }
    }
}

export const jiraIntakeNotifier = new JiraIntakeNotifier();

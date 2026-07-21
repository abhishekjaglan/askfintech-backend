/**
 * Access Request Email Notifier
 * 
 * Sends email notifications to admins when a new access request is submitted.
 * Reuses the existing SMTP configuration from emailService.
 */

import nodemailer from 'nodemailer';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';
import type { AccessRequestRecord } from './accessRequestRepository.js';

class AccessRequestNotifier {
    private transporter: nodemailer.Transporter | null = null;
    private isConfigured = false;

    constructor() {
        this.initializeTransporter();
    }

    private initializeTransporter(): void {
        if (!config.sender_email_id || !config.smtp_password) {
            logger.warn('⚠️ AccessRequestNotifier: SMTP not configured, email notifications disabled');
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
            logger.error('❌ AccessRequestNotifier: Failed to init transporter:', error.message);
        }
    }

    /**
     * Send notification email to admin users about a new access request
     */
    async sendRequestNotification(request: AccessRequestRecord, adminEmails: string[]): Promise<boolean> {
        if (!this.isConfigured || !this.transporter || adminEmails.length === 0) {
            logger.warn('📧 AccessRequestNotifier: skipping — not configured or no recipients');
            return false;
        }

        const [module, feature] = request.permission_string.split(':');
        const featureLabel = `${module}:${feature}`;

        const subject = `🔐 New Access Request: ${request.requester_name} → ${featureLabel}`;

        const html = `
<!DOCTYPE html>
<html>
<head>
    <style>
        body { font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5; margin: 0; }
        .container { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        .header { background: linear-gradient(135deg, #d97706, #f59e0b); color: #fff; padding: 20px; }
        .header h2 { margin: 0; font-size: 18px; }
        .content { padding: 24px; }
        .field { padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
        .field-label { font-size: 12px; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; }
        .field-value { font-size: 14px; color: #111827; font-weight: 600; margin-top: 2px; }
        .cta { margin-top: 20px; text-align: center; }
        .cta a { display: inline-block; padding: 10px 28px; background: #4338ca; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; }
        .footer { padding: 16px 24px; background: #f8fafc; text-align: center; font-size: 12px; color: #9ca3af; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h2>🔐 New Access Request</h2>
        </div>
        <div class="content">
            <div class="field">
                <div class="field-label">Requested By</div>
                <div class="field-value">${request.requester_name} (${request.requester_email})</div>
            </div>
            <div class="field">
                <div class="field-label">Permission</div>
                <div class="field-value">${request.permission_string}</div>
            </div>
            ${request.reason ? `
            <div class="field">
                <div class="field-label">Reason</div>
                <div class="field-value">${request.reason}</div>
            </div>` : ''}
            <div class="field">
                <div class="field-label">Submitted</div>
                <div class="field-value">${new Date(request.created_at).toLocaleString()}</div>
            </div>
            <div class="cta">
                <a href="${process.env.FRONTEND_URL || 'http://localhost:5173'}/admin/users">Review in Admin Panel →</a>
            </div>
        </div>
        <div class="footer">AskFinanceTech — Access Request Notification</div>
    </div>
</body>
</html>`;

        try {
            const info = await this.transporter.sendMail({
                from: `"AskFinanceTech" <${config.sender_email_id}>`,
                to: adminEmails.join(', '),
                subject,
                html,
            });
            logger.info(`📧 Access request notification sent: ${info.messageId} to ${adminEmails.join(', ')}`);
            return true;
        } catch (error: any) {
            logger.error('❌ AccessRequestNotifier: Failed to send:', error.message);
            return false;
        }
    }

    /**
     * Send approval notification email to the requestor
     */
    async sendApprovalNotification(
        requesterEmail: string,
        requesterName: string,
        permissionString: string,
        reviewNote?: string
    ): Promise<boolean> {
        if (!this.isConfigured || !this.transporter) {
            logger.warn('📧 AccessRequestNotifier: skipping approval email — not configured');
            return false;
        }

        const subject = `✅ Access Granted: ${permissionString}`;
        const html = `
<!DOCTYPE html>
<html>
<head>
    <style>
        body { font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5; margin: 0; }
        .container { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        .header { background: linear-gradient(135deg, #059669, #10b981); color: #fff; padding: 20px; }
        .header h2 { margin: 0; font-size: 18px; }
        .content { padding: 24px; }
        .field { padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
        .field-label { font-size: 12px; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; }
        .field-value { font-size: 14px; color: #111827; font-weight: 600; margin-top: 2px; }
        .cta { margin-top: 20px; text-align: center; }
        .cta a { display: inline-block; padding: 10px 28px; background: #059669; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; }
        .footer { padding: 16px 24px; background: #f8fafc; text-align: center; font-size: 12px; color: #9ca3af; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h2>✅ Your Access Request Has Been Approved</h2>
        </div>
        <div class="content">
            <div class="field">
                <div class="field-label">Hi</div>
                <div class="field-value">${requesterName}</div>
            </div>
            <div class="field">
                <div class="field-label">Permission Granted</div>
                <div class="field-value">${permissionString}</div>
            </div>
            ${reviewNote ? `
            <div class="field">
                <div class="field-label">Note from Admin</div>
                <div class="field-value">${reviewNote}</div>
            </div>` : ''}
            <div class="field">
                <div class="field-label">Approved At</div>
                <div class="field-value">${new Date().toLocaleString()}</div>
            </div>
            <div class="cta">
                <a href="${process.env.FRONTEND_URL || 'http://localhost:5173'}">Open AskFinanceTech →</a>
            </div>
        </div>
        <div class="footer">AskFinanceTech — Access Notification</div>
    </div>
</body>
</html>`;

        try {
            const info = await this.transporter.sendMail({
                from: `"AskFinanceTech" <${config.sender_email_id}>`,
                to: requesterEmail,
                subject,
                html,
            });
            logger.info(`📧 Approval notification sent: ${info.messageId} to ${requesterEmail}`);
            return true;
        } catch (error: any) {
            logger.error('❌ AccessRequestNotifier: Failed to send approval email:', error.message);
            return false;
        }
    }

    /**
     * Send rejection notification email to the requestor
     */
    async sendRejectionNotification(
        requesterEmail: string,
        requesterName: string,
        permissionString: string,
        reviewNote?: string
    ): Promise<boolean> {
        if (!this.isConfigured || !this.transporter) {
            logger.warn('📧 AccessRequestNotifier: skipping rejection email — not configured');
            return false;
        }

        const subject = `❌ Access Request Declined: ${permissionString}`;
        const html = `
<!DOCTYPE html>
<html>
<head>
    <style>
        body { font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5; margin: 0; }
        .container { max-width: 560px; margin: 0 auto; background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
        .header { background: linear-gradient(135deg, #dc2626, #ef4444); color: #fff; padding: 20px; }
        .header h2 { margin: 0; font-size: 18px; }
        .content { padding: 24px; }
        .field { padding: 10px 0; border-bottom: 1px solid #f1f5f9; }
        .field-label { font-size: 12px; color: #6b7280; text-transform: uppercase; letter-spacing: 0.5px; }
        .field-value { font-size: 14px; color: #111827; font-weight: 600; margin-top: 2px; }
        .cta { margin-top: 20px; text-align: center; }
        .cta a { display: inline-block; padding: 10px 28px; background: #4338ca; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px; }
        .footer { padding: 16px 24px; background: #f8fafc; text-align: center; font-size: 12px; color: #9ca3af; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h2>❌ Your Access Request Was Not Approved</h2>
        </div>
        <div class="content">
            <div class="field">
                <div class="field-label">Hi</div>
                <div class="field-value">${requesterName}</div>
            </div>
            <div class="field">
                <div class="field-label">Permission Requested</div>
                <div class="field-value">${permissionString}</div>
            </div>
            ${reviewNote ? `
            <div class="field">
                <div class="field-label">Reason</div>
                <div class="field-value">${reviewNote}</div>
            </div>` : ''}
            <div class="field">
                <div class="field-label">Reviewed At</div>
                <div class="field-value">${new Date().toLocaleString()}</div>
            </div>
            <div class="cta">
                <a href="${process.env.FRONTEND_URL || 'http://localhost:5173'}">Contact your admin for more information →</a>
            </div>
        </div>
        <div class="footer">AskFinanceTech — Access Notification</div>
    </div>
</body>
</html>`;

        try {
            const info = await this.transporter.sendMail({
                from: `"AskFinanceTech" <${config.sender_email_id}>`,
                to: requesterEmail,
                subject,
                html,
            });
            logger.info(`📧 Rejection notification sent: ${info.messageId} to ${requesterEmail}`);
            return true;
        } catch (error: any) {
            logger.error('❌ AccessRequestNotifier: Failed to send rejection email:', error.message);
            return false;
        }
    }
}

export const accessRequestNotifier = new AccessRequestNotifier();

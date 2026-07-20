/**
 * Email Service for Data Load Alerts
 * 
 * Uses Nodemailer with Office 365 SMTP to send notifications when
 * automated data load jobs fail.
 */

import nodemailer from 'nodemailer';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';

/**
 * Data load alert details
 */
export interface DataLoadAlertDetails {
    jobName: string;
    error: string;
    startedAt?: Date;
    failedAt: Date;
    rowsProcessed?: number;
    expectedRows?: number;
    additionalInfo?: Record<string, any>;
}

/**
 * Data load success details
 */
export interface DataLoadSuccessDetails {
    jobName: string;
    startedAt: Date;
    completedAt: Date;
    rowsProcessed: number;
    additionalInfo?: Record<string, any>;
}

class EmailService {
    private transporter: nodemailer.Transporter | null = null;
    private isConfigured: boolean = false;

    constructor() {
        this.initializeTransporter();
    }

    /**
     * Initialize the SMTP transporter
     */
    private initializeTransporter(): void {
        if (!config.sender_email_id || !config.smtp_password) {
            logger.warn('⚠️ Email service not configured: SENDER_EMAIL_ID or SMTP_PASSWORD missing');
            this.isConfigured = false;
            return;
        }

        if (!config.alert_recipients) {
            logger.warn('⚠️ Email service not configured: ALERT_RECIPIENTS missing');
            this.isConfigured = false;
            return;
        }

        try {
            this.transporter = nodemailer.createTransport({
                host: config.smtp_host,
                port: config.smtp_port,
                secure: config.smtp_secure, // false for STARTTLS
                family: 4, // Force IPv4 — prod VM has no IPv6 route
                auth: {
                    user: config.sender_email_id,
                    pass: config.smtp_password,
                },
                tls: {
                    rejectUnauthorized: false
                }
            } as Record<string, unknown>);

            this.isConfigured = true;
            logger.info('✅ Email service initialized with SMTP transport');
        } catch (error: any) {
            logger.error(`❌ Failed to initialize email transporter: ${String(error?.message || error)}`);
            this.isConfigured = false;
        }
    }

    /**
     * Get the list of alert recipients
     */
    private getRecipients(): string[] {
        return config.alert_recipients
            .split(',')
            .map(email => email.trim())
            .filter(email => email.length > 0);
    }

    /**
     * Send a data load failure alert email
     */
    async sendDataLoadAlert(details: DataLoadAlertDetails): Promise<boolean> {
        if (!this.isConfigured || !this.transporter) {
            logger.warn('📧 Email service not configured, skipping alert email');
            return false;
        }

        const recipients = this.getRecipients();
        if (recipients.length === 0) {
            logger.warn('📧 No recipients configured, skipping alert email');
            return false;
        }

        const subject = `🚨 Data Load Failed: ${details.jobName}`;
        
        const html = this.buildAlertEmailHtml(details);
        const text = this.buildAlertEmailText(details);

        try {
            const info = await this.transporter.sendMail({
                from: `"RAG Data Alerts" <${config.sender_email_id}>`,
                to: recipients.join(', '),
                subject,
                text,
                html,
            });

            logger.info(`📧 Alert email sent: ${info.messageId} to ${recipients.join(', ')}`);
            return true;
        } catch (error: any) {
            logger.error(`❌ Failed to send alert email: ${String(error?.message || error)}`);
            return false;
        }
    }

    /**
     * Send a data load success notification (optional, for monitoring)
     */
    async sendDataLoadSuccess(details: DataLoadSuccessDetails): Promise<boolean> {
        if (!this.isConfigured || !this.transporter) {
            return false;
        }

        const recipients = this.getRecipients();
        if (recipients.length === 0) {
            return false;
        }

        const subject = `✅ Data Load Completed: ${details.jobName}`;
        
        const duration = Math.round((details.completedAt.getTime() - details.startedAt.getTime()) / 1000);

        const html = `
        <!DOCTYPE html>
        <html>
        <head><style>body{font-family:Arial,sans-serif;padding:20px;}.header{background:#28a745;color:white;padding:15px;border-radius:5px;}.details{margin:20px 0;}.row{padding:8px 0;border-bottom:1px solid #eee;}</style></head>
        <body>
            <div class="header"><h2>✅ Data Load Completed Successfully</h2></div>
            <div class="details">
                <div class="row"><strong>Job Name:</strong> ${details.jobName}</div>
                <div class="row"><strong>Started At:</strong> ${details.startedAt.toISOString()}</div>
                <div class="row"><strong>Completed At:</strong> ${details.completedAt.toISOString()}</div>
                <div class="row"><strong>Duration:</strong> ${duration} seconds</div>
                <div class="row"><strong>Rows Processed:</strong> ${details.rowsProcessed.toLocaleString()}</div>
            </div>
        </body>
        </html>`;

        try {
            await this.transporter.sendMail({
                from: `"RAG Data Alerts" <${config.sender_email_id}>`,
                to: recipients.join(', '),
                subject,
                html,
            });
            return true;
        } catch (error: any) {
            logger.error(`❌ Failed to send success email: ${String(error?.message || error)}`);
            return false;
        }
    }

    /**
     * Build the HTML email body for an alert
     */
    private buildAlertEmailHtml(details: DataLoadAlertDetails): string {
        const additionalRows = details.additionalInfo
            ? Object.entries(details.additionalInfo)
                .map(([key, value]) => `<div class="row"><strong>${key}:</strong> ${value}</div>`)
                .join('')
            : '';

        return `
        <!DOCTYPE html>
        <html>
        <head>
            <style>
                body { font-family: Arial, sans-serif; padding: 20px; background: #f5f5f5; }
                .container { max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
                .header { background: #dc3545; color: white; padding: 20px; }
                .header h2 { margin: 0; }
                .content { padding: 20px; }
                .error-box { background: #f8d7da; border: 1px solid #f5c6cb; border-radius: 5px; padding: 15px; margin: 15px 0; color: #721c24; }
                .details { margin: 20px 0; }
                .row { padding: 10px 0; border-bottom: 1px solid #eee; display: flex; }
                .row strong { min-width: 150px; color: #333; }
                .footer { background: #f8f9fa; padding: 15px; text-align: center; font-size: 12px; color: #666; }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h2>🚨 Data Load Failed</h2>
                </div>
                <div class="content">
                    <div class="error-box">
                        <strong>Error:</strong> ${this.escapeHtml(details.error)}
                    </div>
                    <div class="details">
                        <div class="row"><strong>Job Name:</strong> ${details.jobName}</div>
                        <div class="row"><strong>Failed At:</strong> ${details.failedAt.toLocaleString('en-US', { timeZone: 'America/New_York' })} EST</div>
                        ${details.startedAt ? `<div class="row"><strong>Started At:</strong> ${details.startedAt.toLocaleString('en-US', { timeZone: 'America/New_York' })} EST</div>` : ''}
                        ${details.rowsProcessed !== undefined ? `<div class="row"><strong>Rows Processed:</strong> ${details.rowsProcessed.toLocaleString()}</div>` : ''}
                        ${details.expectedRows !== undefined ? `<div class="row"><strong>Expected Rows:</strong> ${details.expectedRows.toLocaleString()}</div>` : ''}
                        ${additionalRows}
                    </div>
                </div>
                <div class="footer">
                    This is an automated alert from the RAG Analytics Platform.<br>
                    Please investigate the data load job and re-run if necessary.
                </div>
            </div>
        </body>
        </html>`;
    }

    /**
     * Build plain text email body for an alert
     */
    private buildAlertEmailText(details: DataLoadAlertDetails): string {
        let text = `DATA LOAD FAILED: ${details.jobName}\n\n`;
        text += `Error: ${details.error}\n\n`;
        text += `Failed At: ${details.failedAt.toISOString()}\n`;
        if (details.startedAt) {
            text += `Started At: ${details.startedAt.toISOString()}\n`;
        }
        if (details.rowsProcessed !== undefined) {
            text += `Rows Processed: ${details.rowsProcessed}\n`;
        }
        if (details.expectedRows !== undefined) {
            text += `Expected Rows: ${details.expectedRows}\n`;
        }
        if (details.additionalInfo) {
            text += '\nAdditional Info:\n';
            for (const [key, value] of Object.entries(details.additionalInfo)) {
                text += `  ${key}: ${value}\n`;
            }
        }
        text += '\n---\nThis is an automated alert from RAG Analytics Platform.';
        return text;
    }

    /**
     * Escape HTML characters for safe email content
     */
    private escapeHtml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    /**
     * Test email configuration by sending a test email
     */
    async testConnection(): Promise<boolean> {
        if (!this.isConfigured || !this.transporter) {
            logger.warn('📧 Email service not configured');
            return false;
        }

        try {
            await this.transporter.verify();
            logger.info('✅ Email transporter verified successfully');
            return true;
        } catch (error: any) {
            logger.error(`❌ Email transporter verification failed: ${String(error?.message || error)}`);
            return false;
        }
    }
}

// Export singleton instance
export const emailService = new EmailService();

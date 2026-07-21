/**
 * Jira Intake Service
 *
 * Handles outbound Jira REST API v3 calls for issue creation,
 * metadata fetching, and attachment uploads.
 */

import axios, { type AxiosInstance } from 'axios';
import { config } from '../../shared/utils/config.js';
import { logger } from '../../shared/utils/logger.js';
import type {
    JiraIntakeRequest,
    JiraIssueResponse,
    JiraFormMetadata,
    JiraComponent,
    JiraPriority,
    JiraFieldOption,
    ADFDocument,
} from './jiraIntakeTypes.js';

export class JiraIntakeService {
    private readonly axiosInstance: AxiosInstance;
    private readonly projectKey: string;
    private readonly storyIssueTypeId: string;

    constructor() {
        const auth = Buffer.from(
            `${config.jira_email}:${config.jira_api_token}`,
        ).toString('base64');

        this.axiosInstance = axios.create({
            baseURL: config.jira_base_url,
            headers: {
                Authorization: `Basic ${auth}`,
                Accept: 'application/json',
                'Content-Type': 'application/json',
            },
            timeout: 30000,
        });

        this.projectKey = config.jira_project_key;
        this.storyIssueTypeId = config.jira_story_issue_type_id;

        logger.info('✅ JiraIntakeService initialized');
    }

    /* ------------------------------------------------------------------ */
    /*  Metadata                                                           */
    /* ------------------------------------------------------------------ */

    async getFormMetadata(): Promise<JiraFormMetadata> {
        const [components, priorities, fields] = await Promise.all([
            this.fetchComponents(),
            this.fetchPriorities(),
            this.fetchCreateMeta(),
        ]);

        // Extract custom field options from createmeta fields
        const improvementTypes = this.extractFieldOptions(fields, 'customfield_10827');
        const tshirtSizes = this.extractFieldOptions(fields, 'customfield_10170');

        return { components, priorities, improvementTypes, tshirtSizes };
    }

    private async fetchComponents(): Promise<JiraComponent[]> {
        const res = await this.axiosInstance.get(
            `/rest/api/3/project/${this.projectKey}/components`,
        );
        return res.data.map((c: { id: string; name: string }) => ({
            id: c.id,
            name: c.name,
        }));
    }

    private async fetchPriorities(): Promise<JiraPriority[]> {
        const res = await this.axiosInstance.get('/rest/api/3/priority');
        return res.data.map((p: { id: string; name: string; description?: string }) => ({
            id: p.id,
            name: p.name,
            description: p.description,
        }));
    }

    private async fetchCreateMeta(): Promise<Array<Record<string, unknown>>> {
        const res = await this.axiosInstance.get(
            `/rest/api/3/issue/createmeta/${this.projectKey}/issuetypes/${this.storyIssueTypeId}`,
            { params: { maxResults: 100 } },
        );
        // API returns { fields: [...] } — each field has fieldId, name, allowedValues etc.
        return res.data.fields ?? [];
    }

    private extractFieldOptions(
        fields: Array<Record<string, unknown>>,
        fieldKey: string,
    ): JiraFieldOption[] {
        const field = fields.find(
            (f: Record<string, unknown>) => (f as { fieldId?: string }).fieldId === fieldKey,
        );
        if (!field) return [];
        const allowed = (field as { allowedValues?: Array<{ id: string; value: string }> })
            .allowedValues ?? [];
        return allowed.map((v) => ({ id: String(v.id), value: v.value }));
    }

    /* ------------------------------------------------------------------ */
    /*  Issue Creation                                                     */
    /* ------------------------------------------------------------------ */

    async createIssue(data: JiraIntakeRequest): Promise<JiraIssueResponse> {
        const description = this.buildDescription(data);

        const fields: Record<string, unknown> = {
            project: { key: this.projectKey },
            issuetype: { id: this.storyIssueTypeId },
            summary: data.summary,
            description,
            components: [{ id: data.componentId }],
            priority: { id: data.priorityId },
        };

        if (data.improvementType) {
            fields['customfield_10827'] = { value: data.improvementType };
        }
        if (data.tshirtSize) {
            fields['customfield_10170'] = { value: data.tshirtSize };
        }
        if (data.needByDate) {
            fields['duedate'] = data.needByDate;
        }
        if (data.customerName) {
            fields['customfield_10108'] = {
                version: 1,
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: data.customerName }] }],
            };
        }

        const res = await this.axiosInstance.post('/rest/api/3/issue', { fields });
        logger.info(`✅ Jira issue created: ${res.data.key}`);
        return res.data;
    }

    /* ------------------------------------------------------------------ */
    /*  Attachment Upload                                                  */
    /* ------------------------------------------------------------------ */

    async uploadAttachment(
        issueKey: string,
        fileBuffer: Buffer,
        filename: string,
    ): Promise<unknown> {
        const FormData = (await import('form-data')).default;
        const form = new FormData();
        form.append('file', fileBuffer, { filename });

        const res = await this.axiosInstance.post(
            `/rest/api/3/issue/${issueKey}/attachments`,
            form,
            {
                headers: {
                    ...form.getHeaders(),
                    'X-Atlassian-Token': 'no-check',
                },
                maxContentLength: Infinity,
                maxBodyLength: Infinity,
            },
        );
        logger.info(`✅ Attachment uploaded to ${issueKey}: ${filename}`);
        return res.data;
    }

    /* ------------------------------------------------------------------ */
    /*  ADF Description Builder                                            */
    /* ------------------------------------------------------------------ */

    private buildDescription(data: JiraIntakeRequest): ADFDocument {
        const doc: ADFDocument = {
            version: 1,
            type: 'doc',
            content: [
                {
                    type: 'heading',
                    attrs: { level: 3 },
                    content: [{ type: 'text', text: 'Request Details' }],
                },
                {
                    type: 'paragraph',
                    content: [{ type: 'text', text: data.requestDetails }],
                },
                {
                    type: 'heading',
                    attrs: { level: 3 },
                    content: [{ type: 'text', text: 'Business Justification' }],
                },
                {
                    type: 'paragraph',
                    content: [{ type: 'text', text: data.businessJustification }],
                },
            ],
        };

        if (data.riskDependency) {
            doc.content.push(
                {
                    type: 'heading',
                    attrs: { level: 3 },
                    content: [{ type: 'text', text: 'Risk / Dependency' }],
                },
                {
                    type: 'paragraph',
                    content: [{ type: 'text', text: data.riskDependency }],
                },
            );
        }

        if (data.riskDetails) {
            doc.content.push({
                type: 'paragraph',
                content: [
                    { type: 'text', text: 'Details: ', marks: [{ type: 'strong' }] },
                    { type: 'text', text: data.riskDetails },
                ],
            });
        }

        return doc;
    }
}

export const jiraIntakeService = new JiraIntakeService();

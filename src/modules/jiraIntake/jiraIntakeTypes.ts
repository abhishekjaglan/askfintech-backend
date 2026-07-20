/**
 * Types for the Jira Intake module
 */

export interface JiraIntakeRequest {
    summary: string;
    improvementType: string;
    componentId: string;
    componentName?: string;
    requestDetails: string;
    businessJustification: string;
    priorityId: string;
    priorityName?: string;
    needByDate?: string;
    tshirtSize?: string;
    riskDependency?: string;
    riskDetails?: string;
    customerName?: string;
}

export interface JiraIssueResponse {
    id: string;
    key: string;
    self: string;
}

export interface JiraComponent {
    id: string;
    name: string;
}

export interface JiraPriority {
    id: string;
    name: string;
    description?: string;
}

export interface JiraFieldOption {
    id: string;
    value: string;
}

export interface JiraFormMetadata {
    components: JiraComponent[];
    priorities: JiraPriority[];
    improvementTypes: JiraFieldOption[];
    tshirtSizes: JiraFieldOption[];
}

/** ADF (Atlassian Document Format) building block */
export interface ADFDocument {
    version: 1;
    type: 'doc';
    content: ADFNode[];
}

export interface ADFNode {
    type: string;
    content?: ADFNode[];
    text?: string;
    attrs?: Record<string, unknown>;
    marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
}

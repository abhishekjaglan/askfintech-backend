export interface TargetSpace {
    key: string;
    name: string;
}

export interface ConfluenceSpace {
    id: string;
    key: string;
    name: string;
    type: 'global' | 'personal';
    status: 'current' | 'archived';
    description?: {
        plain?: { value: string };
        view?: { value: string };
    };
    homepageId?: string;
    _links?: {
        webui: string;
        [key: string]: any;
    };
}

export interface ConfluencePage {
    id: string;
    status: 'current' | 'trashed' | 'deleted' | 'draft';
    title: string;
    spaceId: string;
    parentId?: string;
    parentType?: 'page' | 'whiteboard' | 'database';
    position?: number;
    authorId: string;
    ownerId: string;
    createdAt: string;
    version: {
        number: number;
        message?: string;
        createdAt: string;
        minorEdit: boolean;
        authorId: string;
    };
    body?: {
        storage?: {
            value: string;
            representation: 'storage';
        };
        view?: {
            value: string;
            representation: 'view';
        };
        atlas_doc_format?: {
            value: string;
            representation: 'atlas_doc_format';
        };
    };
    labels?: Array<{
        prefix: string;
        name: string;
        id: string;
    }>;
    _links?: {
        webui: string;
        editui?: string;
        tinyui?: string;
        base?: string;
    };
}

export interface ConfluencePageListResponse {
    results: ConfluencePage[];
    _links?: {
        next?: string;
        base?: string;
    };
}

export interface ConfluenceSpaceListResponse {
    results: ConfluenceSpace[];
    _links?: {
        next?: string;
        base?: string;
    };
}

// ============================================================================
// Request Types for Confluence API
// ============================================================================

export interface CreatePageRequest {
    spaceId: string;
    status: 'current' | 'draft';
    title: string;
    parentId?: string;
    body: {
        representation: 'storage' | 'atlas_doc_format';
        value: string;
    };
}

export interface UpdatePageRequest {
    id: string;
    status: 'current' | 'draft';
    title: string;
    body: {
        representation: 'storage' | 'atlas_doc_format';
        value: string;
    };
    version: {
        number: number;
        message?: string;
    };
}

// ============================================================================
// MCP Tool Input Types
// ============================================================================

export interface ReadPageInput {
    pageId: string;
    bodyFormat?: 'storage' | 'view';
}

export interface ListPagesInput {
    spaceKey: string;
    limit?: number;
    depth?: 'root' | 'all';
    includeContent?: boolean;
}

export interface CreatePageInput {
    spaceKey: string;
    title: string;
    content: string;        // Confluence Storage Format (XHTML)
    parentPageId?: string;
}

export interface UpdatePageInput {
    pageId: string;
    title?: string;
    content: string;        // Confluence Storage Format (XHTML)
    versionMessage?: string;
    appendMode?: boolean;
}

// ============================================================================
// MCP Tool Response Types
// ============================================================================

export interface ReadPageResponse {
    success: boolean;
    page: {
        id: string;
        title: string;
        spaceId: string;
        status: string;
        version: {
            number: number;
            message?: string;
        };
        body?: {
            storage?: { value: string };
            view?: { value: string };
        };
        _links?: {
            webui: string;
        };
    };
    webUrl: string;
    error?: string;
}

export interface ListPagesResponse {
    success: boolean;
    space: {
        id: string;
        key: string;
        name: string;
    };
    pages: Array<{
        id: string;
        title: string;
        status: string;
        body?: {
            storage?: { value: string };
            view?: { value: string };
        };
    }>;
    totalPages: number;
    hasMore: boolean;
    error?: string;
}

export interface CreatePageResponse {
    success: boolean;
    page: {
        id: string;
        title: string;
        spaceId: string;
        status: string;
        version: {
            number: number;
        };
    };
    webUrl: string;
    message: string;
    error?: string;
}

export interface UpdatePageResponse {
    success: boolean;
    page: {
        id: string;
        title: string;
        version: {
            number: number;
        };
    };
    webUrl: string;
    message: string;
    error?: string;
}

// ============================================================================
// Config Type
// ============================================================================

export interface Config {
    // Azure OpenAI
    AZURE_OPENAI_API_KEY: string;
    AZURE_OPENAI_ENDPOINT: string;
    AZURE_OPENAI_API_VERSION: string;
    CHAT_DEPLOYMENT_NAME: string;
    // Confluence
    CONFLUENCE_BASE_URL: string;
    CONFLUENCE_EMAIL: string;
    CONFLUENCE_API_TOKEN: string;
}
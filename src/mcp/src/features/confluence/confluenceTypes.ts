/**
 * Target Space Configuration
 * Maps space keys to friendly names for LLM assistance
 */
export interface TargetSpace {
    key: string;   // Space key (e.g., 'EA', 'CLOUDPLATFORMSERVICES')
    name: string;  // Friendly display name (e.g., 'Enterprise Architecture')
}

/**
 * Confluence Space from V2 API
 */
export interface ConfluenceSpace {
    id: string;           // Numeric ID as string
    key: string;          // Space key (e.g., "EA", "CLOUDPLATFORMSERVICES")
    name: string;         // Display name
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

/**
 * Confluence Page from V2 API
 */
export interface ConfluencePage {
    id: string;           // Page ID (numeric string)
    status: 'current' | 'trashed' | 'deleted' | 'draft';
    title: string;
    spaceId: string;
    parentId?: string;
    parentType?: 'page' | 'whiteboard' | 'database';
    position?: number;
    authorId: string;
    ownerId: string;
    createdAt: string;    // ISO 8601 timestamp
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

/**
 * Paginated response for listing pages
 */
export interface ConfluencePageListResponse {
    results: ConfluencePage[];
    _links?: {
        next?: string;
        base?: string;
    };
}

/**
 * Paginated response for listing spaces
 */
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

/**
 * Request body for creating a page (V2 API)
 */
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

/**
 * Request body for updating a page (V2 API)
 */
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

/**
 * Input for confluence_read_page tool
 */
export interface ReadPageInput {
    pageId: string;
    bodyFormat?: 'storage' | 'view';
}

/**
 * Input for confluence_list_pages tool
 */
export interface ListPagesInput {
    spaceKey: string;          // Will be resolved to spaceId
    limit?: number;
    depth?: 'root' | 'all';
    includeContent?: boolean;  // Whether to include page body content
}

/**
 * Input for confluence_create_page tool
 */
export interface CreatePageInput {
    spaceKey: string;          // Will be resolved to spaceId
    title: string;
    content: string;           // Markdown/plaintext/storage format
    parentPageId?: string;
    formatWithAI?: boolean;    // Use LLM to format content (default: true)
}

/**
 * Input for confluence_update_page tool
 */
export interface UpdatePageInput {
    pageId: string;
    title?: string;            // Optional - keeps existing if not provided
    content: string;
    versionMessage?: string;
    appendMode?: boolean;      // Append instead of replace
    formatWithAI?: boolean;    // Use LLM to format content (default: true)
}

/**
 * Input for analyze_and_publish_to_confluence tool
 */
export interface AnalyzeAndPublishInput {
    // GitHub analysis parameters
    repositoryName: string;
    analysisQuery: string;     // The analysis question
    branch?: string;
    
    // Confluence publishing parameters
    spaceKey: string;          // Will be resolved to spaceId
    pageTitle: string;
    parentPageId?: string;
    existingPageId?: string;   // If provided, updates instead of creates
    
    // Formatting options
    includeTableOfContents?: boolean;
    includeMetadataPanel?: boolean;
}

// ============================================================================
// MCP Tool Response Types
// ============================================================================

/**
 * Response for confluence_read_page tool
 */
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
    /** Pre-formatted readable content (markdown) for display */
    formattedContent?: string;
    error?: string;
}

/**
 * Response for confluence_list_pages tool
 */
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

/**
 * Response for confluence_create_page tool
 */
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

/**
 * Response for confluence_update_page tool
 */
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

/**
 * Response for analyze_and_publish_to_confluence tool
 */
export interface AnalyzeAndPublishResponse {
    success: boolean;
    
    // GitHub analysis metadata
    analysis: {
        repository: {
            owner: string;
            name: string;
            branch: string;
        };
        query: string;
        filesAnalyzed: number;
        processingTimeMs: number;
    };
    
    // Confluence publishing result
    confluence: {
        pageId: string;
        title: string;
        spaceKey: string;
        version: number;
        action: 'created' | 'updated';
    };
    
    webUrl: string;
    totalProcessingTimeMs: number;
    message: string;
    error?: string;
}

// ============================================================================
// Formatter Types
// ============================================================================

/**
 * Options for formatting content for Confluence
 */
export interface ConfluenceFormatOptions {
    includeTableOfContents?: boolean;
    includeMetadataPanel?: boolean;
    includeCodeBlocks?: boolean;
    expandLargeSections?: boolean;
}

/**
 * GitHub analysis result structure for publishing to Confluence
 */
export interface GithubAnalysisForPublishing {
    repository: {
        owner: string;
        name: string;
        branch: string;
    };
    analysisQuery: string;
    analysisResult: string;
    filesAnalyzed: string[];
    processingTimeMs: number;
    timestamp: string;
}

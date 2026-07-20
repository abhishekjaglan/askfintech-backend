export interface Config {
    AZURE_OPENAI_API_KEY: string;
    AZURE_OPENAI_ENDPOINT: string;
    AZURE_OPENAI_API_VERSION: string;
    CHAT_DEPLOYMENT_NAME: string;
    EMBEDDING_DEPLOYMENT_NAME: string;
    AZURE_SEARCH_ENDPOINT: string;
    AZURE_SEARCH_API_KEY: string;
    AZURE_SEARCH_INDEX: string;
}

// MCP Tool Input
export interface SearchConfluenceInput {
    query: string;
    top?: number;
    filter?: string;
    temperature?: number;
    maxTokens?: number;
}

// MCP Tool Response
export interface SearchConfluenceResponse {
    success: boolean;
    answer: string;
    sources: ConfluenceSource[];
    processingTimeMs: number;
    error?: string;
}

export interface ConfluenceSource {
    pageId: string;
    title: string;
    url: string;
    spaceName: string;
    spaceKey: string;
    author: string;
    excerpt: string;
    score?: number;
    rerankerScore?: number;
}

// Azure AI Search document shape
export interface ConfluenceDocument {
    id: string;
    pageId: string;
    title: string;
    content: string;
    contentPreview: string;
    spaceKey: string;
    spaceName: string;
    url: string;
    createdDate: string;
    lastModified: string;
    author: string;
    labels: string[];
    contentVector?: number[];
    chunkIndex?: number;
    totalChunks?: number;
    chunkContent?: string;
}
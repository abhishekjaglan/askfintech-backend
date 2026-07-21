export interface ChatRequest {
    prompt: string;
    temperature?: number;
    maxTokens?: number;
    conversationId?: string;
    analysisMode?: 'auto' | 'fast' | 'deep';
    allowWriteTools?: boolean;
    /** Dataset manifest keys (e.g. ['mje_ncr']) selected in the frontend picker. Presence routes the request to the DAG text-to-SQL engine instead of the general ReAct flow. */
    selectedDatasets?: string[];
    /**
     * Which mode-scoped orchestrator handles this request. 'business' -> constrained text-to-SQL
     * DAG engine (requires >=1 selectedDatasets) + optional Confluence publish. 'developer' ->
     * GitHub/Confluence/RAG-knowledge-base tools via a single bounded LLM tool-selection loop.
     * Optional for backward compatibility; defaults to 'business' when absent.
     */
    mode?: 'business' | 'developer';
}

export interface VisualizationConfig {
    type: 'bar' | 'line' | 'pie' | 'donut' | 'area';
    title: string;
    data: Record<string, any>[];
    xKey?: string;        // For bar/line charts: X-axis column
    yKey?: string;        // For bar/line charts: Y-axis column
    categoryKey?: string; // For pie/donut charts: category column
    valueKey?: string;    // For pie/donut charts: value column
    colors?: string[];
}

export interface ChatResponse {
    answer: string;
    sources: SourceReference[] | ConfluenceSourceReference[];
    threadId?: string;
    conversationId?: string;
    processingTimeMs: number;
    visualization?: VisualizationConfig;
}

export interface SourceReference {
    fileId: string;
    fileName: string;
    quote: string;
    startIndex?: number;
    endIndex?: number;
}

export interface ThreadMessage {
    id: string;
    role: 'user' | 'assistant';
    content: MessageContent[];
    created_at: number;
}

export interface MessageContent {
    type: 'text';
    text: {
        value: string;
        annotations: Annotation[];
    };
}

export interface Annotation {
    type: 'file_citation';
    text: string;
    file_citation: {
        file_id: string;
        quote?: string;
    };
    start_index: number;
    end_index: number;
}

/**
 * Confluence Document (from AI Search)
 * Enhanced to support chunking for improved retrieval
 */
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
    // Chunking support fields
    chunkIndex?: number;
    totalChunks?: number;
    chunkContent?: string;
    parentId?: string;
}

/**
 * Source reference for Confluence AI Search results
 */
export interface ConfluenceSourceReference {
    pageId: string;
    title: string;
    url: string;
    spaceName: string;
    spaceKey: string;
    author?: string;
    excerpt?: string;
    score?: number;
    rerankerScore?: number;
}

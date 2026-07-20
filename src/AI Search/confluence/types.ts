/**
 * Confluence Data Types
 * Type definitions for Confluence API responses and internal data structures
 */

export interface ConfluenceSpace {
    id: string;
    key: string;
    name: string;
    type: 'global' | 'personal';
    status: string;
    _links?: {
        webui?: string;
    };
}

export interface ConfluenceSpaceWithCount extends ConfluenceSpace {
    pageCount: number;
    rank?: number;
}

export interface ConfluencePage {
    id: string;
    title: string;
    type: string;
    status: string;
    history?: {
        createdDate?: string;
        createdBy?: {
            email?: string;
            displayName?: string;
        };
    };
    _links?: {
        webui?: string;
    };
}

export interface ConfluencePageContent {
    id: string;
    title: string;
    type: string;
    status: string;
    body?: {
        storage?: {
            value: string;
            representation: string;
        };
    };
    version?: {
        number: number;
        when: string;
        by: {
            displayName: string;
            email?: string;
            accountId: string;
        };
    };
    history?: {
        createdDate?: string;
        createdBy?: {
            email?: string;
            displayName?: string;
        };
    };
    space?: {
        id: string;
        key: string;
        name: string;
        type: string;
    };
    ancestors?: Array<{
        id: string;
        title: string;
    }>;
    metadata?: {
        labels?: {
            results: Array<{
                name: string;
            }>;
        };
    };
    _links?: {
        webui?: string;
    };
}

export interface ExtractedPageData {
    pageId: string;
    title: string;
    content: string;
    rawHtml?: string;
    
    // Space metadata
    spaceKey: string;
    spaceName: string;
    spaceId: string;
    spaceType: 'global' | 'personal';
    
    // Version metadata
    version: number;
    createdDate: string;
    lastModified: string;
    author: string;
    authorEmail?: string;
    authorId: string;
    
    // Hierarchy
    ancestors: Array<{
        id: string;
        title: string;
    }>;
    
    // Tags
    labels: string[];
    
    // Link
    webUrl: string;
    
    // Processing metadata
    extractedAt: string;
}

export interface SpaceRanking {
    spaceId: string;
    spaceKey: string;
    spaceName: string;
    spaceType: 'global' | 'personal';
    pageCount: number;
    rank: number;
    webUrl?: string;
}

export interface ExtractionProgress {
    totalSpaces: number;
    completedSpaces: number;
    totalPages: number;
    extractedPages: number;
    failedPages: number;
    currentSpace?: string;
    errors: Array<{
        pageId?: string;
        spaceKey?: string;
        error: string;
        timestamp: string;
    }>;
}

// ============================================================================
// CHUNKING TYPES - For intelligent document splitting
// ============================================================================

/**
 * Configuration for the chunking service
 */
export interface ChunkingConfig {
    /** Target chunk size in tokens (default: 500) */
    chunkSize: number;
    /** Overlap between chunks in tokens (default: 100) */
    chunkOverlap: number;
    /** Minimum chunk size to keep (default: 50) */
    minChunkSize: number;
    /** Whether to include metadata in chunk text for embedding */
    includeMetadataInEmbedding: boolean;
}

/**
 * Represents a single chunk of a document
 */
export interface DocumentChunk {
    // Chunk identifiers
    id: string;                      // Unique chunk ID: confluence_{spaceKey}_{pageId}_chunk_{index}
    pageId: string;                  // Parent page ID
    chunkIndex: number;              // 0-based index of this chunk
    totalChunks: number;             // Total chunks for this page
    
    // Content
    title: string;                   // Page title (duplicated for context)
    chunkContent: string;            // The actual chunk text
    chunkPreview: string;            // First 200 chars for quick display
    fullContent: string;             // Full page content (stored for retrieval)
    
    // Context for better retrieval
    contextBefore: string;           // Last 50 chars of previous chunk
    contextAfter: string;            // First 50 chars of next chunk
    sectionHeader?: string;          // Nearest section header if available
    
    // Space information
    spaceKey: string;
    spaceName: string;
    spaceId: string;
    spaceType: string;
    
    // Metadata
    url: string;
    webUrl: string;
    createdDate: string;
    lastModified: string;
    author: string;
    authorEmail: string | null;
    
    // Hierarchy
    ancestorTitles: string;
    depth: number;
    
    // Tags
    labels: string[];
    
    // Vector (added during upload)
    contentVector?: number[];
    
    // Processing metadata
    tokenCount: number;              // Approximate token count
    extractedAt: string;
}

/**
 * Page document before chunking (intermediate format)
 */
export interface PageDocument {
    // Identifiers
    id: string;
    pageId: string;
    
    // Content
    title: string;
    content: string;
    contentPreview: string;
    
    // Space information
    spaceKey: string;
    spaceName: string;
    spaceId: string;
    spaceType: string;
    
    // Metadata
    url: string;
    webUrl: string;
    createdDate: string;
    lastModified: string;
    author: string;
    authorEmail: string | null;
    
    // Hierarchy
    ancestors: Array<{ id: string; title: string }>;
    ancestorTitles: string;
    depth: number;
    
    // Tags
    labels: string[];
    
    // Storage metadata
    blobPath: string;
    extractedAt: string;
    version: number;
}

/**
 * Search document format for Azure AI Search index
 */
export interface SearchDocument {
    id: string;
    pageId: string;
    chunkIndex: number;
    totalChunks: number;
    
    title: string;
    content: string;                 // Full page content for retrieval
    chunkContent: string;            // Chunk text
    contentPreview: string;          // Preview for display
    
    spaceKey: string;
    spaceName: string;
    spaceId: string;
    spaceType: string;
    
    url: string;
    webUrl: string;
    createdDate: string;
    lastModified: string;
    author: string;
    authorEmail: string | null;
    
    ancestorTitles: string;
    depth: number;
    labels: string[];
    
    contentVector: number[];
}

/**
 * Target space configuration
 */
export interface TargetSpace {
    key: string;
    name: string;
}

/**
 * Pipeline configuration
 */
export interface PipelineConfig {
    // Confluence settings
    confluenceBaseUrl: string;
    confluenceEmail: string;
    confluenceApiToken: string;
    
    // Azure Storage settings
    azureStorageConnectionString: string;
    containerName: string;
    
    // Azure Search settings
    searchEndpoint: string;
    searchApiKey: string;
    indexName: string;
    
    // Azure OpenAI settings
    openaiEndpoint: string;
    openaiKey: string;
    embeddingModel: string;
    
    // Chunking settings
    chunking: ChunkingConfig;
    
    // Target spaces
    targetSpaces: TargetSpace[];
    
    // Processing settings
    batchSize: number;
    maxRetries: number;
    retryDelay: number;
}

/**
 * Pipeline execution result
 */
export interface PipelineResult {
    success: boolean;
    startTime: string;
    endTime: string;
    durationMs: number;
    
    extraction: {
        totalPages: number;
        extractedPages: number;
        failedPages: number;
    };
    
    chunking: {
        totalChunks: number;
        averageChunksPerPage: number;
    };
    
    indexing: {
        documentsUploaded: number;
        documentsWithErrors: number;
    };
    
    errors: Array<{
        stage: 'extraction' | 'chunking' | 'indexing';
        message: string;
        details?: string;
    }>;
}

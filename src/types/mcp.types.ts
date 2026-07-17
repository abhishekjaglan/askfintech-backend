/**
 * MCP (Model Context Protocol) Types
 * Defines types for MCP client/server communication and chunk processing
 */

/**
 * MCP Request structure
 */
export interface MCPRequest {
    query: string;
    toolName?: string;
    parameters?: Record<string, any>;
    options?: MCPQueryOptions;
}

/**
 * MCP Query Options
 */
export interface MCPQueryOptions {
    temperature?: number;
    maxTokens?: number;
    maxTokensPerChunk?: number;
    excludePatterns?: string[];
    toolName?: string;
    parameters?: Record<string, any>;
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

/**
 * MCP Response structure
 */
export interface MCPResponse {
    answer: string;
    sources: MCPSourceReference[];
    processingTimeMs: number;
    chunksProcessed: number;
    metadata: MCPResponseMetadata;
}

/**
 * MCP Response Metadata
 */
export interface MCPResponseMetadata {
    toolName: string;
    repository?: string;
    branch?: string;
    totalChunks: number;
    successfulChunks: number;
    failedChunks: number;
    totalTokensProcessed: number;
    parallelProcessingTime: number;
    aggregationTime: number;
}

/**
 * MCP Source Reference
 * Generic source reference that can represent:
 * - Repository code chunks (files, chunkId)
 * - Confluence pages (title, url)
 * - Other external sources
 */
export interface MCPSourceReference {
    // Repository-specific fields (optional)
    chunkId?: string;
    files?: string[];
    
    // Generic source fields (optional)
    title?: string;
    url?: string;
    snippet?: string;
    score?: number;
    
    // Common fields
    summary?: string;
    tokenCount?: number;
    relevanceScore?: number;
}

/**
 * Chunk Processing Result
 */
export interface ChunkProcessingResult {
    chunkId: string;
    chunkIndex: number;
    summary: string;
    tokenCount: number;
    processingTimeMs: number;
    success: boolean;
    error?: string;
    filesAnalyzed: string[];
}

/**
 * MCP Tool Call structure
 */
export interface MCPToolCall {
    toolName: string;
    arguments: Record<string, any>;
}

/**
 * MCP Tool Definition
 */
export interface MCPToolDefinition {
    name: string;
    description?: string;
    inputSchema: any;
}

/**
 * Chunk from MCP Server
 */
export interface MCPChunk {
    chunkIndex: number;
    chunkId: string;
    fileCount: number;
    estimatedTokens: number;
    files: MCPChunkFile[];
}

/**
 * File within an MCP Chunk
 */
export interface MCPChunkFile {
    path: string;
    content: string;
    size: number;
    extension: string;
    priority: number;
    estimatedTokens: number;
}

/**
 * MCP Server Response Structure
 */
export interface MCPServerResponse {
    repository: string;
    branch: string;
    timestamp: string;
    summary: {
        totalFilesInRepo: number;
        relevantFiles: number;
        totalChunks: number;
        technologies: string[];
        basicStructure: any;
    };
    chunks: MCPChunk[];
}

/**
 * Chunk Analysis Prompt
 */
export interface ChunkAnalysisPrompt {
    userQuery: string;
    chunkContent: string;
    chunkMetadata: {
        chunkId: string;
        fileCount: number;
        files: string[];
    };
}

/**
 * Aggregated Summary
 */
export interface AggregatedSummary {
    summaries: ChunkProcessingResult[];
    totalTokens: number;
    synthesizedContext: string;
}

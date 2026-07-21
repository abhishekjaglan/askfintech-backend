/**
 * MCP (Model Context Protocol) Types
 * Defines types for MCP client/server communication and chunk processing
 */

import type { Client } from "@modelcontextprotocol/sdk/client";
import type { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

/**
 * MCP Request structure
 */
export interface MCPRequest {
    query: string;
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
    parameters?: Record<string, any>;
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
    conversationId?: string;
    sessionId?: string;
    maxIterations?: number;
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
    toolsUsed?: string[];
    memoryKeys?: string[];
    sessionId?: string;
    iterations?: number;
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

export type MCPServerId = "memory" | "text2sql" | "rag" | "confluence" | "github";

export interface MCPServerRuntime {
    serverId: MCPServerId;
    command: string;
    args: string[];
}

export interface MCPConnectedServer {
    serverId: MCPServerId;
    client: Client;
    transport: StdioClientTransport;
    tools: MCPToolDefinition[];
}

export interface MCPToolRegistration {
    serverId: MCPServerId;
    definition: MCPToolDefinition;
}

export interface MCPFunctionDefinition {
    type: "function";
    function: {
        name: string;
        description: string;
        parameters: Record<string, unknown>;
    };
}

export interface MCPToolCallResult {
    serverId: MCPServerId;
    toolName: string;
    parsed: unknown;
    content: string;
}

export interface ToolCallRecord {
    toolName: string;
    serverId: string;
    output: unknown;
}

export type ChatMessage =
    | { role: "system" | "user"; content: string }
    | {
          role: "assistant";
          content: string | null;
          tool_calls?: Array<{
              id: string;
              type: "function";
              function: { name: string; arguments: string };
          }>;
      }
    | { role: "tool"; tool_call_id: string; content: string };

/**
 * Options for single-step ReAct execution (used by PlannerExecutor)
 */
export interface StepExecutionOptions {
    sessionId: string;
    temperature?: number | undefined;
    maxTokens?: number | undefined;
    maxIterations?: number | undefined;
    allowedToolNames?: string[] | undefined;
    requiredToolNames?: string[] | undefined;
    requireToolCall?: boolean | undefined;
    failOnAnyToolError?: boolean | undefined;
    conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }> | undefined;
    onToolCall?: ((toolName: string, args: Record<string, unknown>) => void) | undefined;
    onToolResult?: ((toolName: string, result: unknown) => void) | undefined;
}

/**
 * Result from executing a single step via the ReAct loop
 */
export interface StepReActResult {
    answer: string;
    toolsUsed: string[];
    iterationsUsed: number;
    toolCallRecords: ToolCallRecord[];
    successfulToolCalls: number;
    failedToolCalls: number;
    toolErrors: string[];
    success: boolean;
    error?: string | undefined;
}

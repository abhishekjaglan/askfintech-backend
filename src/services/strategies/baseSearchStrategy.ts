/**
 * Base Search Strategy Interface
 * Defines the contract for all RAG search strategies
 */

import type { ChatResponse, SourceReference } from '../../types/rag.types.js';
import type { AgentType } from '../../types/agent.types.js';

/**
 * Options for processing a query
 */
export interface QueryOptions {
    temperature?: number;
    maxTokens?: number;
    filter?: string;
    top?: number;
}

/**
 * Result from a search operation before generating answer
 */
export interface SearchResult {
    documents: any[];
    totalCount?: number;
    processingTimeMs: number;
}

/**
 * Base interface for all search strategies
 * Each agent (VectorStore, AI Search, etc.) implements this interface
 */
export interface ISearchStrategy {
    /**
     * The agent type this strategy handles
     */
    readonly agentType: AgentType;
    
    /**
     * Process a user query and return a complete chat response
     * @param prompt - The user's question/prompt
     * @param options - Optional query parameters (temperature, max tokens, etc.)
     * @returns Complete chat response with answer, sources, and metadata
     */
    processQuery(
        prompt: string,
        options?: QueryOptions
    ): Promise<ChatResponse>;
    
    /**
     * Perform the search operation (without generating answer)
     * Useful for testing or when you only need search results
     * @param query - The search query
     * @param options - Optional search parameters
     * @returns Raw search results
     */
    search(
        query: string,
        options?: QueryOptions
    ): Promise<SearchResult>;
    
    /**
     * Validate that this strategy is properly configured
     * @throws Error if configuration is invalid or missing
     */
    validateConfiguration(): void;
    
    /**
     * Get human-readable name of this strategy
     */
    getName(): string;
}

/**
 * Abstract base class providing common functionality
 */
export abstract class BaseSearchStrategy implements ISearchStrategy {
    abstract readonly agentType: AgentType;
    
    abstract processQuery(prompt: string, options?: QueryOptions): Promise<ChatResponse>;
    abstract search(query: string, options?: QueryOptions): Promise<SearchResult>;
    abstract validateConfiguration(): void;
    
    getName(): string {
        return this.agentType;
    }
    
    /**
     * Helper to measure execution time
     */
    protected async measureTime<T>(
        operation: () => Promise<T>
    ): Promise<{ result: T; timeMs: number }> {
        const startTime = Date.now();
        const result = await operation();
        const timeMs = Date.now() - startTime;
        return { result, timeMs };
    }
    
    /**
     * Helper to format sources consistently
     */
    protected formatSources(
        sources: SourceReference[]
    ): SourceReference[] {
        // For now, just return as-is
        // Can be extended to normalize different source types
        return sources as SourceReference[];
    }
}

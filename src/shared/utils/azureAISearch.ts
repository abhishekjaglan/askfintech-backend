/**
 * Azure AI Search Client Utility
 * Provides search clients and helper functions for AI Search operations
 */

import { SearchClient, AzureKeyCredential } from "@azure/search-documents";
import { config } from "./config.js";
import { azureOpenAIService } from "./azureOpenAI.js";
import { logger } from "./logger.js";

/**
 * Build semantic hybrid search options
 */
export interface SemanticHybridSearchOptions {
    query: string;
    top?: number;
    filter?: string;
    vectorFieldName?: string;
    semanticConfigName?: string;
    select?: string[];
}

/**
 * AzureAISearchService - OOP wrapper for Azure AI Search operations.
 * Singleton exported as `azureAISearchService`.
 */
export class AzureAISearchService {
    private readonly config = config;
    private readonly logger = logger;
    private readonly openAI = azureOpenAIService;

    private validateAISearchConfig(): void {
        if (!this.config.azure_ai_search_fai_endpoint) {
            throw new Error('AZURE_AI_SEARCH_FAI_ENDPOINT is not configured');
        }
        if (!this.config.azure_ai_search_fai_api_key) {
            throw new Error('AZURE_AI_SEARCH_FAI_API_KEY is not configured');
        }
    }

    /**
     * Create a search client for a specific index
     */
    public createSearchClient<T extends object = any>(indexName: string): SearchClient<T> {
        this.validateAISearchConfig();
        
        const credential = new AzureKeyCredential(this.config.azure_ai_search_fai_api_key!);
        
        // Create client options with SSL handling for development
        const clientOptions: any = {};
        
        // If SSL verification is disabled (development), configure the client
        if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
            clientOptions.allowInsecureConnection = true;
        }
        
        const client = new SearchClient<T>(
            this.config.azure_ai_search_fai_endpoint!,
            indexName,
            credential,
            clientOptions
        );
        
        this.logger.info(`✅ Search client created for index: ${indexName}`);
        return client;
    }

    /**
     * Generate embeddings for a query using Azure OpenAI
     */
    public async generateQueryEmbedding(query: string): Promise<number[]> {
        try {
            this.logger.info('Generating query embedding...');
            const embeddings = await this.openAI.getEmbeddings(query);
            return embeddings;
        } catch (error: any) {
            this.logger.error('Error generating query embedding:', error);
            throw new Error(`Failed to generate embeddings: ${error.message}`);
        }
    }

    /**
     * Build semantic hybrid search options
     */
    public async buildSemanticHybridSearchOptions(options: SemanticHybridSearchOptions) {
        const {
            query,
            top = this.config.azure_search_top_k,
            filter,
            vectorFieldName = 'contentVector',
            semanticConfigName = this.config.azure_search_semantic_config_name,
            select
        } = options;
        
        // Generate query embedding for vector search
        const queryVector = await this.generateQueryEmbedding(query);
        
        // Build search options
        const searchOptions: any = {
            top,
            queryType: "semantic",
            semanticSearchOptions: {
                configurationName: semanticConfigName,
                captions: { captionType: "extractive" },
                answers: { answerType: "extractive" }
            },
            vectorSearchOptions: {
                queries: [{
                    kind: "vector",
                    vector: queryVector,
                    kNearestNeighborsCount: 50,
                    fields: [vectorFieldName]
                }]
            },
            includeTotalCount: true
        };
        
        if (filter) {
            searchOptions.filter = filter;
        }
        
        if (select && select.length > 0) {
            searchOptions.select = select;
        }
        
        return searchOptions;
    }

    /**
     * Format AI Search result for display
     */
    public formatSearchScore(score?: number, rerankerScore?: number): string {
        const parts: string[] = [];
        
        if (score !== undefined) {
            parts.push(`Hybrid: ${score.toFixed(4)}`);
        }
        
        if (rerankerScore !== undefined) {
            parts.push(`Semantic: ${rerankerScore.toFixed(4)}`);
        }
        
        return parts.join(', ') || 'N/A';
    }

    /**
     * Test AI Search connection
     */
    public async testAISearchConnection(indexName: string): Promise<boolean> {
        try {
            const client = this.createSearchClient(indexName);
            const result = await client.search('*', { top: 1 });
            
            // Try to get first result
            for await (const _ of result.results) {
                this.logger.info(`✅ AI Search connection test successful for index: ${indexName}`);
                return true;
            }
            
            this.logger.warn(`⚠️ AI Search index ${indexName} appears to be empty`);
            return true;
            
        } catch (error: any) {
            this.logger.error(`❌ AI Search connection test failed for index ${indexName}:`, error.message);
            return false;
        }
    }
}

// Singleton instance
export const azureAISearchService = new AzureAISearchService();

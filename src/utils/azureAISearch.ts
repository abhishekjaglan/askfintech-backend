/**
 * Azure AI Search Client Utility
 * Provides search clients and helper functions for AI Search operations
 */

import { SearchClient, AzureKeyCredential } from "@azure/search-documents";
import { config } from "./config.js";
import { getEmbeddings } from "./azureOpenAI.js";
import { logger } from "./logger.js";

function validateAISearchConfig(): void {
    if (!config.azure_search_endpoint) {
        throw new Error('AZURE_SEARCH_ENDPOINT is not configured');
    }
    if (!config.azure_search_api_key) {
        throw new Error('AZURE_SEARCH_API_KEY is not configured');
    }
}

/**
 * Create a search client for a specific index
 */
export function createSearchClient<T extends object = any>(indexName: string): SearchClient<T> {
    validateAISearchConfig();
    
    const credential = new AzureKeyCredential(config.azure_search_api_key!);
    
    // Create client options with SSL handling for development
    const clientOptions: any = {};
    
    // If SSL verification is disabled (development), configure the client
    if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
        clientOptions.allowInsecureConnection = true;
    }
    
    const client = new SearchClient<T>(
        config.azure_search_endpoint!,
        indexName,
        credential,
        clientOptions
    );
    
    logger.info(`✅ Search client created for index: ${indexName}`);
    return client;
}

/**
 * Generate embeddings for a query using Azure OpenAI
 */
export async function generateQueryEmbedding(query: string): Promise<number[]> {
    try {
        logger.info('Generating query embedding...');
        const embeddings = await getEmbeddings(query);
        return embeddings;
    } catch (error: any) {
        logger.error('Error generating query embedding:', error);
        throw new Error(`Failed to generate embeddings: ${error.message}`);
    }
}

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

export async function buildSemanticHybridSearchOptions(options: SemanticHybridSearchOptions) {
    const {
        query,
        top = config.azure_search_top_k,
        filter,
        vectorFieldName = 'contentVector',
        semanticConfigName = config.azure_search_semantic_config_name,
        select
    } = options;
    
    // Generate query embedding for vector search
    const queryVector = await generateQueryEmbedding(query);
    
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
export function formatSearchScore(score?: number, rerankerScore?: number): string {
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
export async function testAISearchConnection(indexName: string): Promise<boolean> {
    try {
        const client = createSearchClient(indexName);
        const result = await client.search('*', { top: 1 });
        
        // Try to get first result
        for await (const _ of result.results) {
            logger.info(`✅ AI Search connection test successful for index: ${indexName}`);
            return true;
        }
        
        logger.warn(`⚠️ AI Search index ${indexName} appears to be empty`);
        return true;
        
    } catch (error: any) {
        logger.error(`❌ AI Search connection test failed for index ${indexName}:`, error.message);
        return false;
    }
}

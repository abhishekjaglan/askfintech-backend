/**
 * Azure AI Search Client Utility - ais-fai-eus-dev
 * Same connection pattern as azureAISearch.ts, pointed at the ais-fai-eus-dev
 * search service (same subscription/RG as the Container Apps) instead of the
 * existing ais-fin-eus-dev instance used for Confluence.
 */

import { SearchClient, AzureKeyCredential } from "@azure/search-documents";
import { config } from "./config.js";
import { logger } from "./logger.js";

/**
 * AzureAISearchFaiService - OOP wrapper for Azure AI Search (ais-fai-eus-dev) operations.
 * Singleton exported as `azureAISearchFaiService`.
 */
export class AzureAISearchFaiService {
    private readonly config = config;
    private readonly logger = logger;

    private validateAISearchConfig(): void {
        if (!this.config.azure_ai_search_fai_endpoint) {
            throw new Error('AZURE_AI_SEARCH_FAI_ENDPOINT is not configured');
        }
        if (!this.config.azure_ai_search_fai_api_key) {
            throw new Error('AZURE_AI_SEARCH_FAI_API_KEY is not configured');
        }
    }

    /**
     * Create a search client for a specific index on ais-fai-eus-dev
     */
    public createSearchClient<T extends object = any>(indexName: string): SearchClient<T> {
        this.validateAISearchConfig();

        const credential = new AzureKeyCredential(this.config.azure_ai_search_fai_api_key!);

        const client = new SearchClient<T>(
            this.config.azure_ai_search_fai_endpoint!,
            indexName,
            credential
        );

        this.logger.info(`✅ [ais-fai-eus-dev] Search client created for index: ${indexName}`);
        return client;
    }
}

export const azureAISearchFaiService = new AzureAISearchFaiService();

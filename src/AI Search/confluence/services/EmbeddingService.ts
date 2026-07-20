/**
 * EmbeddingService
 * 
 * Centralized embedding generation with batch support and rate limiting.
 * Wraps Azure OpenAI embedding API with retry logic and progress tracking.
 */

import { AzureOpenAI } from 'openai';
import https from 'https';

export interface EmbeddingServiceConfig {
    endpoint: string;
    apiKey: string;
    model: string;
    apiVersion?: string;
    maxRetries?: number;
    retryDelay?: number;
    batchSize?: number;         // Max texts per batch
    requestsPerMinute?: number; // Rate limiting
}

export interface EmbeddingResult {
    text: string;
    embedding: number[];
    tokenCount?: number;
}

export interface BatchEmbeddingResult {
    results: EmbeddingResult[];
    failedTexts: Array<{ text: string; error: string }>;
    totalTokens: number;
    durationMs: number;
}

/**
 * EmbeddingService - Handles all embedding generation
 */
export class EmbeddingService {
    private client: AzureOpenAI;
    private model: string;
    private maxRetries: number;
    private retryDelay: number;
    private batchSize: number;
    private requestsPerMinute: number;
    private lastRequestTime: number = 0;
    private requestCount: number = 0;
    private minuteStartTime: number = Date.now();
    
    constructor(config: EmbeddingServiceConfig) {
        this.model = config.model;
        this.maxRetries = config.maxRetries || 3;
        this.retryDelay = config.retryDelay || 1000;
        this.batchSize = config.batchSize || 16;  // Azure OpenAI default limit
        this.requestsPerMinute = config.requestsPerMinute || 60;
        
        // HTTPS agent for corporate proxies
        const httpsAgent = process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
            ? new https.Agent({ rejectUnauthorized: false })
            : undefined;
        
        this.client = new AzureOpenAI({
            apiKey: config.apiKey,
            endpoint: config.endpoint,
            apiVersion: config.apiVersion || '2024-02-15-preview',
            ...(httpsAgent && { httpAgent: httpsAgent as any }),
        });
    }
    
    /**
     * Generate embedding for a single text
     */
    async getEmbedding(text: string): Promise<number[]> {
        if (!text || text.trim().length === 0) {
            throw new Error('Text cannot be empty for embedding generation');
        }
        
        await this.enforceRateLimit();
        
        return this.executeWithRetry(async () => {
            const response = await this.client.embeddings.create({
                model: this.model,
                input: text,
            });
            
            if (!response.data || response.data.length === 0 || !response.data[0]) {
                throw new Error('No embedding data returned from Azure OpenAI');
            }
            
            return response.data[0].embedding;
        });
    }
    
    /**
     * Generate embeddings for multiple texts in batch
     * Handles batching, rate limiting, and error recovery
     */
    async getBatchEmbeddings(
        texts: string[],
        onProgress?: (completed: number, total: number) => void
    ): Promise<BatchEmbeddingResult> {
        const startTime = Date.now();
        const results: EmbeddingResult[] = [];
        const failedTexts: Array<{ text: string; error: string }> = [];
        let totalTokens = 0;
        
        // Filter out empty texts and track indices
        const validTexts: Array<{ index: number; text: string }> = [];
        for (let i = 0; i < texts.length; i++) {
            const text = texts[i];
            if (text && text.trim().length > 0) {
                validTexts.push({ index: i, text: text.trim() });
            }
        }
        
        // Process in batches
        const batches = this.createBatches(validTexts, this.batchSize);
        let completedCount = 0;
        
        for (const batch of batches) {
            try {
                await this.enforceRateLimit();
                
                const batchTexts = batch.map(item => item.text);
                const batchResults = await this.executeWithRetry(async () => {
                    const response = await this.client.embeddings.create({
                        model: this.model,
                        input: batchTexts,
                    });
                    return response;
                });
                
                // Map results back to texts
                for (let i = 0; i < batch.length; i++) {
                    const item = batch[i];
                    const embeddingData = batchResults.data[i];
                    
                    if (item && embeddingData) {
                        results.push({
                            text: item.text,
                            embedding: embeddingData.embedding,
                        });
                        completedCount++;
                    }
                }
                
                // Track token usage
                if (batchResults.usage) {
                    totalTokens += batchResults.usage.total_tokens;
                }
                
            } catch (error: any) {
                // If batch fails, try individual texts
                console.warn(`⚠️ Batch embedding failed, trying individual texts: ${error.message}`);
                
                for (const item of batch) {
                    try {
                        await this.enforceRateLimit();
                        const embedding = await this.getEmbedding(item.text);
                        results.push({
                            text: item.text,
                            embedding,
                        });
                        completedCount++;
                    } catch (individualError: any) {
                        failedTexts.push({
                            text: item.text.substring(0, 100) + '...',
                            error: individualError.message
                        });
                    }
                }
            }
            
            // Report progress
            if (onProgress) {
                onProgress(completedCount, validTexts.length);
            }
        }
        
        return {
            results,
            failedTexts,
            totalTokens,
            durationMs: Date.now() - startTime
        };
    }
    
    /**
     * Generate embeddings for chunks with progress tracking
     */
    async generateChunkEmbeddings<T extends { id: string }>(
        items: T[],
        getTextFn: (item: T) => string,
        onProgress?: (completed: number, total: number, currentItem: string) => void
    ): Promise<Map<string, number[]>> {
        const embeddingsMap = new Map<string, number[]>();
        
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (!item) continue;
            
            try {
                const text = getTextFn(item);
                const embedding = await this.getEmbedding(text);
                embeddingsMap.set(item.id, embedding);
                
                if (onProgress) {
                    onProgress(i + 1, items.length, item.id);
                }
            } catch (error: any) {
                console.error(`❌ Failed to generate embedding for ${item.id}: ${error.message}`);
            }
        }
        
        return embeddingsMap;
    }
    
    /**
     * Create batches from an array
     */
    private createBatches<T>(items: T[], batchSize: number): T[][] {
        const batches: T[][] = [];
        
        for (let i = 0; i < items.length; i += batchSize) {
            batches.push(items.slice(i, i + batchSize));
        }
        
        return batches;
    }
    
    /**
     * Enforce rate limiting
     */
    private async enforceRateLimit(): Promise<void> {
        const now = Date.now();
        
        // Reset counter every minute
        if (now - this.minuteStartTime >= 60000) {
            this.requestCount = 0;
            this.minuteStartTime = now;
        }
        
        // If we've hit the limit, wait until the next minute
        if (this.requestCount >= this.requestsPerMinute) {
            const waitTime = 60000 - (now - this.minuteStartTime);
            console.log(`⏳ Rate limit reached, waiting ${Math.ceil(waitTime / 1000)}s...`);
            await this.sleep(waitTime);
            this.requestCount = 0;
            this.minuteStartTime = Date.now();
        }
        
        // Also ensure minimum delay between requests
        const minDelay = 100; // 100ms between requests
        const timeSinceLastRequest = now - this.lastRequestTime;
        if (timeSinceLastRequest < minDelay) {
            await this.sleep(minDelay - timeSinceLastRequest);
        }
        
        this.requestCount++;
        this.lastRequestTime = Date.now();
    }
    
    /**
     * Execute with retry logic
     */
    private async executeWithRetry<T>(fn: () => Promise<T>): Promise<T> {
        let lastError: any;
        
        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            try {
                return await fn();
            } catch (error: any) {
                lastError = error;
                
                // Check if error is retriable
                const isRetriable = this.isRetriableError(error);
                
                if (!isRetriable) {
                    throw error;
                }
                
                if (attempt < this.maxRetries) {
                    const delay = this.getRetryDelay(error, attempt);
                    console.log(`⚠️ Request failed, retrying in ${delay}ms... (attempt ${attempt}/${this.maxRetries})`);
                    await this.sleep(delay);
                }
            }
        }
        
        throw lastError;
    }
    
    /**
     * Check if error is retriable
     */
    private isRetriableError(error: any): boolean {
        // Rate limit errors
        if (error.status === 429) return true;
        
        // Server errors
        if (error.status >= 500) return true;
        
        // Network errors
        if (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT') return true;
        
        return false;
    }
    
    /**
     * Get retry delay based on error and attempt
     */
    private getRetryDelay(error: any, attempt: number): number {
        // If we have a Retry-After header, use it
        if (error.headers?.['retry-after']) {
            const retryAfter = parseInt(error.headers['retry-after']);
            return retryAfter * 1000;
        }
        
        // Exponential backoff
        return this.retryDelay * Math.pow(2, attempt - 1);
    }
    
    /**
     * Sleep utility
     */
    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
    
    /**
     * Get embedding model info
     */
    getModelInfo(): { model: string; dimensions: number } {
        // text-embedding-ada-002 returns 1536 dimensions
        // text-embedding-3-small returns 1536 dimensions
        // text-embedding-3-large returns 3072 dimensions
        return {
            model: this.model,
            dimensions: this.model.includes('large') ? 3072 : 1536
        };
    }
}

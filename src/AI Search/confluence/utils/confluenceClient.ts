/**
 * Confluence API Client
 * Wrapper around Confluence REST API v1 with rate limiting and retry logic
 */

import axios, { AxiosError } from 'axios';
import type { AxiosInstance } from 'axios';
import { RateLimiter } from './rateLimiter.js';
import type {
    ConfluenceSpace,
    ConfluencePage,
    ConfluencePageContent
} from '../types.js';

export interface ConfluenceClientConfig {
    baseUrl: string;
    email: string;
    apiToken: string;
    maxRetries?: number;
    retryDelay?: number;
}

export class ConfluenceClient {
    private axios: AxiosInstance;
    private rateLimiter: RateLimiter;
    private maxRetries: number;
    private retryDelay: number;

    constructor(config: ConfluenceClientConfig) {
        const auth = Buffer.from(`${config.email}:${config.apiToken}`).toString('base64');
        
        this.axios = axios.create({
            baseURL: config.baseUrl,
            headers: {
                'Authorization': `Basic ${auth}`,
                'Accept': 'application/json',
                'Content-Type': 'application/json'
            }
        });

        this.rateLimiter = new RateLimiter(10); // 10 requests per second
        this.maxRetries = config.maxRetries || 3;
        this.retryDelay = config.retryDelay || 1000;
    }

    /**
     * Get all spaces with pagination
     */
    async getAllSpaces(type?: 'global' | 'personal'): Promise<ConfluenceSpace[]> {
        const allSpaces: ConfluenceSpace[] = [];
        let start = 0;
        const limit = 100; // v1 API supports up to 100

        console.log(`📥 Fetching ${type || 'all'} spaces...`);

        while (true) {
            const params: any = { start, limit };
            if (type) {
                params.type = type;
            }

            const response = await this.executeWithRetry(() =>
                this.rateLimiter.execute(() =>
                    this.axios.get('/rest/api/space', { params })
                )
            );

            const spaces = response.data.results || [];
            
            // Break if no results returned
            if (spaces.length === 0) {
                break;
            }

            allSpaces.push(...spaces);
            console.log(`   Fetched ${allSpaces.length} spaces...`);

            // Break if we got fewer results than requested (last page)
            if (spaces.length < limit) {
                break;
            }

            start += limit;
        }

        console.log(`✅ Total ${type || 'all'} spaces: ${allSpaces.length}`);
        return allSpaces;
    }

    /**
     * Get page count for a space (lightweight - no content fetch)
     */
    async getSpacePageCount(spaceKey: string): Promise<number> {
        try {
            let totalPages = 0;
            let start = 0;
            const limit = 1000; // Maximum limit for content endpoints

            // Need to paginate to get accurate count since v1 API doesn't provide total count
            while (true) {
                const response = await this.executeWithRetry(() =>
                    this.rateLimiter.execute(() =>
                        this.axios.get(`/rest/api/space/${spaceKey}/content/page`, {
                            params: { limit, start }
                        })
                    )
                );

                const size = response.data.size || 0;
                totalPages += size;

                // If we got fewer results than the limit, we've reached the end
                if (size < limit) {
                    break;
                }

                start += limit;
            }

            return totalPages;
        } catch (error) {
            console.error(`❌ Failed to get page count for space ${spaceKey}:`, this.getErrorMessage(error));
            return 0;
        }
    }

    /**
     * Get all pages in a space with pagination
     */
    async getSpacePages(spaceKey: string): Promise<ConfluencePage[]> {
        const allPages: ConfluencePage[] = [];
        let start = 0;
        const limit = 25; // v1 API max for content endpoints

        console.log(`📄 Fetching pages from space: ${spaceKey}`);

        while (true) {
            try {
                const response = await this.executeWithRetry(() =>
                    this.rateLimiter.execute(() =>
                        this.axios.get(`/rest/api/space/${spaceKey}/content/page`, {
                            params: { 
                                start, 
                                limit,
                                expand: 'history.createdDate,version'
                            }
                        })
                    )
                );

                const pages = response.data.results || [];
                
                // Break if no results returned
                if (pages.length === 0) {
                    break;
                }

                allPages.push(...pages);

                // Break if we got fewer results than requested (last page)
                if (pages.length < limit) {
                    break;
                }

                start += limit;
            } catch (error) {
                console.error(`❌ Error fetching pages for space ${spaceKey}:`, this.getErrorMessage(error));
                break;
            }
        }

        console.log(`   ✅ Found ${allPages.length} pages`);
        return allPages;
    }

    /**
     * Get full page content with metadata
     */
    async getPageContent(pageId: string): Promise<ConfluencePageContent | null> {
        try {
            const response = await this.executeWithRetry(() =>
                this.rateLimiter.execute(() =>
                    this.axios.get(`/rest/api/content/${pageId}`, {
                        params: {
                            expand: 'body.storage,version,space,ancestors,children.page,metadata.labels,history.createdDate'
                        }
                    })
                )
            );

            return response.data;
        } catch (error) {
            console.error(`❌ Failed to get content for page ${pageId}:`, this.getErrorMessage(error));
            return null;
        }
    }

    /**
     * Execute with retry logic for transient errors
     */
    private async executeWithRetry<T>(fn: () => Promise<T>): Promise<T> {
        let lastError: any;

        for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
            try {
                return await fn();
            } catch (error) {
                lastError = error;
                
                if (!this.isRetriableError(error)) {
                    throw error;
                }

                if (attempt < this.maxRetries) {
                    const delay = this.getRetryDelay(error, attempt);
                    console.log(`⚠️  Request failed, retrying in ${delay}ms... (attempt ${attempt}/${this.maxRetries})`);
                    await this.sleep(delay);
                } else {
                    console.error(`❌ Max retries (${this.maxRetries}) exceeded`);
                }
            }
        }

        throw lastError;
    }

    /**
     * Check if error is retriable
     */
    private isRetriableError(error: any): boolean {
        if (axios.isAxiosError(error)) {
            const status = error.response?.status;
            // Retry on 429 (rate limit), 500s, and network errors
            return !status || status === 429 || status >= 500;
        }
        return false;
    }

    /**
     * Get retry delay based on error and attempt
     */
    private getRetryDelay(error: any, attempt: number): number {
        // If we have a Retry-After header, use it
        if (axios.isAxiosError(error) && error.response?.headers['retry-after']) {
            const retryAfter = parseInt(error.response.headers['retry-after']);
            return retryAfter * 1000;
        }

        // Exponential backoff: 1s, 2s, 4s
        return this.retryDelay * Math.pow(2, attempt - 1);
    }

    /**
     * Get error message from various error types
     */
    private getErrorMessage(error: any): string {
        if (axios.isAxiosError(error)) {
            return error.response?.data?.message || error.message;
        }
        return error?.message || String(error);
    }

    /**
     * Sleep utility
     */
    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Get rate limiter stats (for debugging)
     */
    getRateLimiterStats(): { queueSize: number; currentRate: number } {
        return {
            queueSize: this.rateLimiter.getQueueSize(),
            currentRate: this.rateLimiter.getCurrentRate()
        };
    }
}

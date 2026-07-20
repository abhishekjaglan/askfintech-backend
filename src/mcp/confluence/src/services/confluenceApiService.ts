/**
 * Confluence API Service
 *
 * 1. Initialize with auth credentials from config
 * 2. Provide methods for CRUD operations on pages
 * 3. Auto-resolve space keys to space IDs
 * 4. Handle pagination and error responses
 */

import axios from 'axios';
import type {
    ConfluenceSpace,
    ConfluencePage,
    ConfluencePageListResponse,
    ConfluenceSpaceListResponse,
    CreatePageRequest,
    UpdatePageRequest,
    TargetSpace
} from '../types/types.js';
import { config } from '../utils/config.js';

export class ConfluenceApiService {
    private axiosInstance: ReturnType<typeof axios.create>;
    private spaceKeyCache: Map<string, string> = new Map(); // key -> id cache

    /**
     * Predefined target spaces for easy reference
     * This helps LLM assist users in selecting the correct space
     */
    private readonly TARGET_SPACES: TargetSpace[] = [
        { key: '~712020058d27bbe809426096aa5af2d0deb47a', name: 'GL PFA Team' },
        { key: 'NCRSecureSDLC', name: 'NCR Secure SDLC' },
        { key: 'CLOUDPLATFORMSERVICES', name: 'Cloud Platform Services' },
        { key: 'GAssist', name: 'GAssist' },
        { key: 'EA', name: 'Enterprise Architecture' },
        { key: 'CTDEA', name: 'CTD Enterprise Architecture' }
    ];

    constructor() {
        // Create Base64 auth header
        const auth = Buffer.from(`${config.CONFLUENCE_EMAIL}:${config.CONFLUENCE_API_TOKEN}`).toString('base64');
        
        this.axiosInstance = axios.create({
            baseURL: config.CONFLUENCE_BASE_URL,
            headers: {
                'Authorization': `Basic ${auth}`,
                'Accept': 'application/json',
                'Content-Type': 'application/json'
            },
            timeout: 30000 // 30 seconds
        });

        console.log('[MCP][ConfluenceApiService] Initialized');
        console.log(`[MCP][ConfluenceApiService] Base URL: ${config.CONFLUENCE_BASE_URL}`);
    }

    // ========================================================================
    // Space Operations

    /**
     * Get list of predefined target spaces
     * Useful for LLM to help users select the correct space
     */
    getTargetSpaces(): TargetSpace[] {
        return [...this.TARGET_SPACES];
    }

    /**
     * Find space key by friendly name (case-insensitive partial match)
     * Helps users who remember the space name but not the key
     */
    findSpaceKeyByName(searchName: string): TargetSpace | undefined {
        const lowerSearch = searchName.toLowerCase();
        return this.TARGET_SPACES.find(space => 
            space.name.toLowerCase().includes(lowerSearch) ||
            space.key.toLowerCase().includes(lowerSearch)
        );
    }

    /**
     * Get friendly name for a space key
     */
    getSpaceFriendlyName(spaceKey: string): string {
        const targetSpace = this.TARGET_SPACES.find(s => s.key === spaceKey);
        return targetSpace ? targetSpace.name : spaceKey;
    }

    // Get space by key and resolve to space ID
    // Caches the result for subsequent calls
    async getSpaceByKey(spaceKey: string): Promise<ConfluenceSpace> {
        // Check cache first
        const cachedId = this.spaceKeyCache.get(spaceKey);
        if (cachedId) {
            console.log(`[MCP][ConfluenceApiService] Space key ${spaceKey} resolved from cache: ${cachedId}`);
            return { id: cachedId, key: spaceKey } as ConfluenceSpace;
        }

        try {
            console.log(`[MCP][ConfluenceApiService] Resolving space key: ${spaceKey}`);
            console.log(`[MCP][ConfluenceApiService] API Base URL: ${config.CONFLUENCE_BASE_URL}`);
            console.log(`[MCP][ConfluenceApiService] Full URL: ${config.CONFLUENCE_BASE_URL}/spaces?keys=${spaceKey}`);
            console.log(`[MCP][ConfluenceApiService] Auth email: ${config.CONFLUENCE_EMAIL}`);
            
            const response = await this.axiosInstance.get<ConfluenceSpaceListResponse>('/spaces', {
                params: { keys: spaceKey }
            });

            console.log(`[MCP][ConfluenceApiService] Response status: ${response.status}`);
            console.log(`[MCP][ConfluenceApiService] Response data:`, JSON.stringify(response.data, null, 2));

            if (!response.data.results || response.data.results.length === 0) {
                console.error(`[MCP][ConfluenceApiService] Empty results for space key: ${spaceKey}`);
                console.error(`[MCP][ConfluenceApiService] Response:`, response.data);
                throw new Error(`Space not found with key: ${spaceKey}. The API returned no results. This could be a permissions issue or the space key format.`);
            }

            const space = response.data.results[0];
            
            if (!space) {
                throw new Error(`Space not found with key: ${spaceKey}`);
            }
            
            // Cache the mapping
            this.spaceKeyCache.set(spaceKey, space.id);
            
            console.log(`[MCP][ConfluenceApiService] Space resolved: ${space.name} (ID: ${space.id})`);
            return space;
            
        } catch (error) {
            throw this.handleError(error, `Failed to get space by key: ${spaceKey}`);
        }
    }

    // Resolve space key to numeric ID
    // Convenience method that returns just the ID

    async resolveSpaceKeyToId(spaceKey: string): Promise<string> {
        const space = await this.getSpaceByKey(spaceKey);
        return space.id;
    }

    // ========================================================================
    // Page Read Operations

    async getPageById(
        pageId: string, 
        bodyFormat: 'storage' | 'view' = 'storage'
    ): Promise<ConfluencePage> {
        try {
            console.log(`[MCP][ConfluenceApiService] Fetching page: ${pageId}`);
            
            const response = await this.axiosInstance.get<ConfluencePage>(`/pages/${pageId}`, {
                params: {
                    'body-format': bodyFormat,
                    'include-labels': true,
                    'include-versions': false
                }
            });

            console.log(`[MCP][ConfluenceApiService] Page fetched: "${response.data.title}"`);
            return response.data;
            
        } catch (error) {
            throw this.handleError(error, `Failed to get page: ${pageId}`);
        }
    }

    // Get current version number of a page
    // Used before updating to get the correct version number
    async getCurrentPageVersion(pageId: string): Promise<number> {
        try {
            const response = await this.axiosInstance.get<ConfluencePage>(`/pages/${pageId}`, {
                params: { 'body-format': 'storage' }
            });
            return response.data.version.number;
        } catch (error) {
            throw this.handleError(error, `Failed to get page version: ${pageId}`);
        }
    }

    // List pages in a space by space ID
    async listPagesInSpace(
        spaceId: string,
        options: {
            limit?: number;
            depth?: 'root' | 'all';
            bodyFormat?: 'storage' | 'view';
            cursor?: string;
        } = {}
    ): Promise<ConfluencePageListResponse> {
        try {
            const { limit = 25, depth = 'all', bodyFormat, cursor } = options;
            
            console.log(`[MCP][ConfluenceApiService] Listing pages in space: ${spaceId} (limit: ${limit})`);
            
            const params: Record<string, any> = {
                limit: Math.min(limit, 250), // API max is 250
                depth
            };
            
            if (bodyFormat) {
                params['body-format'] = bodyFormat;
            }
            
            if (cursor) {
                params.cursor = cursor;
            }

            const response = await this.axiosInstance.get<ConfluencePageListResponse>(
                `/spaces/${spaceId}/pages`,
                { params }
            );

            console.log(`[MCP][ConfluenceApiService] Found ${response.data.results.length} pages`);
            return response.data;
            
        } catch (error) {
            throw this.handleError(error, `Failed to list pages in space: ${spaceId}`);
        }
    }

    // List pages by space key (convenience method)
    // Resolves space key to ID first
    async listPagesBySpaceKey(
        spaceKey: string,
        options: {
            limit?: number;
            depth?: 'root' | 'all';
            bodyFormat?: 'storage' | 'view';
        } = {}
    ): Promise<{ space: ConfluenceSpace; pages: ConfluencePageListResponse }> {
        const space = await this.getSpaceByKey(spaceKey);
        const pages = await this.listPagesInSpace(space.id, options);
        return { space, pages };
    }

    // ========================================================================
    // Page Write Operations

    /**
     * Find a page by title within a space
     * Uses Confluence v2 API title filter on the space's pages endpoint
     */
    async findPageByTitle(spaceId: string, title: string): Promise<ConfluencePage | null> {
        try {
            console.log(`[MCP][ConfluenceApiService] Searching for page "${title}" in space ${spaceId}`);
            const response = await this.axiosInstance.get<ConfluencePageListResponse>(
                `/spaces/${spaceId}/pages`,
                { params: { title, limit: 1 } }
            );
            if (response.data.results && response.data.results.length > 0) {
                const page = response.data.results[0] ?? null;
                if (!page) return null;
                console.log(`[MCP][ConfluenceApiService] Found existing page: ${page.id}`);
                return page;
            }
            return null;
        } catch (error) {
            console.warn(`[MCP][ConfluenceApiService] Could not search for page by title:`, (error as Error).message);
            return null;
        }
    }

    async createPage(
        spaceId: string,
        title: string,
        content: string,
        parentId?: string
    ): Promise<ConfluencePage> {
        try {
            console.log(`[MCP][ConfluenceApiService] Creating page: "${title}" in space: ${spaceId}`);
            
            const requestBody: CreatePageRequest = {
                spaceId,
                status: 'current',
                title,
                body: {
                    representation: 'storage',
                    value: content
                }
            };

            if (parentId) {
                requestBody.parentId = parentId;
            }

            const response = await this.axiosInstance.post<ConfluencePage>('/pages', requestBody);

            console.log(`[MCP][ConfluenceApiService] Page created: ${response.data.id}`);
            return response.data;
            
        } catch (error) {
            throw this.handleError(error, `Failed to create page: ${title}`);
        }
    }

    /**
     * Create a page, or update it if a page with the same title already exists.
     * Handles the Confluence 400 "duplicate title" error gracefully.
     */
    async createOrUpdatePage(
        spaceId: string,
        title: string,
        content: string,
        parentId?: string
    ): Promise<{ page: ConfluencePage; action: 'created' | 'updated' }> {
        try {
            const page = await this.createPage(spaceId, title, content, parentId);
            return { page, action: 'created' };
        } catch (createError: any) {
            // Check if the error is a duplicate-title 400
            const isDuplicate = createError.message?.includes('already exists') ||
                createError.message?.includes('same TITLE');

            if (!isDuplicate) {
                throw createError;
            }

            console.log(`[MCP][ConfluenceApiService] Page "${title}" already exists, falling back to update`);

            // Find the existing page by title
            const existingPage = await this.findPageByTitle(spaceId, title);
            if (!existingPage) {
                throw new Error(
                    `Page "${title}" already exists in space ${spaceId} but could not be found for update. ` +
                    `This may be a permissions issue.`
                );
            }

            // Update the existing page
            const updatedPage = await this.updatePage(
                existingPage.id,
                content,
                title,
                'Updated via automated publish (page already existed)'
            );
            return { page: updatedPage, action: 'updated' };
        }
    }

    /**
     * Create page by space key (convenience method)
     */
    async createPageBySpaceKey(
        spaceKey: string,
        title: string,
        content: string,
        parentId?: string
    ): Promise<ConfluencePage> {
        const spaceId = await this.resolveSpaceKeyToId(spaceKey);
        return this.createPage(spaceId, title, content, parentId);
    }

    /**
     * Create or update page by space key (convenience method)
     * If a page with the same title already exists, updates it instead.
     */
    async createOrUpdatePageBySpaceKey(
        spaceKey: string,
        title: string,
        content: string,
        parentId?: string
    ): Promise<{ page: ConfluencePage; action: 'created' | 'updated' }> {
        const spaceId = await this.resolveSpaceKeyToId(spaceKey);
        return this.createOrUpdatePage(spaceId, title, content, parentId);
    }


    // Update an existing page
    // Automatically fetches current version and increments
    async updatePage(
        pageId: string,
        content: string,
        title?: string,
        versionMessage?: string
    ): Promise<ConfluencePage> {
        try {
            // Get current page to obtain version number and title
            const currentPage = await this.getPageById(pageId);
            const newVersion = currentPage.version.number + 1;
            const pageTitle = title || currentPage.title;

            console.log(`[MCP][ConfluenceApiService] Updating page: "${pageTitle}" (${pageId}) to version ${newVersion}`);

            const requestBody: UpdatePageRequest = {
                id: pageId,
                status: 'current',
                title: pageTitle,
                body: {
                    representation: 'storage',
                    value: content
                },
                version: {
                    number: newVersion,
                    message: versionMessage || `Updated via MCP tool`
                }
            };

            const response = await this.axiosInstance.put<ConfluencePage>(`/pages/${pageId}`, requestBody);

            console.log(`[MCP][ConfluenceApiService] Page updated to version ${newVersion}`);
            return response.data;
            
        } catch (error) {
            throw this.handleError(error, `Failed to update page: ${pageId}`);
        }
    }

    /**
     * Append content to an existing page
     * Fetches current content and appends new content
     */
    async appendToPage(
        pageId: string,
        contentToAppend: string,
        versionMessage?: string
    ): Promise<ConfluencePage> {
        try {
            // Get current page with content
            const currentPage = await this.getPageById(pageId, 'storage');
            const currentContent = currentPage.body?.storage?.value || '';
            
            // Append new content with a separator
            const separator = '\n<hr/>\n';
            const newContent = currentContent + separator + contentToAppend;

            console.log(`[MCP][ConfluenceApiService] Appending to page: ${pageId}`);
            
            return this.updatePage(
                pageId, 
                newContent, 
                undefined, 
                versionMessage || 'Content appended via MCP tool'
            );
            
        } catch (error) {
            throw this.handleError(error, `Failed to append to page: ${pageId}`);
        }
    }

    // Utility Methods

    // Build full web URL for a page
    buildPageUrl(page: ConfluencePage): string {
        if (page._links?.webui) {
            // Remove /api/v2 from base URL and append webui path
            const baseUrl = config.CONFLUENCE_BASE_URL.replace('/api/v2', '');
            return `${baseUrl}${page._links.webui}`;
        }
        // Fallback URL construction
        const baseUrl = config.CONFLUENCE_BASE_URL.replace('/api/v2', '');
        return `${baseUrl}/pages/${page.id}`;
    }


    //  Check if Confluence credentials are configured

    isConfigured(): boolean {
        return !!(config.CONFLUENCE_EMAIL && config.CONFLUENCE_API_TOKEN);
    }

    // Handle API errors with helpful messages

    private handleError(error: unknown, context: string): Error {
        // Sanitize error before logging to avoid leaking credentials (Authorization headers)
        if (error && typeof error === 'object' && 'isAxiosError' in error && (error as any).isAxiosError) {
            const axiosError = error as any;
            const status = axiosError.response?.status;
            const message = axiosError.response?.data?.message || axiosError.message;
            const responseData = axiosError.response?.data;
            
            console.error(`[MCP][ConfluenceApiService] Error in ${context}`);
            console.error(`[MCP][ConfluenceApiService] HTTP Status: ${status}`);
            console.error(`[MCP][ConfluenceApiService] Response Data:`, JSON.stringify(responseData, null, 2));
            console.error(`[MCP][ConfluenceApiService] Request URL: ${axiosError.config?.url}`);
            console.error(`[MCP][ConfluenceApiService] Request Method: ${axiosError.config?.method}`);
            
            switch (status) {
                case 401:
                    return new Error(`${context}: Authentication failed. Check CONFLUENCE_EMAIL and CONFLUENCE_API_TOKEN.`);
                case 403:
                    return new Error(`${context}: Permission denied. Check your Confluence permissions.`);
                case 404:
                    return new Error(`${context}: Resource not found.`);
                case 409:
                    return new Error(`${context}: Version conflict. The page was modified by another user.`);
                case 429:
                    const retryAfter = axiosError.response?.headers['retry-after'];
                    return new Error(`${context}: Rate limited. Retry after ${retryAfter || 'a few'} seconds.`);
                default:
                    return new Error(`${context}: ${message} (status: ${status})`);
            }
        }
        
        if (error instanceof Error) {
            console.error(`[MCP][ConfluenceApiService] Error stack:`, error.stack);
            return new Error(`${context}: ${error.message}`);
        }
        
        console.error(`[MCP][ConfluenceApiService] Unknown error type:`, typeof error);
        return new Error(`${context}: Unknown error occurred`);
    }
}

// Orchestration service for all Confluence MCP tools.
// Handles the business logic for:
// - Reading pages
// - Listing pages in a space
// - Creating pages
// - Updating pages
// - Combined analyze & publish workflow


import { ConfluenceApiService } from './confluenceApiService.js';
import { ConfluenceFormatterService } from './confluenceFormatterService.js';
import { GithubAnalysisService } from '../github/githubAnalysisService.js';
import type {
    ReadPageInput,
    ListPagesInput,
    CreatePageInput,
    UpdatePageInput,
    AnalyzeAndPublishInput,
    ReadPageResponse,
    ListPagesResponse,
    CreatePageResponse,
    UpdatePageResponse,
    AnalyzeAndPublishResponse,
    GithubAnalysisForPublishing
} from './confluenceTypes.js';

export class ConfluenceAnalysisService {
    private confluenceApiService: ConfluenceApiService;
    private confluenceFormatterService: ConfluenceFormatterService;
    private githubAnalysisService: GithubAnalysisService;

    constructor(
        confluenceApiService: ConfluenceApiService,
        confluenceFormatterService: ConfluenceFormatterService,
        githubAnalysisService: GithubAnalysisService
    ) {
        this.confluenceApiService = confluenceApiService;
        this.confluenceFormatterService = confluenceFormatterService;
        this.githubAnalysisService = githubAnalysisService;
        console.log('[MCP][ConfluenceAnalysisService] Initialized');
    }

    // Tool Orchestration Methods

    // Read a Confluence page by ID
    // Orchestrates: API call to fetch page + format content for display
    async readPage(input: ReadPageInput): Promise<ReadPageResponse> {
        try {
            console.log(`[MCP][ConfluenceAnalysisService] Reading page: ${input.pageId}`);

            const page = await this.confluenceApiService.getPageById(
                input.pageId,
                input.bodyFormat || 'storage'
            );

            const webUrl = this.confluenceApiService.buildPageUrl(page);

            // Format the storage content to readable markdown using LLM
            let formattedContent = '';
            if (page.body?.storage?.value) {
                console.log(`[MCP][ConfluenceAnalysisService] Formatting page content for display...`);
                formattedContent = await this.confluenceFormatterService.formatStorageToReadable(
                    page.body.storage.value
                );
            } else if (page.body?.view?.value) {
                formattedContent = await this.confluenceFormatterService.formatStorageToReadable(
                    page.body.view.value
                );
            }

            const response: ReadPageResponse = {
                success: true,
                page: {
                    id: page.id,
                    title: page.title,
                    spaceId: page.spaceId,
                    status: page.status,
                    version: {
                        number: page.version.number,
                        ...(page.version.message && { message: page.version.message })
                    },
                    ...(page.body && { 
                        body: {
                            ...(page.body.storage && { storage: { value: page.body.storage.value } }),
                            ...(page.body.view && { view: { value: page.body.view.value } })
                        }
                    }),
                    ...(page._links && { _links: page._links })
                },
                webUrl,
                formattedContent
            };

            console.log(`[MCP][ConfluenceAnalysisService] Page read successfully: "${page.title}"`);
            return response;

        } catch (error: any) {
            console.error('[MCP][ConfluenceAnalysisService] Error reading page:', error);
            return {
                success: false,
                page: {} as any,
                webUrl: '',
                error: error.message
            };
        }
    }

    // List pages in a Confluence space
    // Orchestrates: Space key resolution + page listing
    async listPages(input: ListPagesInput): Promise<ListPagesResponse> {
        try {
            console.log(`[MCP][ConfluenceAnalysisService] Listing pages in space: ${input.spaceKey}`);
            console.log(`[MCP][ConfluenceAnalysisService] Input parameters:`, JSON.stringify(input, null, 2));

            const { space, pages } = await this.confluenceApiService.listPagesBySpaceKey(
                input.spaceKey,
                {
                    ...(input.limit !== undefined && { limit: input.limit }),
                    ...(input.depth !== undefined && { depth: input.depth }),
                    ...(input.includeContent && { bodyFormat: 'storage' as const })
                }
            );

            console.log(`[MCP][ConfluenceAnalysisService] Space resolved:`, JSON.stringify(space, null, 2));
            console.log(`[MCP][ConfluenceAnalysisService] Pages received:`, pages.results.length);

            const response: ListPagesResponse = {
                success: true,
                space: {
                    id: space.id,
                    key: space.key,
                    name: space.name
                },
                pages: pages.results.map(p => ({
                    id: p.id,
                    title: p.title,
                    status: p.status,
                    ...(input.includeContent && p.body && { body: p.body })
                })),
                totalPages: pages.results.length,
                hasMore: !!pages._links?.next
            };

            console.log(`[MCP][ConfluenceAnalysisService] Response being returned:`, JSON.stringify(response, null, 2));
            console.log(`[MCP][ConfluenceAnalysisService] Found ${response.totalPages} pages in space "${space.name}"`);
            return response;

        } catch (error: any) {
            console.error('[MCP][ConfluenceAnalysisService] Error listing pages:', error);
            console.error('[MCP][ConfluenceAnalysisService] Error stack:', error.stack);
            return {
                success: false,
                space: {} as any,
                pages: [],
                totalPages: 0,
                hasMore: false,
                error: error.message
            };
        }
    }

    // Create a new Confluence page
    // Orchestrates: Optional AI formatting + space key resolution + page creation
    async createPage(input: CreatePageInput): Promise<CreatePageResponse> {
        try {
            console.log(`[MCP][ConfluenceAnalysisService] Creating page: "${input.title}" in space: ${input.spaceKey}`);

            // Step 1: Format content with AI if requested (default: true)
            let formattedContent = input.content;
            if (input.formatWithAI !== false) {
                console.log('[MCP][ConfluenceAnalysisService] Formatting content with AI...');
                formattedContent = await this.confluenceFormatterService.formatContentForConfluence(
                    input.content,
                    input.title
                );
            }

            // Step 2: Create the page (API service handles space key resolution)
            const page = await this.confluenceApiService.createPageBySpaceKey(
                input.spaceKey,
                input.title,
                formattedContent,
                input.parentPageId
            );

            const webUrl = this.confluenceApiService.buildPageUrl(page);

            const response: CreatePageResponse = {
                success: true,
                page: {
                    id: page.id,
                    title: page.title,
                    spaceId: page.spaceId,
                    status: page.status,
                    version: {
                        number: page.version.number
                    }
                },
                webUrl,
                message: `Page "${page.title}" created successfully`
            };

            console.log(`[MCP][ConfluenceAnalysisService] Page created: ${page.id}`);
            return response;

        } catch (error: any) {
            console.error('[MCP][ConfluenceAnalysisService] Error creating page:', error);
            return {
                success: false,
                page: {} as any,
                webUrl: '',
                message: '',
                error: error.message
            };
        }
    }

    // Update an existing Confluence page
    // Orchestrates: Optional AI formatting + page update (replace or append)
    async updatePage(input: UpdatePageInput): Promise<UpdatePageResponse> {
        try {
            console.log(`[MCP][ConfluenceAnalysisService] Updating page: ${input.pageId}`);

            // Step 1: Format content with AI if requested (default: true)
            let formattedContent = input.content;
            if (input.formatWithAI !== false) {
                console.log('[MCP][ConfluenceAnalysisService] Formatting content with AI...');
                // Get current page title if not provided
                const currentPage = await this.confluenceApiService.getPageById(input.pageId);
                formattedContent = await this.confluenceFormatterService.formatContentForConfluence(
                    input.content,
                    input.title || currentPage.title
                );
            }

            // Step 2: Update or append to page
            let page;
            if (input.appendMode) {
                page = await this.confluenceApiService.appendToPage(
                    input.pageId,
                    formattedContent,
                    input.versionMessage
                );
            } else {
                page = await this.confluenceApiService.updatePage(
                    input.pageId,
                    formattedContent,
                    input.title,
                    input.versionMessage
                );
            }

            const webUrl = this.confluenceApiService.buildPageUrl(page);

            const response: UpdatePageResponse = {
                success: true,
                page: {
                    id: page.id,
                    title: page.title,
                    version: {
                        number: page.version.number
                    }
                },
                webUrl,
                message: `Page updated to version ${page.version.number}`
            };

            console.log(`[MCP][ConfluenceAnalysisService] Page updated: ${page.id} (v${page.version.number})`);
            return response;

        } catch (error: any) {
            console.error('[MCP][ConfluenceAnalysisService] Error updating page:', error);
            return {
                success: false,
                page: {} as any,
                webUrl: '',
                message: '',
                error: error.message
            };
        }
    }

    // Analyze GitHub repository and publish to Confluence
    // Orchestrates: GitHub analysis + AI formatting + page creation/update
    // 
    // FLOW:
    // 1. Analyze GitHub repository using GithubAnalysisService
    // 2. Format analysis results for Confluence using ConfluenceFormatterService
    // 3. Create new page or update existing page
    async analyzeAndPublish(input: AnalyzeAndPublishInput): Promise<AnalyzeAndPublishResponse> {
        const startTime = Date.now();

        try {
            console.log('[MCP][ConfluenceAnalysisService] Analyze & Publish workflow started');
            console.log(`[MCP][ConfluenceAnalysisService] Repository: ${input.repositoryName}`);
            console.log(`[MCP][ConfluenceAnalysisService] Query: ${input.analysisQuery}`);
            console.log(`[MCP][ConfluenceAnalysisService] Target space: ${input.spaceKey}`);

            // Step 1: Analyze the GitHub repository
            console.log('[MCP][ConfluenceAnalysisService] Step 1: Analyzing repository...');
            const analysisResult = await this.githubAnalysisService.analyzeRepository(
                input.repositoryName,
                input.analysisQuery,
                input.branch ? { branch: input.branch } : {}
            );

            // Step 2: Prepare data for Confluence formatting
            const publishData: GithubAnalysisForPublishing = {
                repository: {
                    owner: this.extractOwnerFromRepoName(input.repositoryName),
                    name: this.extractRepoNameFromFullName(input.repositoryName),
                    branch: input.branch || 'main'
                },
                analysisQuery: input.analysisQuery,
                analysisResult: analysisResult.answer || JSON.stringify(analysisResult, null, 2),
                filesAnalyzed: this.extractFilesFromSources(analysisResult.sources),
                processingTimeMs: analysisResult.metadata?.processingTimeMs || (Date.now() - startTime),
                timestamp: new Date().toISOString()
            };

            // Step 3: Format for Confluence using AI
            console.log('[MCP][ConfluenceAnalysisService] Step 2: Formatting for Confluence...');
            const formattedContent = await this.confluenceFormatterService.formatGithubAnalysisForConfluence(
                publishData,
                {
                    includeTableOfContents: input.includeTableOfContents !== false,
                    includeMetadataPanel: input.includeMetadataPanel !== false
                }
            );

            // Step 4: Create or update Confluence page
            console.log('[MCP][ConfluenceAnalysisService] Step 3: Publishing to Confluence...');
            let page;
            let action: 'created' | 'updated';

            if (input.existingPageId) {
                // Update existing page
                page = await this.confluenceApiService.updatePage(
                    input.existingPageId,
                    formattedContent,
                    input.pageTitle,
                    `Updated with GitHub analysis: ${input.analysisQuery}`
                );
                action = 'updated';
            } else {
                // Create new page
                page = await this.confluenceApiService.createPageBySpaceKey(
                    input.spaceKey,
                    input.pageTitle,
                    formattedContent,
                    input.parentPageId
                );
                action = 'created';
            }

            const totalTime = Date.now() - startTime;
            const webUrl = this.confluenceApiService.buildPageUrl(page);

            const response: AnalyzeAndPublishResponse = {
                success: true,
                analysis: {
                    repository: publishData.repository,
                    query: input.analysisQuery,
                    filesAnalyzed: publishData.filesAnalyzed.length,
                    processingTimeMs: publishData.processingTimeMs
                },
                confluence: {
                    pageId: page.id,
                    title: page.title,
                    spaceKey: input.spaceKey,
                    version: page.version.number,
                    action
                },
                webUrl,
                totalProcessingTimeMs: totalTime,
                message: `Repository analysis ${action === 'created' ? 'published to new page' : 'updated on existing page'}: ${page.title}`
            };

            console.log(`[MCP][ConfluenceAnalysisService] ✅ Workflow complete in ${totalTime}ms`);
            console.log(`[MCP][ConfluenceAnalysisService] Page ${action}: ${page.id}`);

            return response;

        } catch (error: any) {
            console.error('[MCP][ConfluenceAnalysisService] Error in analyze & publish:', error);
            return {
                success: false,
                analysis: {
                    repository: { owner: '', name: '', branch: '' },
                    query: input.analysisQuery,
                    filesAnalyzed: 0,
                    processingTimeMs: Date.now() - startTime
                },
                confluence: {
                    pageId: '',
                    title: '',
                    spaceKey: input.spaceKey,
                    version: 0,
                    action: 'created'
                },
                webUrl: '',
                totalProcessingTimeMs: Date.now() - startTime,
                message: '',
                error: error.message
            };
        }
    }

    // Private Helper Methods

    // Extract owner from repository name (format: owner/repo)
    private extractOwnerFromRepoName(repoName: string): string {
        const parts = repoName.split('/');
        return parts.length > 1 && parts[0] ? parts[0] : 'unknown';
    }

    // Extract repo name from full name (format: owner/repo)
    private extractRepoNameFromFullName(repoName: string): string {
        const parts = repoName.split('/');
        return parts.length > 1 && parts[1] ? parts[1] : repoName;
    }

    // Extract file list from source references
    private extractFilesFromSources(sources: any[]): string[] {
        if (!sources || !Array.isArray(sources)) {
            return [];
        }
        return sources.flatMap((ref: any) => ref.files || []);
    }
}

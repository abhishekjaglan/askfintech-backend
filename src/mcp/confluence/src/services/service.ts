import { ConfluenceApiService } from './confluenceApiService.js';
import type {
    ReadPageInput,
    ListPagesInput,
    CreatePageInput,
    UpdatePageInput,
    ReadPageResponse,
    ListPagesResponse,
    CreatePageResponse,
    UpdatePageResponse
} from '../types/types.js';

export class ConfluenceService {
    private confluenceApiService: ConfluenceApiService;

    constructor(confluenceApiService: ConfluenceApiService) {
        this.confluenceApiService = confluenceApiService;
        console.log('[Confluence MCP][Service] Initialized');
    }

    async readPage(input: ReadPageInput): Promise<ReadPageResponse> {
        try {
            console.log(`[Confluence MCP][Service] Reading page: ${input.pageId}`);

            const page = await this.confluenceApiService.getPageById(
                input.pageId,
                input.bodyFormat || 'storage'
            );

            const webUrl = this.confluenceApiService.buildPageUrl(page);

            return {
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
                webUrl
            };
        } catch (error: any) {
            console.error('[Confluence MCP][Service] Error reading page:', error.message);
            return {
                success: false,
                page: {} as any,
                webUrl: '',
                error: error.message
            };
        }
    }

    async listPages(input: ListPagesInput): Promise<ListPagesResponse> {
        try {
            console.log(`[Confluence MCP][Service] Listing pages in space: ${input.spaceKey}`);

            const { space, pages } = await this.confluenceApiService.listPagesBySpaceKey(
                input.spaceKey,
                {
                    ...(input.limit !== undefined && { limit: input.limit }),
                    ...(input.depth !== undefined && { depth: input.depth }),
                    ...(input.includeContent && { bodyFormat: 'storage' as const })
                }
            );

            return {
                success: true,
                space: { id: space.id, key: space.key, name: space.name },
                pages: pages.results.map(p => ({
                    id: p.id,
                    title: p.title,
                    status: p.status,
                    ...(input.includeContent && p.body && { body: p.body })
                })),
                totalPages: pages.results.length,
                hasMore: !!pages._links?.next
            };
        } catch (error: any) {
            console.error('[Confluence MCP][Service] Error listing pages:', error.message);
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

    async createPage(input: CreatePageInput): Promise<CreatePageResponse> {
        try {
            console.log(`[Confluence MCP][Service] Creating page: "${input.title}" in space: ${input.spaceKey}`);

            const result = await this.confluenceApiService.createOrUpdatePageBySpaceKey(
                input.spaceKey,
                input.title,
                input.content,
                input.parentPageId
            );

            const webUrl = this.confluenceApiService.buildPageUrl(result.page);

            return {
                success: true,
                page: {
                    id: result.page.id,
                    title: result.page.title,
                    spaceId: result.page.spaceId,
                    status: result.page.status,
                    version: { number: result.page.version.number }
                },
                webUrl,
                message: `Page "${result.page.title}" ${result.action} successfully`
            };
        } catch (error: any) {
            console.error('[Confluence MCP][Service] Error creating page:', error.message);
            return {
                success: false,
                page: {} as any,
                webUrl: '',
                message: '',
                error: error.message
            };
        }
    }

    async updatePage(input: UpdatePageInput): Promise<UpdatePageResponse> {
        try {
            console.log(`[Confluence MCP][Service] Updating page: ${input.pageId}`);

            let page;
            if (input.appendMode) {
                page = await this.confluenceApiService.appendToPage(
                    input.pageId,
                    input.content,
                    input.versionMessage
                );
            } else {
                page = await this.confluenceApiService.updatePage(
                    input.pageId,
                    input.content,
                    input.title,
                    input.versionMessage
                );
            }

            const webUrl = this.confluenceApiService.buildPageUrl(page);

            return {
                success: true,
                page: {
                    id: page.id,
                    title: page.title,
                    version: { number: page.version.number }
                },
                webUrl,
                message: `Page updated to version ${page.version.number}`
            };
        } catch (error: any) {
            console.error('[Confluence MCP][Service] Error updating page:', error.message);
            return {
                success: false,
                page: {} as any,
                webUrl: '',
                message: '',
                error: error.message
            };
        }
    }
}
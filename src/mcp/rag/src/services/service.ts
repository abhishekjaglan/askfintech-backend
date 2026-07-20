import { SearchClient, AzureKeyCredential } from "@azure/search-documents";
import type { SearchOptions } from "@azure/search-documents";
import { config } from "../utils/config.js";
import { azureOpenAIService } from "../utils/azureOpenAi.js";
import type {
    SearchConfluenceInput,
    SearchConfluenceResponse,
    ConfluenceSource,
    ConfluenceDocument
} from "../types/types.js";

export class ConfluenceSearchService {
    private searchClient: SearchClient<ConfluenceDocument>;
    private readonly credential : AzureKeyCredential;

    constructor() {
        this.credential = new AzureKeyCredential(config.AZURE_SEARCH_API_KEY);
        this.searchClient = new SearchClient<ConfluenceDocument>(
            config.AZURE_SEARCH_ENDPOINT,
            config.AZURE_SEARCH_INDEX,
            this.credential
        );
        console.log(`[RAG MCP][ConfluenceSearch] Initialized for index: ${config.AZURE_SEARCH_INDEX}`);
    }

    async search(input: SearchConfluenceInput): Promise<SearchConfluenceResponse> {
        const startTime = Date.now();
        const { query, top = 15, filter, temperature = 0.7, maxTokens } = input;

        try {
            // Step 1: Generate query embedding
            const queryVector = await azureOpenAIService.getEmbeddings(query);

            // Step 2: Hybrid search (full-text + semantic + vector)
            const searchOptions: SearchOptions<ConfluenceDocument> = {
                top,
                select: [
                    'id', 'pageId', 'title', 'content', 'contentPreview',
                    'spaceKey', 'spaceName', 'url', 'author', 'labels',
                    'createdDate', 'lastModified', 'chunkIndex', 'totalChunks', 'chunkContent'
                ],
                queryType: 'semantic',
                semanticSearchOptions: {
                    configurationName: 'confluence-semantic-config'
                },
                vectorSearchOptions: {
                    queries: [{
                        kind: 'vector',
                        vector: queryVector,
                        kNearestNeighborsCount: 75,
                        fields: ['contentVector']
                    }]
                },
                includeTotalCount: true
            };

            if (filter) {
                searchOptions.filter = filter;
            }

            const searchResults = await this.searchClient.search(query, searchOptions);

            // Collect results
            const rawDocuments: Array<{ document: ConfluenceDocument; score?: number; rerankerScore?: number; captions?: any[] }> = [];
            for await (const result of searchResults.results) {
                rawDocuments.push({
                    document: result.document,
                    ...(result.score !== undefined ? { score: result.score } : {}),
                    ...(result.rerankerScore !== undefined ? { rerankerScore: result.rerankerScore } : {}),
                    ...(result.captions !== undefined ? { captions: result.captions } : {})
                });
            }

            // Step 3: Deduplicate/aggregate chunks from same page
            const aggregatedDocs = this.aggregateChunks(rawDocuments.map(d => d.document));

            // Step 4: Build context for LLM
            const context = this.buildContext(aggregatedDocs);

            // Step 5: Generate answer
            const answer = await this.generateAnswer(query, context, temperature, maxTokens);

            // Step 6: Extract sources
            const sources = this.extractSources(rawDocuments);

            return {
                success: true,
                answer,
                sources,
                processingTimeMs: Date.now() - startTime
            };

        } catch (error: any) {
            console.error('[RAG MCP][ConfluenceSearch] Error:', error.message);
            return {
                success: false,
                answer: '',
                sources: [],
                processingTimeMs: Date.now() - startTime,
                error: error.message
            };
        }
    }

    private aggregateChunks(documents: ConfluenceDocument[]): ConfluenceDocument[] {
        const pageMap = new Map<string, { doc: ConfluenceDocument; chunks: string[] }>();

        for (const doc of documents) {
            const pageId = doc.pageId;
            const existing = pageMap.get(pageId);
            const chunkText = doc.chunkContent || doc.content || '';

            if (existing) {
                if (chunkText && !existing.chunks.includes(chunkText)) {
                    existing.chunks.push(chunkText);
                }
            } else {
                pageMap.set(pageId, {
                    doc: { ...doc },
                    chunks: chunkText ? [chunkText] : []
                });
            }
        }

        return Array.from(pageMap.values()).map(({ doc, chunks }) => {
            const { chunkContent, ...restDoc } = doc;
            return {
                ...restDoc,
                content: chunks.join('\n\n---\n\n')
            };
        });
    }

    private buildContext(documents: ConfluenceDocument[]): string {
        if (documents.length === 0) {
            return 'No relevant Confluence documentation found.';
        }

        const maxContentLength = 4000;

        const contextParts = documents.map((doc, index) => {
            let docInfo = `[${index + 1}] ${doc.title}`;
            if (doc.spaceName) docInfo += `\n    Space: ${doc.spaceName}`;
            if (doc.author) docInfo += `\n    Author: ${doc.author}`;
            if (doc.url) docInfo += `\n    URL: ${doc.url}`;

            const content = doc.content || doc.contentPreview || '';
            if (content) {
                const truncated = content.length > maxContentLength
                    ? content.substring(0, maxContentLength) + '... [truncated]'
                    : content;
                docInfo += `\n    Content:\n${truncated}`;
            }

            return docInfo;
        });

        return `Found ${documents.length} relevant Confluence pages:\n\n` + contextParts.join('\n\n---\n\n');
    }

    private async generateAnswer(
        userPrompt: string,
        context: string,
        temperature: number,
        maxTokens?: number
    ): Promise<string> {
        const systemPrompt = `You are a helpful AI assistant with access to Confluence documentation.
Your role is to answer questions based on the provided Confluence pages.

INSTRUCTIONS:
- Answer the user's question using ONLY the information from the provided Confluence pages
- If the information is not in the provided pages, clearly state that
- Include relevant page titles and URLs when referencing information
- Be concise but comprehensive
- If multiple pages are relevant, synthesize information from all of them

FORMATTING RULES:
- Numbers (1. 2. 3.) = ONLY for main/top-level items or independent steps
- Bullets (- or *) = ALWAYS for sub-items, descriptions, details, properties
- If an item is describing/explaining the previous item, it's a sub-item and MUST be a bullet

CONFLUENCE PAGES:
${context}`;

        const userMessage = `Based on the Confluence documentation above, please answer this question:\n\n${userPrompt}`;

        const answer = await azureOpenAIService.getChatCompletion(
            [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userMessage }
            ],
            {
                temperature,
                ...(maxTokens !== undefined ? { maxTokens } : {})
            }
        );

        return answer;
    }

    private extractSources(documents: Array<{ document: ConfluenceDocument; score?: number; rerankerScore?: number; captions?: any[] }>): ConfluenceSource[] {
        const seenPageIds = new Set<string>();
        const sources: ConfluenceSource[] = [];

        for (const doc of documents) {
            const confluenceDoc = doc.document;

            if (seenPageIds.has(confluenceDoc.pageId)) continue;
            seenPageIds.add(confluenceDoc.pageId);

            let excerpt = '';
            if (doc.captions && doc.captions.length > 0 && doc.captions[0]?.text) {
                excerpt = doc.captions[0].text;
            } else if (confluenceDoc.chunkContent) {
                excerpt = confluenceDoc.chunkContent.substring(0, 200);
            } else if (confluenceDoc.contentPreview) {
                excerpt = confluenceDoc.contentPreview.substring(0, 200);
            }

            sources.push({
                pageId: confluenceDoc.pageId,
                title: confluenceDoc.title,
                url: confluenceDoc.url,
                spaceName: confluenceDoc.spaceName,
                spaceKey: confluenceDoc.spaceKey,
                author: confluenceDoc.author,
                excerpt,
                ...(doc.score !== undefined ? { score: doc.score } : {}),
                ...(doc.rerankerScore !== undefined ? { rerankerScore: doc.rerankerScore } : {})
            });
        }

        return sources;
    }
}
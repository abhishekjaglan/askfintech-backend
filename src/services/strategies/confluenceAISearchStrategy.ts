/**
 * Confluence AI Search Strategy
 * Uses Azure AI Search with hybrid search (full-text + semantic + vector) for Confluence documentation
 */

import { SearchClient, AzureKeyCredential } from "@azure/search-documents";
import type { SearchOptions } from '@azure/search-documents';
import { logger } from '../../utils/logger.js';
import { config } from '../../utils/config.js';
import { AgentType } from '../../types/agent.types.js';
import { getEmbeddings, getChatCompletion } from '../../utils/azureOpenAI.js';
import type { 
    ChatResponse, 
    ConfluenceDocument,
    ConfluenceSourceReference 
} from '../../types/rag.types.js';
import type { ISearchStrategy, QueryOptions, SearchResult } from './baseSearchStrategy.js';
import { BaseSearchStrategy } from './baseSearchStrategy.js';

export class ConfluenceAISearchStrategy extends BaseSearchStrategy implements ISearchStrategy {
    readonly agentType = AgentType.CONFLUENCE;
    private searchClient: SearchClient<ConfluenceDocument>;
    private indexName: string = 'confluence-rag-index';
    
    constructor() {
        super();
        this.validateConfiguration();
        
        const credential = new AzureKeyCredential(config.azure_search_api_key!);
        this.searchClient = new SearchClient<ConfluenceDocument>(
            config.azure_search_endpoint!,
            this.indexName,
            credential
        );
        
        logger.info(`✅ ConfluenceAISearchStrategy initialized for ${this.indexName}`);
    }
    
    validateConfiguration(): void {
        if (!config.azure_search_endpoint) {
            throw new Error('AZURE_SEARCH_ENDPOINT is not configured for AI Search strategy');
        }
        if (!config.azure_search_api_key) {
            throw new Error('AZURE_SEARCH_API_KEY is not configured for AI Search strategy');
        }
    }
    
    async processQuery(
        userPrompt: string,
        options?: QueryOptions
    ): Promise<ChatResponse> {
        // Increased default top to 15 for better coverage with chunked documents
        const { temperature = 0.7, maxTokens, filter, top = 15 } = options || {};
        const startTime = Date.now();
        
        try {
            logger.info('🔍 Executing Confluence hybrid search...');
            
            // ===== STEP 1: PERFORM HYBRID SEARCH =====
            const searchOptions: QueryOptions = { top };
            if (filter) searchOptions.filter = filter;
            
            const searchResult = await this.search(userPrompt, searchOptions);
            const documents = searchResult.documents.map(d => d.document);
            
            logger.info(`✅ Search completed: ${documents.length} relevant documents found`);
            
            // ===== STEP 2: DEDUPLICATE AND AGGREGATE CHUNKS =====
            const aggregatedDocs = this.aggregateChunks(documents);
            logger.info(`✅ Aggregated to ${aggregatedDocs.length} unique pages`);
            
            // ===== STEP 3: BUILD CONTEXT FROM SEARCH RESULTS =====
            const context = this.buildContext(aggregatedDocs, searchResult.totalCount);
            
            // ===== STEP 4: GENERATE ANSWER USING LLM =====
            logger.info('🤖 Generating answer with Azure OpenAI...');
            const answer = await this.generateAnswer(userPrompt, context, temperature, maxTokens);
            
            // ===== STEP 5: EXTRACT SOURCES =====
            const sources = this.extractSourcesFromDocuments(searchResult.documents);
            
            const processingTimeMs = Date.now() - startTime;
            logger.info(`✅ Query processed in ${processingTimeMs}ms with ${sources.length} sources`);
            
            return {
                answer,
                sources,
                threadId: `confluence-${Date.now()}`,
                processingTimeMs,
                agentType: this.agentType
            };
            
        } catch (error: any) {
            logger.error('❌ Error in ConfluenceAISearchStrategy.processQuery:', error);
            throw new Error(`Confluence search query failed: ${error.message}`);
        }
    }
    
    /**
     * Aggregate chunks from the same page into unified documents
     * Combines chunkContent from multiple chunks while preserving relevance ordering
     */
    private aggregateChunks(documents: ConfluenceDocument[]): ConfluenceDocument[] {
        const pageMap = new Map<string, { doc: ConfluenceDocument; chunks: string[]; bestScore: number }>();
        
        for (const doc of documents) {
            const pageId = doc.pageId;
            const existing = pageMap.get(pageId);
            
            if (existing) {
                // Add chunk content if available and not duplicate
                const chunkText = doc.chunkContent || doc.content || '';
                if (chunkText && !existing.chunks.includes(chunkText)) {
                    existing.chunks.push(chunkText);
                }
            } else {
                // First occurrence of this page
                const chunkText = doc.chunkContent || doc.content || '';
                pageMap.set(pageId, {
                    doc: { ...doc },
                    chunks: chunkText ? [chunkText] : [],
                    bestScore: 1 // Preserve first occurrence ordering
                });
            }
        }
        
        // Return aggregated documents with combined content
        return Array.from(pageMap.values()).map(({ doc, chunks }) => {
            const aggregatedDoc: ConfluenceDocument = {
                ...doc,
                content: chunks.join('\n\n---\n\n') // Combine chunks with separator
            };
            delete aggregatedDoc.chunkContent; // Clear individual chunk content
            return aggregatedDoc;
        });
    }
    
    async search(
        query: string,
        options?: QueryOptions
    ): Promise<SearchResult> {
        // Increased default top to 15 for better chunk coverage
        const { filter, top = 15 } = options || {};
        const startTime = Date.now();
        
        try {
            // Generate embedding for vector search
            logger.info('🔢 Generating query embedding...');
            const queryVector = await getEmbeddings(query);
            
            // Build hybrid search options (full-text + semantic + vector)
            // Now includes chunkContent and full content for better LLM context
            const searchOptions: SearchOptions<ConfluenceDocument> = {
                top,
                select: [
                    'id',
                    'pageId', 
                    'title', 
                    'content',           // Full content for LLM context
                    'contentPreview', 
                    'spaceKey', 
                    'spaceName', 
                    'url', 
                    'author',
                    'labels',
                    'createdDate',
                    'lastModified',
                    'chunkIndex',        // Chunk metadata
                    'totalChunks',       // Chunk metadata
                    'chunkContent'       // Actual chunk content for focused retrieval
                ],
                queryType: 'semantic',
                semanticSearchOptions: {
                    configurationName: 'confluence-semantic-config'
                },
                vectorSearchOptions: {
                    queries: [
                        {
                            kind: 'vector',
                            vector: queryVector,
                            kNearestNeighborsCount: 75, // Increased for better chunk retrieval
                            fields: ['contentVector']
                        }
                    ]
                },
                includeTotalCount: true
            };
            
            if (filter) {
                searchOptions.filter = filter;
            }
            
            // Perform search
            logger.info(`🔎 Searching index: ${this.indexName}`);
            const searchResults = await this.searchClient.search(query, searchOptions);
            
            // Collect results
            const documents = [];
            for await (const result of searchResults.results) {
                documents.push({
                    document: result.document,
                    score: result.score,
                    rerankerScore: result.rerankerScore,
                    captions: result.captions
                });
            }
            
            const processingTimeMs = Date.now() - startTime;
            logger.info(`Search completed in ${processingTimeMs}ms, found ${documents.length} results`);
            
            return {
                documents,
                totalCount: documents.length,
                processingTimeMs
            };
            
        } catch (error: any) {
            logger.error('Error in ConfluenceAISearchStrategy.search:', error);
            throw new Error(`Search failed: ${error.message}`);
        }
    }
    
    /**
     * Build context string from Confluence documents for LLM
     * Enhanced to use full content from aggregated chunks
     */
    private buildContext(documents: ConfluenceDocument[], totalCount?: number): string {
        if (documents.length === 0) {
            return 'No relevant Confluence documentation found.';
        }
        
        const header = `Found ${documents.length}${totalCount && totalCount > documents.length ? ` of ${totalCount}` : ''} relevant Confluence pages:\n\n`;
        
        // Maximum content length per document (to stay within token limits)
        const maxContentLength = 4000;
        
        const contextParts = documents.map((doc, index) => {
            let docInfo = `[${index + 1}] ${doc.title}`;
            if (doc.spaceName) docInfo += `\n    Space: ${doc.spaceName}`;
            if (doc.author) docInfo += `\n    Author: ${doc.author}`;
            if (doc.url) docInfo += `\n    URL: ${doc.url}`;
            
            // Use full content (aggregated from chunks) instead of just preview
            const content = doc.content || doc.chunkContent || doc.contentPreview || '';
            if (content) {
                const truncatedContent = content.length > maxContentLength 
                    ? content.substring(0, maxContentLength) + '... [content truncated]'
                    : content;
                docInfo += `\n    Content:\n${truncatedContent}`;
            }
            
            return docInfo;
        });
        
        return header + contextParts.join('\n\n---\n\n');
    }
    
    /**
     * Generate answer using Azure OpenAI with retrieved context
     */
    private async generateAnswer(
        userPrompt: string,
        context: string,
        temperature: number = 0.7,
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

MANDATORY LIST FORMATTING - YOU MUST REFORMAT ALL LISTS:
The source documents may have incorrectly formatted lists. You MUST reformat them correctly:

✅ CORRECT FORMAT (always use this):
1. **First Main Item:**
   - Detail or description here
   - Another detail

2. **Second Main Item:**
   - Its details here

✅ CORRECT FORMAT FOR SECTIONS:
**Section Title**
- Point one
- Point two
- Point three

❌ WRONG - NEVER OUTPUT THIS:
1. First Main Item:
2. Detail or description
3. Another detail
4. Second Main Item:
5. Its details

❌ ALSO WRONG:
1. First Main Item:
   2. Detail
   3. Another detail

RULES:
- Numbers (1. 2. 3.) = ONLY for main/top-level items or independent steps
- Bullets (- or *) = ALWAYS for sub-items, descriptions, details, properties
- If an item is describing/explaining the previous item, it's a sub-item and MUST be a bullet
- Reformat the source content if needed to follow these rules

CONFLUENCE PAGES:
${context}`;

        const userMessage = `Based on the Confluence documentation above, please answer this question:\n\n${userPrompt}`;
        
        try {
            const options: any = { temperature };
            if (maxTokens && maxTokens > 0) {
                options.maxTokens = maxTokens;
            }
            
            const answer = await getChatCompletion(
                [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userMessage }
                ],
                options
            );
            
            // Post-process to fix nested numbered lists
            return this.fixNestedListFormatting(answer);
            
        } catch (error: any) {
            logger.error('Error generating answer:', error);
            throw new Error(`Failed to generate answer: ${error.message}`);
        }
    }

    /**
     * Fix incorrectly formatted nested numbered lists
     * Converts patterns like "1. Item\n   2. Sub-item" to "1. Item\n   - Sub-item"
     */
    private fixNestedListFormatting(text: string): string {
        const lines = text.split('\n');
        const result: string[] = [];
        
        let lastMainItemIndent = -1;
        let inNestedContext = false;
        
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (line === undefined) continue;
            
            // Match numbered list items: captures indent, number, and content
            const numberedMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
            
            if (numberedMatch) {
                const indent = numberedMatch[1] ?? '';
                const content = numberedMatch[3] ?? '';
                const indentLength = indent.length;
                
                // Check if this looks like a main item (bold text, ends with colon, or starts a new section)
                const isMainItem = /^\*\*[^*]+\*\*:?$/.test(content) || // **Bold:** or **Bold**
                                   /^[A-Z][a-zA-Z]+:$/.test(content) ||  // CapitalWord:
                                   /^[A-Z][a-zA-Z]+Service:?$/.test(content) || // ServiceName:
                                   indentLength === 0; // No indent = top level
                
                if (isMainItem && indentLength === 0) {
                    // This is a main item, keep the number
                    lastMainItemIndent = indentLength;
                    inNestedContext = true;
                    result.push(line);
                } else if (inNestedContext && indentLength > lastMainItemIndent) {
                    // This is indented under a main item - convert to bullet
                    result.push(`${indent}- ${content}`);
                } else if (indentLength === 0 && !isMainItem) {
                    // Top level but doesn't look like a main item
                    // Check if previous non-empty line was a main item
                    const prevMainItem = this.findPreviousMainItem(result);
                    if (prevMainItem) {
                        // Convert to bullet with indent
                        result.push(`   - ${content}`);
                    } else {
                        result.push(line);
                    }
                } else {
                    // Reset context for new section
                    lastMainItemIndent = indentLength;
                    inNestedContext = indentLength === 0;
                    result.push(line);
                }
            } else {
                // Non-numbered line
                if (line.trim() === '') {
                    inNestedContext = false;
                }
                result.push(line);
            }
        }
        
        return result.join('\n');
    }

    /**
     * Check if the previous meaningful line was a main list item
     */
    private findPreviousMainItem(lines: string[]): boolean {
        for (let i = lines.length - 1; i >= 0; i--) {
            const lineItem = lines[i];
            if (lineItem === undefined) continue;
            const line = lineItem.trim();
            if (line === '') continue;
            
            // Check if it's a main item pattern
            const match = line.match(/^\d+\.\s+\*\*[^*]+\*\*:?$/);
            if (match) return true;
            
            // If we hit another numbered item that's not a main item, stop
            if (/^\d+\./.test(line)) return false;
            
            // Stop at section headers
            if (/^#+\s/.test(line) || /^\*\*[^*]+\*\*$/.test(line)) return false;
        }
        return false;
    }
    
    /**
     * Extract sources from search results
     * Deduplicates sources from multiple chunks of the same page
     */
    private extractSourcesFromDocuments(documents: any[]): ConfluenceSourceReference[] {
        const seenPageIds = new Set<string>();
        const sources: ConfluenceSourceReference[] = [];
        
        for (const doc of documents) {
            const confluenceDoc = doc.document as ConfluenceDocument;
            
            // Skip duplicate pages (from multiple chunks)
            if (seenPageIds.has(confluenceDoc.pageId)) {
                continue;
            }
            seenPageIds.add(confluenceDoc.pageId);
            
            // Extract caption/excerpt if available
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
                score: doc.score,
                rerankerScore: doc.rerankerScore
            });
        }
        
        return sources;
    }
}

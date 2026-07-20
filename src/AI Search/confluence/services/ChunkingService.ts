/**
 * ChunkingService
 * 
 * Intelligent document chunking with overlap for optimal RAG retrieval.
 * Uses semantic-aware splitting that respects paragraph and sentence boundaries.
 */

import type { 
    PageDocument, 
    DocumentChunk, 
    ChunkingConfig 
} from '../types.js';

/**
 * Default chunking configuration optimized for cost and retrieval quality
 */
export const DEFAULT_CHUNKING_CONFIG: ChunkingConfig = {
    chunkSize: 500,           // ~500 tokens per chunk (cost-effective)
    chunkOverlap: 100,        // 100 token overlap for context continuity
    minChunkSize: 50,         // Don't create tiny chunks
    includeMetadataInEmbedding: true
};

/**
 * ChunkingService - Handles intelligent document splitting
 */
export class ChunkingService {
    private config: ChunkingConfig;
    
    constructor(config: Partial<ChunkingConfig> = {}) {
        this.config = { ...DEFAULT_CHUNKING_CONFIG, ...config };
    }
    
    /**
     * Get current configuration
     */
    getConfig(): ChunkingConfig {
        return { ...this.config };
    }
    
    /**
     * Update configuration
     */
    updateConfig(config: Partial<ChunkingConfig>): void {
        this.config = { ...this.config, ...config };
    }
    
    /**
     * Approximate token count (rough estimation: 1 token ≈ 4 characters for English)
     */
    estimateTokenCount(text: string): number {
        if (!text) return 0;
        return Math.ceil(text.length / 4);
    }
    
    /**
     * Convert token count to approximate character count
     */
    private tokensToChars(tokens: number): number {
        return tokens * 4;
    }
    
    /**
     * Chunk a single page document into multiple chunks with overlap
     */
    chunkDocument(page: PageDocument): DocumentChunk[] {
        const content = page.content;
        
        // If content is small enough, return as single chunk
        const tokenCount = this.estimateTokenCount(content);
        if (tokenCount <= this.config.chunkSize) {
            return [this.createChunk(page, content, 0, 1, '', '')];
        }
        
        // Split into semantic chunks
        const chunks: DocumentChunk[] = [];
        const textChunks = this.splitTextIntoChunks(content);
        const totalChunks = textChunks.length;
        
        for (let i = 0; i < textChunks.length; i++) {
            const chunkText = textChunks[i];
            if (!chunkText) continue;
            
            // Get context from adjacent chunks
            const contextBefore = i > 0 ? this.getContextSnippet(textChunks[i - 1] || '', 'end') : '';
            const contextAfter = i < textChunks.length - 1 ? this.getContextSnippet(textChunks[i + 1] || '', 'start') : '';
            
            const chunk = this.createChunk(
                page, 
                chunkText, 
                i, 
                totalChunks,
                contextBefore,
                contextAfter
            );
            chunks.push(chunk);
        }
        
        return chunks;
    }
    
    /**
     * Chunk multiple documents
     */
    chunkDocuments(pages: PageDocument[]): DocumentChunk[] {
        const allChunks: DocumentChunk[] = [];
        
        for (const page of pages) {
            const chunks = this.chunkDocument(page);
            allChunks.push(...chunks);
        }
        
        return allChunks;
    }
    
    /**
     * Split text into chunks with overlap, respecting semantic boundaries
     * Preserves tables and code blocks as atomic units when possible
     */
    private splitTextIntoChunks(text: string): string[] {
        const chunks: string[] = [];
        const chunkSizeChars = this.tokensToChars(this.config.chunkSize);
        const overlapChars = this.tokensToChars(this.config.chunkOverlap);
        const minChunkChars = this.tokensToChars(this.config.minChunkSize);
        
        // Pre-process: Extract and preserve tables and code blocks
        const { segments, preservedBlocks } = this.extractPreservedBlocks(text);
        
        let currentChunk = '';
        let currentSize = 0;
        
        for (const segment of segments) {
            // Check if this is a placeholder for a preserved block
            if (segment.startsWith('__PRESERVED_BLOCK_')) {
                const blockIndex = parseInt(segment.replace('__PRESERVED_BLOCK_', '').replace('__', ''));
                const block = preservedBlocks[blockIndex];
                
                if (block) {
                    // If block is small enough and fits, add to current chunk
                    if (block.length <= chunkSizeChars) {
                        if (currentSize + block.length > chunkSizeChars && currentChunk.trim().length >= minChunkChars) {
                            chunks.push(currentChunk.trim());
                            currentChunk = block;
                            currentSize = block.length;
                        } else {
                            currentChunk += '\n\n' + block;
                            currentSize = currentChunk.length;
                        }
                    } else {
                        // Large preserved block - save current chunk and add block as its own chunk
                        if (currentChunk.trim().length >= minChunkChars) {
                            chunks.push(currentChunk.trim());
                        }
                        chunks.push(block.trim());
                        currentChunk = '';
                        currentSize = 0;
                    }
                }
                continue;
            }
            
            // Regular text segment - process paragraphs
            const paragraphs = segment.split(/\n\n+/);
            
            for (const paragraph of paragraphs) {
                const paragraphSize = paragraph.length;
                
                // Skip empty paragraphs
                if (!paragraph.trim()) continue;
                
                // If single paragraph is larger than chunk size, split it further
                if (paragraphSize > chunkSizeChars) {
                    // Save current chunk if it exists
                    if (currentChunk.trim().length >= minChunkChars) {
                        chunks.push(currentChunk.trim());
                    }
                    
                    // Split large paragraph by sentences
                    const sentenceChunks = this.splitLargeParagraph(paragraph, chunkSizeChars, overlapChars);
                    chunks.push(...sentenceChunks);
                    
                    currentChunk = '';
                    currentSize = 0;
                    continue;
                }
                
                // Check if adding this paragraph would exceed chunk size
                if (currentSize + paragraphSize > chunkSizeChars && currentChunk.trim().length >= minChunkChars) {
                    // Save current chunk
                    chunks.push(currentChunk.trim());
                    
                    // Start new chunk with overlap from end of previous
                    const overlap = this.getOverlapText(currentChunk, overlapChars);
                    currentChunk = overlap + '\n\n' + paragraph;
                    currentSize = currentChunk.length;
                } else {
                    // Add paragraph to current chunk
                    if (currentChunk) {
                        currentChunk += '\n\n' + paragraph;
                    } else {
                        currentChunk = paragraph;
                    }
                    currentSize = currentChunk.length;
                }
            }
        }
        
        // Don't forget the last chunk
        if (currentChunk.trim().length >= minChunkChars) {
            chunks.push(currentChunk.trim());
        }
        
        return chunks;
    }
    
    /**
     * Extract tables and code blocks as preserved blocks that shouldn't be split
     */
    private extractPreservedBlocks(text: string): { segments: string[]; preservedBlocks: string[] } {
        const preservedBlocks: string[] = [];
        const segments: string[] = [];
        
        // Pattern to match markdown tables (lines starting with |)
        // and table content summaries
        const tablePattern = /(\|[^\n]+\|\n(?:\|[-:| ]+\|\n)?(?:\|[^\n]+\|\n)*(?:\[Table Content Summary\][\s\S]*?\[End Table\])?)/g;
        
        // Pattern to match code blocks
        const codeBlockPattern = /(```[\s\S]*?```)/g;
        
        // Combined pattern
        const combinedPattern = /(\|[^\n]+\|\n(?:\|[-:| ]+\|\n)?(?:\|[^\n]+\|\n)*(?:\[Table Content Summary\][\s\S]*?\[End Table\])?|```[\s\S]*?```)/g;
        
        let lastIndex = 0;
        let match;
        
        while ((match = combinedPattern.exec(text)) !== null) {
            // Add text before this match
            if (match.index > lastIndex) {
                const textBefore = text.slice(lastIndex, match.index);
                if (textBefore.trim()) {
                    segments.push(textBefore);
                }
            }
            
            // Add placeholder for preserved block
            const blockIndex = preservedBlocks.length;
            const matchedBlock = match[1] ?? match[0];
            preservedBlocks.push(matchedBlock);
            segments.push(`__PRESERVED_BLOCK_${blockIndex}__`);
            
            lastIndex = match.index + match[0].length;
        }
        
        // Add remaining text
        if (lastIndex < text.length) {
            const remaining = text.slice(lastIndex);
            if (remaining.trim()) {
                segments.push(remaining);
            }
        }
        
        // If no preserved blocks found, return original text as single segment
        if (segments.length === 0) {
            segments.push(text);
        }
        
        return { segments, preservedBlocks };
    }
    
    /**
     * Split a large paragraph by sentences
     */
    private splitLargeParagraph(paragraph: string, chunkSize: number, overlap: number): string[] {
        const chunks: string[] = [];
        
        // Split by sentences (rough approximation)
        const sentences = paragraph.split(/(?<=[.!?])\s+/);
        
        let currentChunk = '';
        let currentSize = 0;
        
        for (const sentence of sentences) {
            const sentenceSize = sentence.length;
            
            if (currentSize + sentenceSize > chunkSize && currentChunk.length > 0) {
                chunks.push(currentChunk.trim());
                
                // Start new chunk with overlap
                const overlapText = this.getOverlapText(currentChunk, overlap);
                currentChunk = overlapText + ' ' + sentence;
                currentSize = currentChunk.length;
            } else {
                if (currentChunk) {
                    currentChunk += ' ' + sentence;
                } else {
                    currentChunk = sentence;
                }
                currentSize = currentChunk.length;
            }
        }
        
        if (currentChunk.trim()) {
            chunks.push(currentChunk.trim());
        }
        
        return chunks;
    }
    
    /**
     * Get overlap text from end of a chunk
     */
    private getOverlapText(text: string, overlapChars: number): string {
        if (text.length <= overlapChars) {
            return text;
        }
        
        // Try to break at a sentence boundary within the overlap region
        const overlapRegion = text.slice(-overlapChars);
        const sentenceBreak = overlapRegion.search(/(?<=[.!?])\s/);
        
        if (sentenceBreak > overlapChars / 2) {
            return overlapRegion.slice(sentenceBreak + 1).trim();
        }
        
        // Try to break at a word boundary
        const wordBreak = overlapRegion.search(/\s/);
        if (wordBreak > 0) {
            return overlapRegion.slice(wordBreak + 1).trim();
        }
        
        return overlapRegion.trim();
    }
    
    /**
     * Get a short context snippet from text
     */
    private getContextSnippet(text: string, position: 'start' | 'end'): string {
        const snippetLength = 50; // Characters
        
        if (!text) return '';
        
        if (text.length <= snippetLength) {
            return text;
        }
        
        if (position === 'start') {
            return text.substring(0, snippetLength) + '...';
        } else {
            return '...' + text.substring(text.length - snippetLength);
        }
    }
    
    /**
     * Create a DocumentChunk from page and chunk text
     */
    private createChunk(
        page: PageDocument,
        chunkText: string,
        chunkIndex: number,
        totalChunks: number,
        contextBefore: string,
        contextAfter: string
    ): DocumentChunk {
        // Extract section header if present in chunk
        const sectionHeader = this.extractSectionHeader(chunkText);
        
        // Sanitize ID for Azure Search (only alphanumeric, underscore, dash, equals)
        const sanitizedId = `confluence_${page.spaceKey}_${page.pageId}_chunk_${chunkIndex}`
            .replace(/[^a-zA-Z0-9_\-=]/g, '_');
        
        // Build base chunk object
        const chunk: DocumentChunk = {
            id: sanitizedId,
            pageId: page.pageId,
            chunkIndex,
            totalChunks,
            
            title: page.title,
            chunkContent: chunkText,
            chunkPreview: chunkText.substring(0, 200),
            fullContent: page.content,
            
            contextBefore,
            contextAfter,
            
            spaceKey: page.spaceKey,
            spaceName: page.spaceName,
            spaceId: page.spaceId,
            spaceType: page.spaceType,
            
            url: page.url,
            webUrl: page.webUrl,
            createdDate: page.createdDate,
            lastModified: page.lastModified,
            author: page.author,
            authorEmail: page.authorEmail,
            
            ancestorTitles: page.ancestorTitles,
            depth: page.depth,
            
            labels: page.labels,
            
            tokenCount: this.estimateTokenCount(chunkText),
            extractedAt: new Date().toISOString()
        };
        
        // Only set sectionHeader if it has a value (exactOptionalPropertyTypes compatibility)
        if (sectionHeader) {
            chunk.sectionHeader = sectionHeader;
        }
        
        return chunk;
    }
    
    /**
     * Extract section header from chunk text
     */
    private extractSectionHeader(text: string): string | undefined {
        // Look for markdown-style headers
        const headerMatch = text.match(/^(#{1,6})\s+(.+)$/m);
        if (headerMatch) {
            return headerMatch[2];
        }
        
        // Look for bold text at start of line (common in Confluence)
        const boldMatch = text.match(/^\*\*(.+?)\*\*/m);
        if (boldMatch) {
            return boldMatch[1];
        }
        
        return undefined;
    }
    
    /**
     * Get text for embedding (includes metadata for better retrieval)
     */
    getTextForEmbedding(chunk: DocumentChunk): string {
        if (!this.config.includeMetadataInEmbedding) {
            return chunk.chunkContent;
        }
        
        // Include title and space context for better retrieval
        const parts: string[] = [];
        
        parts.push(`Title: ${chunk.title}`);
        
        if (chunk.sectionHeader) {
            parts.push(`Section: ${chunk.sectionHeader}`);
        }
        
        if (chunk.spaceName) {
            parts.push(`Space: ${chunk.spaceName}`);
        }
        
        if (chunk.ancestorTitles) {
            parts.push(`Path: ${chunk.ancestorTitles}`);
        }
        
        parts.push('');  // Empty line before content
        parts.push(chunk.chunkContent);
        
        return parts.join('\n');
    }
    
    /**
     * Get statistics for a set of chunks
     */
    getChunkingStats(chunks: DocumentChunk[]): {
        totalChunks: number;
        totalTokens: number;
        averageTokensPerChunk: number;
        uniquePages: number;
        averageChunksPerPage: number;
    } {
        const totalChunks = chunks.length;
        const totalTokens = chunks.reduce((sum, c) => sum + c.tokenCount, 0);
        const uniquePages = new Set(chunks.map(c => c.pageId)).size;
        
        return {
            totalChunks,
            totalTokens,
            averageTokensPerChunk: totalChunks > 0 ? Math.round(totalTokens / totalChunks) : 0,
            uniquePages,
            averageChunksPerPage: uniquePages > 0 ? Math.round(totalChunks / uniquePages * 10) / 10 : 0
        };
    }
}

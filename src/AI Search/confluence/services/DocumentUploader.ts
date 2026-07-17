/**
 * DocumentUploader
 * 
 * Uploads chunked documents with embeddings to Azure AI Search.
 * Handles batch processing, embedding generation, and error recovery.
 */

import { SearchClient, AzureKeyCredential } from '@azure/search-documents';
import { ChunkingService } from './ChunkingService.js';
import { EmbeddingService } from './EmbeddingService.js';
import type { 
    PageDocument, 
    DocumentChunk, 
    SearchDocument,
    ChunkingConfig 
} from '../types.js';

export interface DocumentUploaderConfig {
    // Azure Search settings
    searchEndpoint: string;
    searchApiKey: string;
    indexName: string;
    
    // Azure OpenAI settings
    openaiEndpoint: string;
    openaiKey: string;
    embeddingModel: string;
    
    // Processing settings
    batchSize?: number;
    chunkingConfig?: Partial<ChunkingConfig>;
}

export interface UploadResult {
    success: boolean;
    stats: {
        totalDocuments: number;
        totalChunks: number;
        uploadedChunks: number;
        failedChunks: number;
        averageChunksPerDocument: number;
    };
    errors: Array<{
        chunkId: string;
        message: string;
    }>;
    durationMs: number;
}

/**
 * DocumentUploader - Handles document chunking and upload to Azure AI Search
 */
export class DocumentUploader {
    private config: DocumentUploaderConfig;
    private searchClient: SearchClient<SearchDocument>;
    private chunkingService: ChunkingService;
    private embeddingService: EmbeddingService;
    private batchSize: number;
    
    constructor(config: DocumentUploaderConfig) {
        this.config = config;
        this.batchSize = config.batchSize || 50;
        
        // Initialize search client
        const credential = new AzureKeyCredential(config.searchApiKey);
        this.searchClient = new SearchClient<SearchDocument>(
            config.searchEndpoint,
            config.indexName,
            credential
        );
        
        // Initialize chunking service
        this.chunkingService = new ChunkingService(config.chunkingConfig);
        
        // Initialize embedding service
        this.embeddingService = new EmbeddingService({
            endpoint: config.openaiEndpoint,
            apiKey: config.openaiKey,
            model: config.embeddingModel,
            batchSize: 16,
            requestsPerMinute: 60
        });
    }
    
    /**
     * Upload documents with chunking and embedding generation
     */
    async uploadDocuments(
        documents: PageDocument[],
        onProgress?: (stage: string, current: number, total: number) => void
    ): Promise<UploadResult> {
        const startTime = Date.now();
        const errors: Array<{ chunkId: string; message: string }> = [];
        
        console.log('======================================================================');
        console.log('📤 DOCUMENT UPLOAD WITH CHUNKING');
        console.log('======================================================================');
        console.log(`📄 Documents: ${documents.length}`);
        console.log(`🔍 Index: ${this.config.indexName}`);
        console.log(`📍 Endpoint: ${this.config.searchEndpoint}`);
        console.log('======================================================================\n');
        
        // Step 1: Chunk all documents
        console.log('📦 Step 1: Chunking documents...\n');
        const chunks = this.chunkDocuments(documents);
        const chunkingStats = this.chunkingService.getChunkingStats(chunks);
        
        console.log(`   ✅ Created ${chunks.length} chunks from ${documents.length} documents`);
        console.log(`   📊 Average chunks per document: ${chunkingStats.averageChunksPerPage}`);
        console.log(`   📊 Average tokens per chunk: ${chunkingStats.averageTokensPerChunk}\n`);
        
        if (onProgress) {
            onProgress('chunking', documents.length, documents.length);
        }
        
        // Step 2: Generate embeddings for all chunks
        console.log('🔢 Step 2: Generating embeddings...\n');
        const chunksWithEmbeddings = await this.generateEmbeddings(chunks, (completed, total) => {
            if (completed % 10 === 0 || completed === total) {
                console.log(`   Progress: ${completed}/${total} embeddings generated...`);
            }
            if (onProgress) {
                onProgress('embedding', completed, total);
            }
        });
        
        console.log(`\n   ✅ Generated ${chunksWithEmbeddings.length} embeddings\n`);
        
        // Step 3: Convert to search documents
        console.log('🔄 Step 3: Preparing search documents...\n');
        const searchDocuments = this.convertToSearchDocuments(chunksWithEmbeddings);
        console.log(`   ✅ Prepared ${searchDocuments.length} documents for upload\n`);
        
        // Step 4: Upload to Azure AI Search in batches
        console.log('📤 Step 4: Uploading to Azure AI Search...\n');
        const uploadedCount = await this.uploadInBatches(searchDocuments, errors, (completed, total) => {
            if (onProgress) {
                onProgress('upload', completed, total);
            }
        });
        
        const durationMs = Date.now() - startTime;
        
        // Print summary
        this.printUploadSummary(documents.length, chunks.length, uploadedCount, errors, durationMs);
        
        return {
            success: errors.length === 0,
            stats: {
                totalDocuments: documents.length,
                totalChunks: chunks.length,
                uploadedChunks: uploadedCount,
                failedChunks: errors.length,
                averageChunksPerDocument: chunkingStats.averageChunksPerPage
            },
            errors,
            durationMs
        };
    }
    
    /**
     * Chunk all documents
     */
    private chunkDocuments(documents: PageDocument[]): DocumentChunk[] {
        const allChunks: DocumentChunk[] = [];
        
        for (const doc of documents) {
            const chunks = this.chunkingService.chunkDocument(doc);
            allChunks.push(...chunks);
        }
        
        return allChunks;
    }
    
    /**
     * Generate embeddings for all chunks
     */
    private async generateEmbeddings(
        chunks: DocumentChunk[],
        onProgress?: (completed: number, total: number) => void
    ): Promise<DocumentChunk[]> {
        const chunksWithEmbeddings: DocumentChunk[] = [];
        
        for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            if (!chunk) continue;
            
            try {
                // Get text for embedding (includes metadata for better retrieval)
                const textForEmbedding = this.chunkingService.getTextForEmbedding(chunk);
                
                // Generate embedding
                const embedding = await this.embeddingService.getEmbedding(textForEmbedding);
                
                chunksWithEmbeddings.push({
                    ...chunk,
                    contentVector: embedding
                });
                
                if (onProgress) {
                    onProgress(i + 1, chunks.length);
                }
                
            } catch (error: any) {
                console.error(`   ❌ Failed to generate embedding for chunk ${chunk.id}: ${error.message}`);
                // Still include the chunk without embedding - it will work with keyword search
                chunksWithEmbeddings.push(chunk);
            }
        }
        
        return chunksWithEmbeddings;
    }
    
    /**
     * Convert DocumentChunks to SearchDocuments
     */
    private convertToSearchDocuments(chunks: DocumentChunk[]): SearchDocument[] {
        return chunks.map(chunk => ({
            id: chunk.id,
            pageId: chunk.pageId,
            chunkIndex: chunk.chunkIndex,
            totalChunks: chunk.totalChunks,
            
            title: chunk.title,
            content: chunk.fullContent,              // Full page content for retrieval
            chunkContent: chunk.chunkContent,        // Chunk text for searching
            contentPreview: chunk.chunkPreview,      // Preview for display
            
            spaceKey: chunk.spaceKey,
            spaceName: chunk.spaceName,
            spaceId: chunk.spaceId,
            spaceType: chunk.spaceType,
            
            url: chunk.url,
            webUrl: chunk.webUrl,
            createdDate: chunk.createdDate,
            lastModified: chunk.lastModified,
            author: chunk.author,
            authorEmail: chunk.authorEmail,
            
            ancestorTitles: chunk.ancestorTitles,
            depth: chunk.depth,
            labels: chunk.labels,
            
            contentVector: chunk.contentVector || []
        }));
    }
    
    /**
     * Upload documents in batches
     */
    private async uploadInBatches(
        documents: SearchDocument[],
        errors: Array<{ chunkId: string; message: string }>,
        onProgress?: (completed: number, total: number) => void
    ): Promise<number> {
        let successCount = 0;
        const totalBatches = Math.ceil(documents.length / this.batchSize);
        
        console.log(`   Batch size: ${this.batchSize}`);
        console.log(`   Total batches: ${totalBatches}\n`);
        
        for (let i = 0; i < documents.length; i += this.batchSize) {
            const batch = documents.slice(i, i + this.batchSize);
            const batchNumber = Math.floor(i / this.batchSize) + 1;
            
            try {
                console.log(`   Processing batch ${batchNumber}/${totalBatches} (${batch.length} documents)...`);
                
                const result = await this.searchClient.uploadDocuments(batch);
                
                // Check results
                for (const r of result.results) {
                    if (r.succeeded) {
                        successCount++;
                    } else {
                        errors.push({
                            chunkId: r.key,
                            message: r.errorMessage || 'Unknown error'
                        });
                    }
                }
                
                const batchSuccessCount = result.results.filter(r => r.succeeded).length;
                console.log(`      ✅ Uploaded: ${batchSuccessCount}/${batch.length}`);
                
                if (onProgress) {
                    onProgress(Math.min(i + this.batchSize, documents.length), documents.length);
                }
                
            } catch (error: any) {
                console.error(`      ❌ Batch ${batchNumber} failed: ${error.message}`);
                
                // Record errors for all documents in failed batch
                for (const doc of batch) {
                    errors.push({
                        chunkId: doc.id,
                        message: error.message
                    });
                }
            }
        }
        
        return successCount;
    }
    
    /**
     * Get index document count
     */
    async getDocumentCount(): Promise<number> {
        try {
            return await this.searchClient.getDocumentsCount();
        } catch (error: any) {
            console.error(`❌ Error getting document count: ${error.message}`);
            return 0;
        }
    }
    
    /**
     * Delete all documents from index
     */
    async clearIndex(): Promise<void> {
        console.log('🗑️  Clearing all documents from index...\n');
        
        // Note: Azure AI Search doesn't have a "delete all" operation
        // We would need to query all document IDs and delete them in batches
        // For now, recommend recreating the index instead
        
        console.log('⚠️  To clear all documents, delete and recreate the index.\n');
    }
    
    /**
     * Print upload summary
     */
    private printUploadSummary(
        documentCount: number,
        chunkCount: number,
        uploadedCount: number,
        errors: Array<{ chunkId: string; message: string }>,
        durationMs: number
    ): void {
        console.log('\n======================================================================');
        console.log('📊 UPLOAD SUMMARY');
        console.log('======================================================================');
        console.log(`📄 Source Documents: ${documentCount}`);
        console.log(`📦 Total Chunks: ${chunkCount}`);
        console.log(`✅ Uploaded: ${uploadedCount}`);
        console.log(`❌ Failed: ${errors.length}`);
        console.log(`📈 Success Rate: ${((uploadedCount / chunkCount) * 100).toFixed(2)}%`);
        console.log(`⏱️  Duration: ${Math.round(durationMs / 1000)}s`);
        console.log('======================================================================\n');
        
        if (errors.length > 0 && errors.length <= 10) {
            console.log('❌ Errors:');
            errors.forEach(e => {
                console.log(`   - ${e.chunkId}: ${e.message}`);
            });
            console.log('');
        } else if (errors.length > 10) {
            console.log(`❌ ${errors.length} errors occurred. Showing first 10:`);
            errors.slice(0, 10).forEach(e => {
                console.log(`   - ${e.chunkId}: ${e.message}`);
            });
            console.log('');
        }
    }
    
    /**
     * Get chunking service for testing
     */
    getChunkingService(): ChunkingService {
        return this.chunkingService;
    }
    
    /**
     * Get embedding service for testing
     */
    getEmbeddingService(): EmbeddingService {
        return this.embeddingService;
    }
}

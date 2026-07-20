/**
 * ConfluenceIndexingOrchestrator
 * 
 * Main orchestrator that coordinates the entire Confluence indexing pipeline:
 * 1. Extract documents from Confluence
 * 2. Create/update Azure AI Search index
 * 3. Chunk documents and generate embeddings
 * 4. Upload to Azure AI Search
 */

import { DocumentExtractor } from './services/DocumentExtractor.js';
import type { DocumentExtractorConfig } from './services/DocumentExtractor.js';
import { SearchIndexManager } from './services/SearchIndexManager.js';
import type { SearchIndexManagerConfig } from './services/SearchIndexManager.js';
import { DocumentUploader } from './services/DocumentUploader.js';
import type { DocumentUploaderConfig } from './services/DocumentUploader.js';
import type { 
    PipelineConfig, 
    PipelineResult, 
    PageDocument,
    ChunkingConfig
} from './types.js';

export type PipelineStage = 'extraction' | 'index-creation' | 'upload' | 'complete';

export interface OrchestratorOptions {
    // Skip stages
    skipExtraction?: boolean;      // Use existing blob data
    skipIndexCreation?: boolean;   // Use existing index
    recreateIndex?: boolean;       // Delete and recreate index
    
    // Callbacks
    onStageStart?: (stage: PipelineStage) => void;
    onStageComplete?: (stage: PipelineStage, durationMs: number) => void;
    onProgress?: (stage: PipelineStage, current: number, total: number, message?: string) => void;
    onError?: (stage: PipelineStage, error: Error) => void;
}

/**
 * Default pipeline configuration
 */
export function getDefaultConfig(): Partial<PipelineConfig> {
    return {
        // Default chunking configuration - optimized for cost and retrieval
        chunking: {
            chunkSize: 500,           // ~500 tokens per chunk
            chunkOverlap: 100,        // 100 token overlap
            minChunkSize: 50,         // Minimum chunk size
            includeMetadataInEmbedding: true
        },
        
        // Processing settings
        batchSize: 50,
        maxRetries: 3,
        retryDelay: 1000,
        
        // Hardcoded target spaces
        targetSpaces: [
            { key: '~712020058d27bbe809426096aa5af2d0deb47a', name: 'GL PFA Team' },
            { key: 'NCRSecureSDLC', name: 'NCR Secure SDLC' },
            { key: 'CLOUDPLATFORMSERVICES', name: 'Cloud Platform Services' },
            { key: 'GAssist', name: 'GAssist' },
            { key: 'EA', name: 'Enterprise Architecture' },
            { key: 'CTDEA', name: 'CTD Enterprise Architecture' }
        ]
    };
}

/**
 * ConfluenceIndexingOrchestrator - Coordinates the full indexing pipeline
 */
export class ConfluenceIndexingOrchestrator {
    private config: PipelineConfig;
    private extractor: DocumentExtractor;
    private indexManager: SearchIndexManager;
    private uploader: DocumentUploader;
    
    constructor(config: PipelineConfig) {
        // Merge with defaults
        const defaults = getDefaultConfig();
        this.config = {
            ...config,
            chunking: { ...defaults.chunking!, ...config.chunking },
            batchSize: config.batchSize || defaults.batchSize!,
            maxRetries: config.maxRetries || defaults.maxRetries!,
            retryDelay: config.retryDelay || defaults.retryDelay!,
            targetSpaces: config.targetSpaces || defaults.targetSpaces!
        };
        
        // Initialize services
        this.extractor = new DocumentExtractor({
            confluenceBaseUrl: config.confluenceBaseUrl,
            confluenceEmail: config.confluenceEmail,
            confluenceApiToken: config.confluenceApiToken,
            azureStorageConnectionString: config.azureStorageConnectionString,
            containerName: config.containerName,
            maxRetries: config.maxRetries,
            retryDelay: config.retryDelay
        });
        
        this.indexManager = new SearchIndexManager({
            searchEndpoint: config.searchEndpoint,
            searchApiKey: config.searchApiKey,
            indexName: config.indexName,
            openaiEndpoint: config.openaiEndpoint,
            openaiKey: config.openaiKey,
            embeddingModel: config.embeddingModel
        });
        
        this.uploader = new DocumentUploader({
            searchEndpoint: config.searchEndpoint,
            searchApiKey: config.searchApiKey,
            indexName: config.indexName,
            openaiEndpoint: config.openaiEndpoint,
            openaiKey: config.openaiKey,
            embeddingModel: config.embeddingModel,
            batchSize: config.batchSize,
            chunkingConfig: config.chunking
        });
    }
    
    /**
     * Run the full indexing pipeline
     */
    async run(options: OrchestratorOptions = {}): Promise<PipelineResult> {
        const startTime = Date.now();
        const errors: PipelineResult['errors'] = [];
        
        let extractedDocuments: PageDocument[] = [];
        let extractionStats = { totalPages: 0, extractedPages: 0, failedPages: 0 };
        let chunkingStats = { totalChunks: 0, averageChunksPerPage: 0 };
        let indexingStats = { documentsUploaded: 0, documentsWithErrors: 0 };
        
        console.log('\n');
        console.log('╔══════════════════════════════════════════════════════════════════╗');
        console.log('║           CONFLUENCE INDEXING PIPELINE ORCHESTRATOR              ║');
        console.log('╠══════════════════════════════════════════════════════════════════╣');
        console.log(`║  📍 Confluence: ${this.config.confluenceBaseUrl.substring(0, 45).padEnd(45)}  ║`);
        console.log(`║  🔍 Index: ${this.config.indexName.padEnd(51)}  ║`);
        console.log(`║  📦 Chunk Size: ${this.config.chunking.chunkSize} tokens, Overlap: ${this.config.chunking.chunkOverlap} tokens`.padEnd(66) + '║');
        console.log('╚══════════════════════════════════════════════════════════════════╝\n');
        
        try {
            // ========== STAGE 1: EXTRACTION ==========
            if (!options.skipExtraction) {
                if (options.onStageStart) options.onStageStart('extraction');
                const stageStart = Date.now();
                
                console.log('┌──────────────────────────────────────────────────────────────────┐');
                console.log('│  STAGE 1: DOCUMENT EXTRACTION                                    │');
                console.log('└──────────────────────────────────────────────────────────────────┘\n');
                
                const extractionResult = await this.extractor.extractAll((space, current, total) => {
                    if (options.onProgress) {
                        options.onProgress('extraction', current, total, space);
                    }
                });
                
                extractedDocuments = extractionResult.documents;
                extractionStats = {
                    totalPages: extractionResult.stats.totalPages,
                    extractedPages: extractionResult.stats.extractedPages,
                    failedPages: extractionResult.stats.failedPages
                };
                
                // Record extraction errors
                for (const error of extractionResult.errors) {
                    errors.push({
                        stage: 'extraction',
                        message: error.message,
                        details: `Space: ${error.spaceKey}, Page: ${error.pageId || 'N/A'}`
                    });
                }
                
                if (options.onStageComplete) {
                    options.onStageComplete('extraction', Date.now() - stageStart);
                }
            } else {
                // Load from blob storage
                console.log('┌──────────────────────────────────────────────────────────────────┐');
                console.log('│  STAGE 1: LOADING FROM BLOB STORAGE (Extraction Skipped)         │');
                console.log('└──────────────────────────────────────────────────────────────────┘\n');
                
                extractedDocuments = await this.extractor.readDocumentsFromBlob();
                extractionStats = {
                    totalPages: extractedDocuments.length,
                    extractedPages: extractedDocuments.length,
                    failedPages: 0
                };
            }
            
            if (extractedDocuments.length === 0) {
                throw new Error('No documents to process. Check extraction or blob storage.');
            }
            
            // ========== STAGE 2: INDEX CREATION ==========
            if (!options.skipIndexCreation) {
                if (options.onStageStart) options.onStageStart('index-creation');
                const stageStart = Date.now();
                
                console.log('┌──────────────────────────────────────────────────────────────────┐');
                console.log('│  STAGE 2: SEARCH INDEX CREATION                                  │');
                console.log('└──────────────────────────────────────────────────────────────────┘\n');
                
                // Optionally delete existing index
                if (options.recreateIndex) {
                    console.log('🗑️  Recreating index (deleting existing)...\n');
                    await this.indexManager.deleteIndex();
                }
                
                await this.indexManager.createIndex();
                
                if (options.onStageComplete) {
                    options.onStageComplete('index-creation', Date.now() - stageStart);
                }
            } else {
                console.log('┌──────────────────────────────────────────────────────────────────┐');
                console.log('│  STAGE 2: INDEX CREATION (Skipped - Using Existing Index)        │');
                console.log('└──────────────────────────────────────────────────────────────────┘\n');
            }
            
            // ========== STAGE 3: UPLOAD WITH CHUNKING ==========
            if (options.onStageStart) options.onStageStart('upload');
            const stageStart = Date.now();
            
            console.log('┌──────────────────────────────────────────────────────────────────┐');
            console.log('│  STAGE 3: CHUNKING, EMBEDDING & UPLOAD                           │');
            console.log('└──────────────────────────────────────────────────────────────────┘\n');
            
            const uploadResult = await this.uploader.uploadDocuments(
                extractedDocuments,
                (stage, current, total) => {
                    if (options.onProgress) {
                        options.onProgress('upload', current, total, stage);
                    }
                }
            );
            
            chunkingStats = {
                totalChunks: uploadResult.stats.totalChunks,
                averageChunksPerPage: uploadResult.stats.averageChunksPerDocument
            };
            
            indexingStats = {
                documentsUploaded: uploadResult.stats.uploadedChunks,
                documentsWithErrors: uploadResult.stats.failedChunks
            };
            
            // Record upload errors
            for (const error of uploadResult.errors) {
                errors.push({
                    stage: 'indexing',
                    message: error.message,
                    details: `Chunk: ${error.chunkId}`
                });
            }
            
            if (options.onStageComplete) {
                options.onStageComplete('upload', Date.now() - stageStart);
            }
            
        } catch (error: any) {
            console.error(`\n❌ Pipeline failed: ${error.message}\n`);
            
            if (options.onError) {
                options.onError('complete', error);
            }
            
            errors.push({
                stage: 'indexing',
                message: error.message
            });
        }
        
        const endTime = new Date().toISOString();
        const durationMs = Date.now() - startTime;
        
        // Print final summary
        this.printPipelineSummary(extractionStats, chunkingStats, indexingStats, errors, durationMs);
        
        if (options.onStageComplete) {
            options.onStageComplete('complete', durationMs);
        }
        
        return {
            success: errors.length === 0,
            startTime: new Date(startTime).toISOString(),
            endTime,
            durationMs,
            extraction: extractionStats,
            chunking: chunkingStats,
            indexing: indexingStats,
            errors
        };
    }
    
    /**
     * Run only extraction stage
     */
    async runExtraction(): Promise<PageDocument[]> {
        const result = await this.extractor.extractAll();
        return result.documents;
    }
    
    /**
     * Run only index creation stage
     */
    async runIndexCreation(recreate: boolean = false): Promise<void> {
        if (recreate) {
            await this.indexManager.deleteIndex();
        }
        await this.indexManager.createIndex();
    }
    
    /**
     * Run only upload stage (uses existing blob data)
     */
    async runUpload(): Promise<void> {
        const documents = await this.extractor.readDocumentsFromBlob();
        await this.uploader.uploadDocuments(documents);
    }
    
    /**
     * Get document count from index
     */
    async getIndexDocumentCount(): Promise<number> {
        return await this.uploader.getDocumentCount();
    }
    
    /**
     * Check if index exists
     */
    async indexExists(): Promise<boolean> {
        return await this.indexManager.indexExists();
    }
    
    /**
     * Get configuration
     */
    getConfig(): PipelineConfig {
        return { ...this.config };
    }
    
    /**
     * Print final pipeline summary
     */
    private printPipelineSummary(
        extraction: { totalPages: number; extractedPages: number; failedPages: number },
        chunking: { totalChunks: number; averageChunksPerPage: number },
        indexing: { documentsUploaded: number; documentsWithErrors: number },
        errors: Array<{ stage: string; message: string; details?: string }>,
        durationMs: number
    ): void {
        const minutes = Math.floor(durationMs / 60000);
        const seconds = Math.round((durationMs % 60000) / 1000);
        
        console.log('\n');
        console.log('╔══════════════════════════════════════════════════════════════════╗');
        console.log('║                    PIPELINE EXECUTION COMPLETE                    ║');
        console.log('╠══════════════════════════════════════════════════════════════════╣');
        console.log(`║  📄 Extraction: ${extraction.extractedPages}/${extraction.totalPages} pages`.padEnd(66) + '║');
        console.log(`║  📦 Chunking: ${chunking.totalChunks} chunks (avg ${chunking.averageChunksPerPage}/page)`.padEnd(66) + '║');
        console.log(`║  📤 Upload: ${indexing.documentsUploaded} documents indexed`.padEnd(66) + '║');
        console.log(`║  ⏱️  Duration: ${minutes}m ${seconds}s`.padEnd(65) + '║');
        console.log('╠══════════════════════════════════════════════════════════════════╣');
        
        if (errors.length === 0) {
            console.log('║  ✅ Status: SUCCESS                                               ║');
        } else {
            console.log(`║  ⚠️  Status: COMPLETED WITH ${errors.length} ERRORS`.padEnd(66) + '║');
        }
        
        console.log('╚══════════════════════════════════════════════════════════════════╝\n');
    }
}

/**
 * Create orchestrator from environment variables
 */
export function createOrchestratorFromEnv(): ConfluenceIndexingOrchestrator {
    const config: PipelineConfig = {
        // Confluence settings
        confluenceBaseUrl: process.env.CONFLUENCE_PIPELINE_BASE_URL || process.env.CONFLUENCE_BASE_URL?.replace('/api/v2', '') || 'https://ncratleosengtools.atlassian.net/wiki',
        confluenceEmail: process.env.CONFLUENCE_EMAIL || '',
        confluenceApiToken: process.env.CONFLUENCE_API_TOKEN || '',
        
        // Azure Storage settings
        azureStorageConnectionString: process.env.AZURE_BLOB_STORAGE_CONNECTION_STRING_TARGET || '',
        containerName: process.env.CONFLUENCE_CONTAINER_NAME || 'rag-confluence',
        
        // Azure Search settings
        searchEndpoint: process.env.AZURE_AI_SEARCH_FAI_ENDPOINT || '',
        searchApiKey: process.env.AZURE_AI_SEARCH_FAI_API_KEY || '',
        indexName: process.env.CONFLUENCE_INDEX_NAME || 'confluence-rag-index',
        
        // Azure OpenAI settings
        openaiEndpoint: process.env.AZURE_OPENAI_ENDPOINT || '',
        openaiKey: process.env.AZURE_OPENAI_KEY || '',
        embeddingModel: process.env.AZURE_OPENAI_EMBEDDING_MODEL || 'text-embedding-ada-002',
        
        // Use defaults for the rest
        ...getDefaultConfig()
    } as PipelineConfig;
    
    // Validate required config
    const requiredFields = [
        'confluenceEmail',
        'confluenceApiToken',
        'azureStorageConnectionString',
        'searchEndpoint',
        'searchApiKey',
        'openaiEndpoint',
        'openaiKey'
    ] as const;
    
    const missing = requiredFields.filter(field => !config[field]);
    
    if (missing.length > 0) {
        throw new Error(`Missing required configuration: ${missing.join(', ')}`);
    }
    
    return new ConfluenceIndexingOrchestrator(config);
}

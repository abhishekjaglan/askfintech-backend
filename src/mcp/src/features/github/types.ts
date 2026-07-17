import type { ChunkAnalysisResult, SourceReference } from '../../services/llmService.js';

// GitHub reuses generic types
export type GithubChunkAnalysisResult = ChunkAnalysisResult;
export type GithubSourceReference = SourceReference;

export interface GithubAnalyzedResponse {
    repository: string;
    branch: string;
    timestamp: string;
    answer: string; // Complete analyzed answer from LLM
    sources: GithubSourceReference[]; // Source references with summaries
    metadata: GithubAnalysisMetadata;
    summary: {
        totalFilesInRepo: number;
        relevantFiles: number;
        totalChunks: number;
        technologies: string[];
        basicStructure: any;
    };
    chunks?: any[]; // Optional: raw chunks if needed for debugging
}

export interface GithubAnalysisMetadata {
    totalChunks: number;
    successfulChunks: number;
    failedChunks: number;
    totalTokensProcessed: number;
    processingTimeMs: number;
    totalFilesInRepo: number;
    relevantFiles: number;
    technologies: string[];
}

export interface GithubAnalysisOptions {
    temperature?: number;
    maxTokens?: number;
    maxTokensPerChunk?: number;
    excludePatterns?: string[];
    branch?: string;
}

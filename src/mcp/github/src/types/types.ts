// GitHub reuses generic types
export type GithubChunkAnalysisResult = ChunkAnalysisResult;
export type GithubSourceReference = SourceReference;

export interface SourceReference {
    chunkId: string;
    files: string[];
    summary: string;
    tokenCount: number;
    relevanceScore?: number;
}

export interface ChunkAnalysisResult {
    chunkId: string;
    chunkIndex: number;
    summary: string;
    tokenCount: number;
    processingTimeMs: number;
    success: boolean;
    error?: string;
    filesAnalyzed: string[];
}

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

export interface Config {
    // GitHub
    GITHUB_BASE_URL: string;
    GITHUB_TOKEN: string;
    GITHUB_ORG: string;
    // Azure OpenAI
    AZURE_OPENAI_API_KEY: string;
    AZURE_OPENAI_ENDPOINT: string;
    AZURE_OPENAI_API_VERSION: string;
    CHAT_DEPLOYMENT_NAME: string;
}

export interface AnalysisOptions {
    temperature?: number;
    maxTokens?: number;
    maxTokensPerChunk?: number;
}

export interface GenericChunk {
    chunkId: string;
    chunkIndex: number;
    fileCount: number;
    files: Array<{
        path: string;
        content: string;
        [key: string]: any;
    }>;
    [key: string]: any;
}
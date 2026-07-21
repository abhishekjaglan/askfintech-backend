import { llmService, LLMService } from './llmService.js';
import { githubApiService, GitHubApiService } from './githubApiService.js';
import type {
    GithubAnalyzedResponse,
    GithubAnalysisMetadata,
    GithubAnalysisOptions,
    GithubSourceReference,
    ChunkAnalysisResult
} from '../types/types.js';

export class Service {
    private llmService: LLMService;
    private githubApiService: GitHubApiService;

    constructor(githubApiService: GitHubApiService, llmService: LLMService) {
        this.githubApiService = githubApiService;
        this.llmService = llmService;
        console.log('[MCP][Service] Initialized');
    }

    /**
     * Main orchestrator: Analyze repository with complete pipeline
     * 1. Fetch chunks from GitHub
     * 2. Process chunks in parallel with LLM
     * 3. Aggregate summaries into final answer
     * 4. Build sources and metadata
     */
    async analyzeRepository(
        repositoryName: string,
        userQuery: string,
        options?: GithubAnalysisOptions
    ): Promise<GithubAnalyzedResponse> {
        const startTime = Date.now();

        try {
            console.log(`[MCP][GithubAnalysisService] Analyzing repository: ${repositoryName}`);
            console.log(`[MCP][GithubAnalysisService] Query: "${userQuery}"`);

            // Step 1: Get repository chunks from GitHub API
            const rawData = await this.githubApiService.getRepositoryChunks(
                repositoryName,
                options?.branch || 'main',
                options?.maxTokensPerChunk,
                options?.excludePatterns
            );

            // Validate chunks exist
            if (!rawData || !rawData.chunks || rawData.chunks.length === 0) {
                throw new Error(`No chunks returned from GitHub API for repository: ${repositoryName}`);
            }

            console.log(`[MCP][GithubAnalysisService] Received ${rawData.chunks.length} chunks from GitHub`);

            // Step 2: Process chunks in parallel using LLMService
            const chunkResults = await this.llmService.processChunksInParallel(
                rawData.chunks,
                userQuery,
                {
                    temperature: options?.temperature ?? 0.3,
                    maxTokens: options?.maxTokens ?? 4000,
                    maxTokensPerChunk: options?.maxTokensPerChunk ?? 90000
                }
            );

            // Check if any chunks succeeded
            const successfulResults = chunkResults.filter(r => r.success);
            if (successfulResults.length === 0) {
                throw new Error('All chunk analyses failed. No results to aggregate.');
            }

            console.log(`[MCP][GithubAnalysisService] Successfully analyzed ${successfulResults.length}/${chunkResults.length} chunks`);

            // Step 3: Aggregate summaries into final answer using LLMService
            const finalAnswer = await this.llmService.aggregateSummaries(
                chunkResults,
                userQuery,
                {
                    temperature: options?.temperature ?? 0.7,
                    maxTokens: options?.maxTokens ?? 16000
                }
            );

            // Step 4: Build source references using LLMService
            const sources = this.llmService.buildSourceReferences(chunkResults);

            // Step 5: Build GitHub-specific metadata
            const metadata = this.buildMetadata(rawData, chunkResults, Date.now() - startTime);

            // Step 6: Return complete analyzed response
            const response: GithubAnalyzedResponse = {
                repository: rawData.repository,
                branch: rawData.branch,
                timestamp: rawData.timestamp,
                answer: finalAnswer,
                sources: sources as GithubSourceReference[],
                metadata: metadata,
                summary: rawData.summary,
                // Optionally include raw chunks for debugging
                // chunks: rawData.chunks
            };

            console.log(`[MCP][GithubAnalysisService] Analysis complete in ${metadata.processingTimeMs}ms`);

            return response;

        } catch (error: any) {
            console.error('[MCP][GithubAnalysisService] Error in analyzeRepository:', error);
            throw new Error(`GitHub repository analysis failed: ${error.message}`);
        }
    }

    buildMetadata(
        rawData: any,
        chunkResults: ChunkAnalysisResult[],
        totalTimeMs: number
    ): GithubAnalysisMetadata {
        const successfulChunks = chunkResults.filter(r => r.success).length;
        const failedChunks = chunkResults.length - successfulChunks;
        const totalTokensProcessed = chunkResults
            .filter(r => r.success)
            .reduce((sum, r) => sum + r.tokenCount, 0);

        return {
            totalChunks: chunkResults.length,
            successfulChunks,
            failedChunks,
            totalTokensProcessed,
            processingTimeMs: totalTimeMs,
            totalFilesInRepo: rawData.summary?.totalFilesInRepo || 0,
            relevantFiles: rawData.summary?.relevantFiles || 0,
            technologies: rawData.summary?.technologies || []
        };
    }
}

export const service = new Service(githubApiService, llmService);
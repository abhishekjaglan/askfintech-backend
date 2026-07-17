import { chatClient, CHAT_MODEL, getChatCompletion } from '../utils/azureOpenAI.js';
import {
    countTokens,
    countTokensForTexts,
    truncateToTokenLimit,
    TOKEN_LIMITS,
    validateContextWindow,
    formatTokenCount
} from '../utils/tokenCounter.js';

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

export interface SourceReference {
    chunkId: string;
    files: string[];
    summary: string;
    tokenCount: number;
    relevanceScore?: number;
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

export class LLMService {
    constructor() {
        console.log('[MCP][LLMService] Initialized');
    }

    async processChunksInParallel(
        chunks: GenericChunk[],
        userQuery: string,
        options?: AnalysisOptions
    ): Promise<ChunkAnalysisResult[]> {
        const parallelStart = Date.now();
        
        try {
            console.log(`[MCP][LLMService] Processing ${chunks.length} chunks in parallel...`);

            // Create analysis tasks for all chunks
            const analysisPromises = chunks.map((chunk) => 
                this.analyzeChunkWithContext(chunk, userQuery, options)
                    .catch(error => {
                        console.warn(`[MCP][LLMService] Chunk ${chunk.chunkIndex} analysis failed:`, error.message);
                        return {
                            chunkId: chunk.chunkId,
                            chunkIndex: chunk.chunkIndex,
                            summary: '',
                            tokenCount: 0,
                            processingTimeMs: 0,
                            success: false,
                            error: error.message,
                            filesAnalyzed: chunk.files.map(f => f.path)
                        } as ChunkAnalysisResult;
                    })
            );

            // Execute all analyses in parallel
            const results = await Promise.all(analysisPromises);

            const successfulResults = results.filter(r => r.success);
            const failedResults = results.filter(r => !r.success);

            const parallelTime = Date.now() - parallelStart;

            console.log(`[MCP][LLMService] Parallel processing complete in ${parallelTime}ms`);
            console.log(`[MCP][LLMService] Success: ${successfulResults.length}/${chunks.length} chunks`);
            if (failedResults.length > 0) {
                console.warn(`[MCP][LLMService] Failed: ${failedResults.length} chunks`);
            }

            return results;

        } catch (error: any) {
            console.error('[MCP][LLMService] Error in parallel chunk processing:', error);
            throw new Error(`Parallel processing failed: ${error.message}`);
        }
    }

    async analyzeChunkWithContext(
        chunk: GenericChunk,
        userQuery: string,
        options?: AnalysisOptions
    ): Promise<ChunkAnalysisResult> {
        const chunkStart = Date.now();
        
        try {
            console.log(`[MCP][LLMService] Analyzing chunk ${chunk.chunkIndex} (${chunk.fileCount} files)`);

            // Build chunk content using generic method
            const chunkContent = this.buildChunkContent(chunk);
            const fileList = chunk.files.map(f => f.path).join(', ');

            // Create metadata
            const chunkMetadata = {
                chunkId: chunk.chunkId,
                fileCount: chunk.fileCount,
                files: chunk.files.map(f => f.path)
            };

            // Call analyzeChunk to get LLM analysis
            const summary = await this.analyzeChunk(chunkContent, userQuery, chunkMetadata, options);

            const processingTimeMs = Date.now() - chunkStart;
            const summaryTokens = countTokens(summary);

            console.log(`[MCP][LLMService] Chunk ${chunk.chunkIndex} analyzed: ${formatTokenCount(summaryTokens)}, ${processingTimeMs}ms`);

            return {
                chunkId: chunk.chunkId,
                chunkIndex: chunk.chunkIndex,
                summary,
                tokenCount: summaryTokens,
                processingTimeMs,
                success: true,
                filesAnalyzed: chunk.files.map(f => f.path)
            };

        } catch (error: any) {
            console.error(`[MCP][LLMService] Error analyzing chunk ${chunk.chunkIndex}:`, error);
            throw error;
        }
    }

    async analyzeChunk(
        chunkContent: string,
        userQuery: string,
        chunkMetadata: any,
        options?: AnalysisOptions
    ): Promise<string> {
        try {
            const fileList = chunkMetadata.files.join(', ');

            // Create analysis prompt
            const systemPrompt = `You are an expert code analyst. Analyze the provided code chunk and extract ONLY information relevant to the user's question.
                Be concise and focus on key findings. Do not repeat code unnecessarily.`;

            const userPrompt = `User Question: "${userQuery}"
                Analyze this code chunk and summarize ONLY the relevant findings:
                Files in this chunk: ${fileList} ${chunkContent}
                Provide a concise summary of relevant findings (max ${TOKEN_LIMITS.MAX_SUMMARY_PER_CHUNK} tokens).`;

            // Validate input size
            const inputTokens = countTokens(systemPrompt) + countTokens(userPrompt);
            let finalUserPrompt = userPrompt;

            if (inputTokens > TOKEN_LIMITS.MAX_CHUNK_SIZE) {
                console.warn(`[MCP][LLMService] Chunk exceeds token limit (${inputTokens} tokens). Truncating...`);
                // Truncate chunk content to fit
                const availableTokens = TOKEN_LIMITS.MAX_CHUNK_SIZE - countTokens(systemPrompt) - 500;
                const truncatedContent = truncateToTokenLimit(chunkContent, availableTokens);
                
                // Rebuild user prompt with truncated content
                finalUserPrompt = `User Question: "${userQuery}"
                    Analyze this code chunk and summarize ONLY the relevant findings:
                    Files in this chunk: ${fileList}
                    ${truncatedContent}
                    Provide a concise summary of relevant findings (max ${TOKEN_LIMITS.MAX_SUMMARY_PER_CHUNK} tokens).`;
            }

            // Analyze with LLM
            const summary = await this.callLLM(
                [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: finalUserPrompt }
                ],
                {
                    temperature: options?.temperature || 0.3,
                    maxTokens: TOKEN_LIMITS.MAX_SUMMARY_PER_CHUNK
                }
            );

            return summary;

        } catch (error: any) {
            console.error('[MCP][LLMService] Error in analyzeChunk:', error);
            throw error;
        }
    }

    async aggregateSummaries(
        chunkResults: ChunkAnalysisResult[],
        userQuery: string,
        options?: AnalysisOptions
    ): Promise<string> {
        const aggregateStart = Date.now();
        
        try {
            console.log('[MCP][LLMService] Aggregating chunk summaries...');

            // Filter successful summaries
            const successfulSummaries = chunkResults.filter(r => r.success && r.summary.trim().length > 0);

            if (successfulSummaries.length === 0) {
                throw new Error('No successful chunk analyses to aggregate');
            }

            // Calculate total tokens
            const totalTokens = countTokensForTexts(successfulSummaries.map(s => s.summary));
            console.log(`[MCP][LLMService] Total summary tokens: ${formatTokenCount(totalTokens)}`);

            // If summaries fit within limit, aggregate directly
            let aggregatedContext: string;

            if (totalTokens <= TOKEN_LIMITS.MAX_CHUNK_SIZE) {
                // Build context from all summaries
                aggregatedContext = successfulSummaries
                    .map((result, idx) => `\n[Analysis ${idx + 1} - Files: ${result.filesAnalyzed.join(', ')}]\n${result.summary}`)
                    .join('\n\n');
            } else {
                // Recursively summarize summaries
                console.warn(`[MCP][LLMService] Summaries exceed limit (${formatTokenCount(totalTokens)}). Recursively summarizing...`);
                const summariesText = successfulSummaries.map(s => s.summary);
                aggregatedContext = await this.recursiveSummarize(summariesText, userQuery);
            }

            // Generate final cohesive response
            const systemPrompt = `You are an expert code analyst providing comprehensive answers based on analyzed code.
Synthesize the findings into a clear, actionable response.`;

            const userPrompt = `User Question: "${userQuery}"

Based on the following code analysis findings, provide a comprehensive and cohesive answer:

${aggregatedContext}

Generate a detailed, well-structured response that directly answers the user's question.`;

            // Validate final input
            const totalInputTokens = countTokens(systemPrompt) + countTokens(userPrompt);
            let finalUserPrompt = userPrompt;

            if (totalInputTokens > TOKEN_LIMITS.MAX_CHUNK_SIZE) {
                console.warn(`[MCP][LLMService] Final context too large: ${formatTokenCount(totalInputTokens)}. Truncating...`);
                const availableTokens = TOKEN_LIMITS.MAX_CHUNK_SIZE - countTokens(systemPrompt) - 1000;
                const truncatedContext = truncateToTokenLimit(aggregatedContext, availableTokens);
                
                finalUserPrompt = `User Question: "${userQuery}"

Based on the following code analysis findings, provide a comprehensive and cohesive answer:

${truncatedContext}

Generate a detailed, well-structured response that directly answers the user's question.`;
            }

            const finalAnswer = await this.callLLM(
                [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: finalUserPrompt }
                ],
                {
                    temperature: options?.temperature || 0.7,
                    maxTokens: TOKEN_LIMITS.MAX_FINAL_RESPONSE
                }
            );

            const aggregateTime = Date.now() - aggregateStart;
            console.log(`[MCP][LLMService] Aggregation complete in ${aggregateTime}ms`);

            return finalAnswer;

        } catch (error: any) {
            console.error('[MCP][LLMService] Error aggregating summaries:', error);
            throw new Error(`Summary aggregation failed: ${error.message}`);
        }
    }

    async recursiveSummarize(
        summaries: string[],
        userQuery: string,
        maxTokens: number = TOKEN_LIMITS.MAX_CHUNK_SIZE
    ): Promise<string> {
        console.log('[MCP][LLMService] Performing recursive summarization...');

        // Group summaries into batches that fit within token limit
        const batches: string[][] = [];
        let currentBatch: string[] = [];
        let currentBatchTokens = 0;
        const batchLimit = maxTokens / 2; // Conservative limit

        for (const summary of summaries) {
            const summaryTokens = countTokens(summary);
            
            if (currentBatchTokens + summaryTokens > batchLimit && currentBatch.length > 0) {
                batches.push([...currentBatch]);
                currentBatch = [];
                currentBatchTokens = 0;
            }
            currentBatch.push(summary);
            currentBatchTokens += summaryTokens;
        }

        if (currentBatch.length > 0) {
            batches.push(currentBatch);
        }

        console.log(`[MCP][LLMService] Created ${batches.length} batches for recursive summarization`);

        // Summarize each batch
        const batchSummaries: string[] = [];

        for (let i = 0; i < batches.length; i++) {
            const batch = batches[i];
            if (!batch) continue;
            
            const batchContent = batch.join('\n\n');

            const systemPrompt = `You are summarizing code analysis findings. Preserve all key information while being concise.`;
            const userPrompt = `Summarize these code analysis findings (related to: "${userQuery}"):

${batchContent}

Provide a consolidated summary preserving all important details.`;

            const batchSummary = await this.callLLM(
                [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                {
                    temperature: 0.3,
                    maxTokens: TOKEN_LIMITS.MAX_SUMMARY_PER_CHUNK * 2
                }
            );

            batchSummaries.push(batchSummary);
        }

        // Combine batch summaries
        const finalContext = batchSummaries.join('\n\n');
        const finalTokens = countTokens(finalContext);

        console.log(`[MCP][LLMService] Recursive summarization complete: ${formatTokenCount(finalTokens)}`);

        return finalContext;
    }

    async callLLM(
        messages: Array<{ role: string; content: string }>,
        options?: AnalysisOptions
    ): Promise<string> {
        try {
            const response = await chatClient.chat.completions.create({
                model: CHAT_MODEL,
                messages: messages as any,
                temperature: options?.temperature || 0.7,
                max_tokens: options?.maxTokens || TOKEN_LIMITS.MAX_FINAL_RESPONSE
            });

            if (!response?.choices || response.choices.length === 0 || !response.choices[0]?.message) {
                throw new Error('No response from LLM');
            }

            const content = response.choices[0].message.content || '';
            
            // Log token usage
            if (response.usage) {
                console.log(`[MCP][LLMService] Token usage - Prompt: ${response.usage.prompt_tokens}, Completion: ${response.usage.completion_tokens}, Total: ${response.usage.total_tokens}`);
            }

            return content;

        } catch (error: any) {
            console.error('[MCP][LLMService] LLM call failed:', error);
            throw new Error(`LLM call failed: ${error.message}`);
        }
    }

    buildChunkContent(chunk: GenericChunk): string {
        return chunk.files
            .map(file => `\n=== FILE: ${file.path} ===\n${file.content}`)
            .join('\n\n');
    }

    buildSourceReferences(chunkResults: ChunkAnalysisResult[]): SourceReference[] {
        return chunkResults
            .filter(r => r.success && r.summary.trim().length > 0)
            .map(result => ({
                chunkId: result.chunkId,
                files: result.filesAnalyzed,
                summary: result.summary,
                tokenCount: result.tokenCount,
                relevanceScore: result.tokenCount // Use token count as proxy for relevance
            }))
            .sort((a, b) => (b.relevanceScore || 0) - (a.relevanceScore || 0));
    }
}

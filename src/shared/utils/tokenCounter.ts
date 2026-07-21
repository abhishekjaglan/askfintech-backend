/**
 * Token Counter Service
 * Provides accurate token counting and text truncation for LLM context management.
 * OOP singleton pattern — use `tokenCounterService` instance.
 */

import { logger } from './logger.js';

/**
 * Token limits based on model configuration
 * Model: 2M tokens per minute, 128K context window, 16K max completion tokens
 */
export const TOKEN_LIMITS = {
    CONTEXT_WINDOW: 128000,
    MAX_CHUNK_SIZE: 90000,
    RESERVE_FOR_PROCESSING: 20000,  // Adjusted: 2K system + 1K query + 16K response + 1K buffer
    MAX_SUMMARY_PER_CHUNK: 4000,
    MAX_FINAL_RESPONSE: 16000,  // Model max is 16384, using 16000 to be safe
    SYSTEM_PROMPT_RESERVE: 2000,
    USER_QUERY_RESERVE: 1000
} as const;

/**
 * TokenCounterService - OOP wrapper for token counting utilities.
 * Singleton exported as `tokenCounterService`.
 */
export class TokenCounterService {
    private readonly logger = logger;

    /**
     * Estimate token count for text
     * Uses a conservative approximation: 1 token ≈ 3.5 characters
     * This is slightly conservative to avoid exceeding limits
     * 
     * @param text - The text to count tokens for
     * @returns Estimated token count
     */
    public countTokens(text: string): number {
        if (!text || typeof text !== 'string') {
            return 0;
        }
        
        // Conservative estimate: 1 token = 3.5 characters (including overhead)
        const tokens = Math.ceil(text.length / 3.5);
        return tokens;
    }

    /**
     * Estimate tokens for multiple texts
     * 
     * @param texts - Array of text strings
     * @returns Total estimated token count
     */
    public countTokensForTexts(texts: string[]): number {
        if (!texts || !Array.isArray(texts)) {
            return 0;
        }
        
        return texts.reduce((total, text) => total + this.countTokens(text), 0);
    }

    /**
     * Truncate text to fit within token limit
     * 
     * @param text - The text to truncate
     * @param maxTokens - Maximum number of tokens
     * @param addEllipsis - Whether to add "..." at the end
     * @returns Truncated text
     */
    public truncateToTokenLimit(
        text: string,
        maxTokens: number,
        addEllipsis: boolean = true
    ): string {
        if (!text || typeof text !== 'string') {
            return '';
        }
        
        const currentTokens = this.countTokens(text);
        
        if (currentTokens <= maxTokens) {
            return text;
        }
        
        // Calculate approximate character limit
        const maxChars = Math.floor(maxTokens * 3.5);
        
        // Account for ellipsis if needed
        const charsToKeep = addEllipsis ? maxChars - 3 : maxChars;
        
        let truncated = text.substring(0, charsToKeep);
        
        if (addEllipsis) {
            truncated += '...';
        }
        
        this.logger.debug(`Truncated text from ${currentTokens} to ~${maxTokens} tokens`);
        
        return truncated;
    }

    /**
     * Split text into chunks based on token limit
     * Useful for processing large texts in smaller pieces
     * 
     * @param text - The text to split
     * @param chunkSize - Maximum tokens per chunk
     * @param overlap - Number of tokens to overlap between chunks (for context preservation)
     * @returns Array of text chunks
     */
    public splitByTokens(
        text: string,
        chunkSize: number,
        overlap: number = 0
    ): string[] {
        if (!text || typeof text !== 'string') {
            return [];
        }
        
        const totalTokens = this.countTokens(text);
        
        // If text fits in one chunk, return as-is
        if (totalTokens <= chunkSize) {
            return [text];
        }
        
        const chunks: string[] = [];
        const chunkCharSize = Math.floor(chunkSize * 3.5);
        const overlapCharSize = Math.floor(overlap * 3.5);
        
        let startPos = 0;
        
        while (startPos < text.length) {
            const endPos = Math.min(startPos + chunkCharSize, text.length);
            const chunk = text.substring(startPos, endPos);
            chunks.push(chunk);
            
            // Move start position for next chunk (accounting for overlap)
            startPos = endPos - overlapCharSize;
            
            // Prevent infinite loop
            if (startPos >= text.length - overlapCharSize) {
                break;
            }
        }
        
        this.logger.debug(`Split text into ${chunks.length} chunks (${chunkSize} tokens each with ${overlap} token overlap)`);
        
        return chunks;
    }

    /**
     * Check if text fits within token limit
     * 
     * @param text - The text to check
     * @param maxTokens - Maximum allowed tokens
     * @returns True if text fits, false otherwise
     */
    public fitsInTokenLimit(text: string, maxTokens: number): boolean {
        return this.countTokens(text) <= maxTokens;
    }

    /**
     * Calculate remaining tokens in context window
     * 
     * @param usedTokens - Number of tokens already used
     * @param contextWindow - Total context window size (defaults to 128K)
     * @returns Remaining tokens available
     */
    public getRemainingTokens(
        usedTokens: number,
        contextWindow: number = TOKEN_LIMITS.CONTEXT_WINDOW
    ): number {
        return Math.max(0, contextWindow - usedTokens);
    }

    /**
     * Validate that a set of texts fits within the context window
     * 
     * @param texts - Array of texts to validate
     * @param additionalReserve - Additional tokens to reserve (e.g., for response)
     * @returns Object with validation result and details
     */
    public validateContextWindow(
        texts: string[],
        additionalReserve: number = TOKEN_LIMITS.RESERVE_FOR_PROCESSING
    ): { valid: boolean; totalTokens: number; available: number; message: string } {
        const totalTokens = this.countTokensForTexts(texts);
        const available = TOKEN_LIMITS.CONTEXT_WINDOW - additionalReserve;
        const valid = totalTokens <= available;
        
        const message = valid
            ? `Validation passed: ${totalTokens} tokens (${available} available)`
            : `Validation failed: ${totalTokens} tokens exceeds ${available} available`;
        
        return {
            valid,
            totalTokens,
            available,
            message
        };
    }

    /**
     * Format token count for logging/display
     * 
     * @param tokens - Number of tokens
     * @returns Formatted string (e.g., "1.2K tokens", "128K tokens")
     */
    public formatTokenCount(tokens: number): string {
        if (tokens < 1000) {
            return `${tokens} tokens`;
        } else if (tokens < 1000000) {
            return `${(tokens / 1000).toFixed(1)}K tokens`;
        } else {
            return `${(tokens / 1000000).toFixed(2)}M tokens`;
        }
    }

    /**
     * Estimate cost based on token usage (example rates - adjust as needed)
     * 
     * @param inputTokens - Number of input tokens
     * @param outputTokens - Number of output tokens
     * @returns Estimated cost in USD
     */
    public estimateCost(inputTokens: number, outputTokens: number): number {
        // Example rates (adjust based on actual model pricing)
        const INPUT_COST_PER_1K = 0.005;  // $0.005 per 1K input tokens
        const OUTPUT_COST_PER_1K = 0.015; // $0.015 per 1K output tokens
        
        const inputCost = (inputTokens / 1000) * INPUT_COST_PER_1K;
        const outputCost = (outputTokens / 1000) * OUTPUT_COST_PER_1K;
        
        return inputCost + outputCost;
    }
}

// Singleton instance
export const tokenCounterService = new TokenCounterService();

/**
 * Token limits based on model configuration
 * Model: 2M tokens per minute, 128K context window, 16K max completion tokens
 */
export const TOKEN_LIMITS = {
    CONTEXT_WINDOW: 128000,
    MAX_CHUNK_SIZE: 90000,
    RESERVE_FOR_PROCESSING: 20000,  // 2K system + 1K query + 16K response + 1K buffer
    MAX_SUMMARY_PER_CHUNK: 4000,
    MAX_FINAL_RESPONSE: 16000,  // Model max is 16384, using 16000 to be safe
    SYSTEM_PROMPT_RESERVE: 2000,
    USER_QUERY_RESERVE: 1000,
    AVAILABLE_FOR_CHUNKS: 108000  // 128K - 20K reserve
} as const;

/**
 * Estimate token count for text
 * Uses a conservative approximation: 1 token ≈ 3.5 characters
 * This is slightly conservative to avoid exceeding limits
 */
export function countTokens(text: string): number {
    if (!text || typeof text !== 'string') {
        return 0;
    }
    
    // Conservative estimate: 1 token = 3.5 characters (including overhead)
    const tokens = Math.ceil(text.length / 3.5);
    return tokens;
}

//  Estimate tokens for multiple texts

export function countTokensForTexts(texts: string[]): number {
    if (!texts || !Array.isArray(texts)) {
        return 0;
    }
    
    return texts.reduce((total, text) => total + countTokens(text), 0);
}

//  Truncate text to fit within token limit

export function truncateToTokenLimit(
    text: string,
    maxTokens: number,
    addEllipsis: boolean = true
): string {
    if (!text || typeof text !== 'string') {
        return '';
    }
    
    const currentTokens = countTokens(text);
    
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
    
    console.log(`[MCP] Truncated text from ${currentTokens} to ~${maxTokens} tokens`);
    
    return truncated;
}


//  Check if text fits within token limit

export function validateContextWindow(text: string, maxTokens: number): boolean {
    const tokens = countTokens(text);
    return tokens <= maxTokens;
}


//  Format token count for display

export function formatTokenCount(count: number): string {
    if (count >= 1000) {
        return `${(count / 1000).toFixed(1)}K tokens`;
    }
    return `${count.toLocaleString()} tokens`;
}


//  Calculate remaining tokens available

export function calculateRemainingTokens(usedTokens: number, maxTokens: number): number {
    return Math.max(0, maxTokens - usedTokens);
}


//  Validate context window with detailed reporting

export function validateContextWindowDetailed(
    tokenCount: number,
    context: string
): {
    valid: boolean;
    tokenCount: number;
    maxTokens: number;
    remaining: number;
    percentUsed: number;
} {
    const maxTokens = TOKEN_LIMITS.CONTEXT_WINDOW;
    const valid = tokenCount <= maxTokens;
    const remaining = calculateRemainingTokens(tokenCount, maxTokens);
    const percentUsed = (tokenCount / maxTokens) * 100;

    if (!valid) {
        console.warn(
            `[MCP] ⚠️ Context window exceeded for ${context}: ` +
            `${formatTokenCount(tokenCount)} / ${formatTokenCount(maxTokens)} ` +
            `(${percentUsed.toFixed(1)}%)`
        );
    }

    return {
        valid,
        tokenCount,
        maxTokens,
        remaining,
        percentUsed
    };
}

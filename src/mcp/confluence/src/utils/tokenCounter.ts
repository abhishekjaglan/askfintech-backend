import { TOKEN_LIMITS } from "./constants.js";

export class TokenCounter {

    /**
     * Estimate token count for text
     * Uses a conservative approximation: 1 token ≈ 3.5 characters
     * This is slightly conservative to avoid exceeding limits
     */
    public countTokens(text: string): number {
        if (!text || typeof text !== 'string') {
            return 0;
        }
        
        // Conservative estimate: 1 token = 3.5 characters (including overhead)
        const tokens = Math.ceil(text.length / 3.5);
        return tokens;
    }

    //  Estimate tokens for multiple texts

    public countTokensForTexts(texts: string[]): number {
        if (!texts || !Array.isArray(texts)) {
            return 0;
        }
        
        return texts.reduce((total, text) => total + this.countTokens(text), 0);
    }

    //  Truncate text to fit within token limit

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
        
        console.log(`[MCP] Truncated text from ${currentTokens} to ~${maxTokens} tokens`);
        
        return truncated;
    }


    //  Check if text fits within token limit

    public validateContextWindow(text: string, maxTokens: number): boolean {
        const tokens = this.countTokens(text);
        return tokens <= maxTokens;
    }


    //  Format token count for display

    public formatTokenCount(count: number): string {
        if (count >= 1000) {
            return `${(count / 1000).toFixed(1)}K tokens`;
        }
        return `${count.toLocaleString()} tokens`;
    }


    //  Calculate remaining tokens available

    public calculateRemainingTokens(usedTokens: number, maxTokens: number): number {
        return Math.max(0, maxTokens - usedTokens);
    }


    //  Validate context window with detailed reporting

    public validateContextWindowDetailed(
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
        const remaining = this.calculateRemainingTokens(tokenCount, maxTokens);
        const percentUsed = (tokenCount / maxTokens) * 100;

        if (!valid) {
            console.warn(
                `[MCP] ⚠️ Context window exceeded for ${context}: ` +
                `${this.formatTokenCount(tokenCount)} / ${this.formatTokenCount(maxTokens)} ` +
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

}

export const tokenCounter = new TokenCounter();
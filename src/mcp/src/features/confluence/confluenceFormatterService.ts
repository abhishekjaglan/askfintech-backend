/**
 * Confluence Formatter Service
 * Uses LLM to format content into Confluence Storage Format (XHTML + macros)
 * 
 * FLOW:
 * 1. Receive raw content (e.g., GitHub analysis results)
 * 2. Use LLM to format into Confluence storage format
 * 3. Return properly formatted XHTML with Confluence macros
 * 
 * Confluence Storage Format Examples:
 * - Headings: <h1>Title</h1>
 * - Code blocks: <ac:structured-macro ac:name="code"><ac:parameter ac:name="language">javascript</ac:parameter><ac:plain-text-body><![CDATA[code here]]></ac:plain-text-body></ac:structured-macro>
 * - Info panels: <ac:structured-macro ac:name="info"><ac:rich-text-body><p>Info text</p></ac:rich-text-body></ac:structured-macro>
 * - Expand sections: <ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Click to expand</ac:parameter><ac:rich-text-body>...</ac:rich-text-body></ac:structured-macro>
 * - TOC: <ac:structured-macro ac:name="toc"/>
 * - Status macros: <ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Green</ac:parameter><ac:parameter ac:name="title">COMPLETE</ac:parameter></ac:structured-macro>
 */

import { LLMService } from '../../services/llmService.js';
import { countTokens, formatTokenCount, TOKEN_LIMITS } from '../../utils/tokenCounter.js';
import type { 
    ConfluenceFormatOptions, 
    GithubAnalysisForPublishing 
} from './confluenceTypes.js';

export class ConfluenceFormatterService {
    private llmService: LLMService;

    constructor(llmService: LLMService) {
        this.llmService = llmService;
        console.log('[MCP][ConfluenceFormatterService] Initialized');
    }

    // Main Formatting Methods

    // Format GitHub analysis results for Confluence publication
    // This is the primary method for the analyze_and_publish workflow
    async formatGithubAnalysisForConfluence(
        analysisData: GithubAnalysisForPublishing,
        options: ConfluenceFormatOptions = {}
    ): Promise<string> {
        const startTime = Date.now();
        
        try {
            console.log('[MCP][ConfluenceFormatterService] Formatting GitHub analysis for Confluence...');
            
            const {
                includeTableOfContents = true,
                includeMetadataPanel = true,
                includeCodeBlocks = true,
                expandLargeSections = true
            } = options;

            // Build the prompt for LLM
            const systemPrompt = this.buildFormatterSystemPrompt();
            const userPrompt = this.buildGithubAnalysisUserPrompt(analysisData, {
                includeTableOfContents,
                includeMetadataPanel,
                includeCodeBlocks,
                expandLargeSections
            });

            // Validate input size
            const inputTokens = countTokens(systemPrompt) + countTokens(userPrompt);
            console.log(`[MCP][ConfluenceFormatterService] Input tokens: ${formatTokenCount(inputTokens)}`);

            let finalUserPrompt = userPrompt;
            if (inputTokens > TOKEN_LIMITS.MAX_CHUNK_SIZE) {
                console.warn('[MCP][ConfluenceFormatterService] Input too large, truncating analysis content...');
                // Truncate the analysis content if too large
                const truncatedAnalysis = this.truncateAnalysisContent(analysisData);
                finalUserPrompt = this.buildGithubAnalysisUserPrompt(truncatedAnalysis, {
                    includeTableOfContents,
                    includeMetadataPanel,
                    includeCodeBlocks,
                    expandLargeSections
                });
            }

            // Call LLM for formatting
            const formattedContent = await this.llmService.callLLM(
                [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: finalUserPrompt }
                ],
                {
                    temperature: 0.3, // Lower temperature for consistent formatting
                    maxTokens: TOKEN_LIMITS.MAX_FINAL_RESPONSE
                }
            );

            // Clean up the response (remove any markdown code blocks if present)
            const cleanedContent = this.cleanFormattedContent(formattedContent);

            const processingTime = Date.now() - startTime;
            console.log(`[MCP][ConfluenceFormatterService] Formatting complete in ${processingTime}ms`);

            return cleanedContent;

        } catch (error: any) {
            console.error('[MCP][ConfluenceFormatterService] Error formatting content:', error);
            throw new Error(`Failed to format content for Confluence: ${error.message}`);
        }
    }

    /**
     * Convert Confluence Storage Format (XHTML) to readable markdown
     * Uses LLM to intelligently format the content for display
     */
    async formatStorageToReadable(storageContent: string): Promise<string> {
        if (!storageContent) return '';

        try {
            console.log('[MCP][ConfluenceFormatterService] Converting storage format to readable markdown...');
            const startTime = Date.now();

            // Truncate very long content to avoid token limits
            const truncatedContent = storageContent.length > 15000 
                ? storageContent.substring(0, 15000) + '...[content truncated]' 
                : storageContent;

            const systemPrompt = `You are a document formatter. Convert Confluence Storage Format (XHTML with Confluence macros) to clean, readable markdown.

Rules:
1. Preserve the document structure (headings, lists, tables, paragraphs)
2. Convert tables to proper markdown table format with aligned columns
3. Handle Confluence macros intelligently:
   - <ac:structured-macro ac:name="code"> → format as markdown code block with language
   - <ac:structured-macro ac:name="info"> → format as blockquote with ℹ️
   - <ac:structured-macro ac:name="warning"> → format as blockquote with ⚠️
   - <ac:structured-macro ac:name="note"> → format as blockquote with 📝
   - <ac:structured-macro ac:name="expand"> → show the title and content
   - <ac:structured-macro ac:name="toc"> → [Table of Contents]
   - <ac:image> → [Image]
4. Remove all HTML/XML tags but keep the text content
5. Maintain proper spacing and formatting
6. Keep links as markdown links [text](url)
7. Do NOT add any commentary - just output the formatted content`;

            const formattedContent = await this.llmService.callLLM(
                [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: `Convert this Confluence Storage Format to readable markdown:\n\n${truncatedContent}` }
                ],
                {
                    temperature: 0.2,
                    maxTokens: 4000
                }
            );

            const processingTime = Date.now() - startTime;
            console.log(`[MCP][ConfluenceFormatterService] Conversion complete in ${processingTime}ms`);

            return formattedContent.trim();

        } catch (error: any) {
            console.error('[MCP][ConfluenceFormatterService] Error converting storage to readable:', error);
            // Fallback to basic regex stripping
            return this.stripStorageToText(storageContent);
        }
    }

    /**
     * Basic regex-based fallback to strip XHTML to plain text
     * Used when LLM formatting fails
     */
    private stripStorageToText(html: string): string {
        if (!html) return '';
        
        return html
            .replace(/<ac:structured-macro[^>]*ac:name="code"[^>]*>.*?<ac:plain-text-body><!\[CDATA\[(.*?)\]\]><\/ac:plain-text-body>.*?<\/ac:structured-macro>/gs, '\n```\n$1\n```\n')
            .replace(/<ac:structured-macro[^>]*>.*?<\/ac:structured-macro>/gs, '')
            .replace(/<ac:image[^>]*>.*?<\/ac:image>/gs, '[Image]')
            .replace(/<\/p>/gi, '\n\n')
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/h[1-6]>/gi, '\n\n')
            .replace(/<h1[^>]*>/gi, '# ')
            .replace(/<h2[^>]*>/gi, '## ')
            .replace(/<h3[^>]*>/gi, '### ')
            .replace(/<\/li>/gi, '\n')
            .replace(/<li[^>]*>/gi, '- ')
            .replace(/<\/tr>/gi, '\n')
            .replace(/<\/td>/gi, ' | ')
            .replace(/<\/th>/gi, ' | ')
            .replace(/<[^>]+>/g, '')
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/\n{3,}/g, '\n\n')
            .replace(/[ \t]+/g, ' ')
            .trim();
    }

    /**
     * Format generic content for Confluence
     * Can be used for any text content that needs to be converted to storage format
     */
    async formatContentForConfluence(
        content: string,
        title: string,
        options: ConfluenceFormatOptions = {}
    ): Promise<string> {
        try {
            console.log(`[MCP][ConfluenceFormatterService] Formatting content: "${title}"`);

            const systemPrompt = this.buildFormatterSystemPrompt();
            const userPrompt = `Convert the following content into Confluence Storage Format for a page titled "${title}":

${options.includeTableOfContents !== false ? '- Include a table of contents at the top' : ''}
${options.includeMetadataPanel !== false ? '- Include an info panel with metadata if relevant' : ''}
${options.expandLargeSections !== false ? '- Use expand macros for sections longer than 500 characters' : ''}

CONTENT TO FORMAT:
${content}

OUTPUT: Return ONLY the Confluence storage format XML, no explanations.`;

            const formattedContent = await this.llmService.callLLM(
                [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt }
                ],
                {
                    temperature: 0.3,
                    maxTokens: TOKEN_LIMITS.MAX_FINAL_RESPONSE
                }
            );

            return this.cleanFormattedContent(formattedContent);

        } catch (error: any) {
            console.error('[MCP][ConfluenceFormatterService] Error formatting content:', error);
            throw new Error(`Failed to format content: ${error.message}`);
        }
    }

    // ========================================================================
    // Prompt Building Methods
    // ========================================================================

    /**
     * Build the system prompt for Confluence formatting
     */
    private buildFormatterSystemPrompt(): string {
        return `You are an expert at converting technical content into Confluence Storage Format (XHTML with Confluence macros).

CONFLUENCE STORAGE FORMAT RULES:
1. Use valid XHTML - all tags must be properly closed
2. Use Confluence macros for special formatting
3. No markdown - everything must be in storage format

KEY CONFLUENCE MACROS:

TABLE OF CONTENTS:
<ac:structured-macro ac:name="toc">
  <ac:parameter ac:name="maxLevel">3</ac:parameter>
</ac:structured-macro>

CODE BLOCK:
<ac:structured-macro ac:name="code">
  <ac:parameter ac:name="language">javascript</ac:parameter>
  <ac:parameter ac:name="title">Optional Title</ac:parameter>
  <ac:plain-text-body><![CDATA[
    // Your code here
  ]]></ac:plain-text-body>
</ac:structured-macro>

INFO PANEL (blue):
<ac:structured-macro ac:name="info">
  <ac:rich-text-body>
    <p>Information text here</p>
  </ac:rich-text-body>
</ac:structured-macro>

WARNING PANEL (yellow):
<ac:structured-macro ac:name="warning">
  <ac:rich-text-body>
    <p>Warning text here</p>
  </ac:rich-text-body>
</ac:structured-macro>

NOTE PANEL (yellow with icon):
<ac:structured-macro ac:name="note">
  <ac:rich-text-body>
    <p>Note text here</p>
  </ac:rich-text-body>
</ac:structured-macro>

EXPAND SECTION (collapsible):
<ac:structured-macro ac:name="expand">
  <ac:parameter ac:name="title">Click to expand</ac:parameter>
  <ac:rich-text-body>
    <p>Hidden content here</p>
  </ac:rich-text-body>
</ac:structured-macro>

STATUS MACRO (colored badge):
<ac:structured-macro ac:name="status">
  <ac:parameter ac:name="colour">Green</ac:parameter>
  <ac:parameter ac:name="title">COMPLETE</ac:parameter>
</ac:structured-macro>

STANDARD XHTML:
- Headings: <h1>, <h2>, <h3>, etc.
- Paragraphs: <p>text</p>
- Lists: <ul><li>item</li></ul> or <ol><li>item</li></ol>
- Bold: <strong>text</strong>
- Italic: <em>text</em>
- Links: <a href="url">text</a>
- Tables: <table><tbody><tr><th>Header</th></tr><tr><td>Cell</td></tr></tbody></table>

IMPORTANT:
- Output ONLY valid Confluence storage format
- No markdown syntax
- No explanations or comments outside the XML
- Ensure all tags are properly nested and closed`;
    }

    /**
     * Build user prompt for GitHub analysis formatting
     */
    private buildGithubAnalysisUserPrompt(
        analysisData: GithubAnalysisForPublishing,
        options: {
            includeTableOfContents: boolean;
            includeMetadataPanel: boolean;
            includeCodeBlocks: boolean;
            expandLargeSections: boolean;
        }
    ): string {
        const { repository, analysisQuery, analysisResult, filesAnalyzed, processingTimeMs, timestamp } = analysisData;

        return `Convert this GitHub repository analysis into a well-structured Confluence page.

REPOSITORY: ${repository.owner}/${repository.name}
BRANCH: ${repository.branch || 'main'}
ANALYSIS QUERY: "${analysisQuery}"
FILES ANALYZED: ${filesAnalyzed.length} files
PROCESSING TIME: ${processingTimeMs}ms
TIMESTAMP: ${timestamp}

${options.includeTableOfContents ? 'INCLUDE: Table of contents at the top' : ''}
${options.includeMetadataPanel ? 'INCLUDE: Info panel with repository metadata and analysis details' : ''}
${options.includeCodeBlocks ? 'INCLUDE: Code blocks with proper syntax highlighting for any code snippets' : ''}
${options.expandLargeSections ? 'INCLUDE: Use expand sections for detailed file-by-file analysis' : ''}

ANALYSIS RESULT TO FORMAT:
${analysisResult}

FILES ANALYZED:
${filesAnalyzed.slice(0, 20).map(f => `- ${f}`).join('\n')}${filesAnalyzed.length > 20 ? `\n... and ${filesAnalyzed.length - 20} more files` : ''}

STRUCTURE THE PAGE AS:
1. Title section with repository name
2. ${options.includeTableOfContents ? 'Table of contents' : ''}
3. ${options.includeMetadataPanel ? 'Metadata panel with analysis details' : ''}
4. Summary/Overview section
5. Detailed findings organized by topic
6. ${options.includeCodeBlocks ? 'Code examples where relevant' : ''}
7. Recommendations or next steps if mentioned

OUTPUT: Return ONLY the Confluence storage format XML, starting directly with the content (no wrapping).`;
    }

    // Utility Methods

    // Clean up LLM response to ensure valid storage format
    private cleanFormattedContent(content: string): string {
        let cleaned = content.trim();

        // Remove markdown code block wrappers if present
        if (cleaned.startsWith('```xml')) {
            cleaned = cleaned.replace(/^```xml\s*/, '').replace(/\s*```$/, '');
        } else if (cleaned.startsWith('```')) {
            cleaned = cleaned.replace(/^```\w*\s*/, '').replace(/\s*```$/, '');
        }

        // Ensure content doesn't start with XML declaration (Confluence doesn't like it)
        cleaned = cleaned.replace(/^<\?xml[^>]*\?>\s*/, '');

        // Remove any DOCTYPE declarations
        cleaned = cleaned.replace(/<!DOCTYPE[^>]*>\s*/, '');

        return cleaned.trim();
    }

    // Truncate analysis content if too large
    private truncateAnalysisContent(analysisData: GithubAnalysisForPublishing): GithubAnalysisForPublishing {
        const maxResultLength = 10000; // Characters, not tokens
        
        let truncatedResult = analysisData.analysisResult;
        if (truncatedResult.length > maxResultLength) {
            truncatedResult = truncatedResult.substring(0, maxResultLength) + 
                '\n\n[Content truncated due to length. Full analysis available in source.]';
        }

        return {
            ...analysisData,
            analysisResult: truncatedResult,
            filesAnalyzed: analysisData.filesAnalyzed.slice(0, 50) // Limit files list
        };
    }

    //   Create a simple info panel (utility for quick formatting)
    createInfoPanel(content: string): string {
        return `<ac:structured-macro ac:name="info">
  <ac:rich-text-body>
    <p>${this.escapeXml(content)}</p>
  </ac:rich-text-body>
</ac:structured-macro>`;
    }

    //   Create a code block (utility for quick formatting)
    createCodeBlock(code: string, language: string = 'text', title?: string): string {
        return `<ac:structured-macro ac:name="code">
  <ac:parameter ac:name="language">${language}</ac:parameter>
  ${title ? `<ac:parameter ac:name="title">${this.escapeXml(title)}</ac:parameter>` : ''}
  <ac:plain-text-body><![CDATA[${code}]]></ac:plain-text-body>
</ac:structured-macro>`;
    }

    // Escape special XML characters
    private escapeXml(text: string): string {
        return text
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }


    //  Generate a simple fallback page if LLM formatting fails
    generateFallbackPage(
        title: string,
        content: string,
        metadata?: Record<string, string>
    ): string {
        const metadataHtml = metadata 
            ? Object.entries(metadata)
                .map(([key, value]) => `<li><strong>${this.escapeXml(key)}:</strong> ${this.escapeXml(value)}</li>`)
                .join('\n')
            : '';

        return `<h1>${this.escapeXml(title)}</h1>

${metadata ? `<ac:structured-macro ac:name="info">
  <ac:rich-text-body>
    <ul>
      ${metadataHtml}
    </ul>
  </ac:rich-text-body>
</ac:structured-macro>` : ''}

<h2>Content</h2>
<p>${this.escapeXml(content).replace(/\n/g, '</p>\n<p>')}</p>`;
    }
}

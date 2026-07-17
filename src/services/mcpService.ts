import { logger } from '../utils/logger.js';
import { mcpClient } from '../client/mcpClient.js';
import { getChatCompletion } from '../utils/azureOpenAI.js';
import type {
    MCPResponse,
    MCPQueryOptions,
    MCPSourceReference,
    MCPResponseMetadata
} from '../types/mcp.types.js';

export class MCPService {
    private isInitialized: boolean = false;
    private availableTools: any[] = [];

    constructor() {
        this.initialize();
    }

    private async initialize(): Promise<void> {
        try {
            logger.info('🔧 Initializing MCP Service...');
            
            // Connect to MCP server and get available tools
            const tools = await mcpClient.functionDefinitionsFunction();
            this.availableTools = tools || [];
            
            this.isInitialized = true;
            logger.info(`✅ MCP Service initialized with ${this.availableTools.length} tools`);
            logger.info(`Available tools: ${this.availableTools.map(t => t.function.name).join(', ')}`);
            
        } catch (error: any) {
            logger.error('❌ Failed to initialize MCP Service:', error);
            this.isInitialized = false;
            throw new Error(`MCP Service initialization failed: ${error.message}`);
        }
    }

    async processMCPQuery(
        userQuery: string,
        options?: MCPQueryOptions
    ): Promise<MCPResponse> {
        const startTime = Date.now();
        
        try {
            if (!this.isInitialized) {
                await this.initialize();
            }

            logger.info(`📡 Processing MCP query: "${userQuery.substring(0, 100)}..."`);

            // Get available tools from MCP server
            const availableTools = await this.getAvailableTools();
            
            // Convert MCP tools to OpenAI function format
            const openAITools = this.convertMCPToolsToOpenAIFormat(availableTools);

            // Build system prompt with TARGET_SPACES information
            const systemPrompt = this.buildSystemPromptWithSpaces();

            // Build messages array with conversation history
            const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
                { role: 'system', content: systemPrompt }
            ];

            // Add conversation history if provided
            if (options?.conversationHistory && options.conversationHistory.length > 0) {
                messages.push(...options.conversationHistory);
                logger.info(`📚 Including ${options.conversationHistory.length} previous messages for context`);
            }

            // Add current user query
            messages.push({ role: 'user', content: userQuery });

            // Use LLM to determine which tool to use
            logger.info('🤖 Using LLM to determine appropriate MCP tool...');
            const llmResponse = await getChatCompletion(
                messages,
                {
                    temperature: 0.3, // Lower temperature for more deterministic tool selection
                    tools: openAITools,
                    tool_choice: 'auto'
                }
            ) as any;

            // Check if LLM wants to call a tool
            const message = llmResponse.choices[0].message;
            
            // If no tool call, return conversational response
            if (!message.tool_calls || message.tool_calls.length === 0) {
                const conversationalAnswer = message.content || 'I understand your question, but I need more specific information to help you. You can ask me to:\n\n- Analyze a GitHub repository (e.g., "Analyze the fin-rag-be repository")\n- Read a Confluence page\n- List pages in a Confluence space\n- Create or update Confluence pages\n- Analyze and publish repository documentation to Confluence';
                
                const processingTimeMs = Date.now() - startTime;
                
                logger.info(`💬 Returning conversational response (no tool call)`);
                logger.info(`   Answer length: ${conversationalAnswer.length} chars`);

                const response: MCPResponse = {
                    answer: conversationalAnswer,
                    sources: [],
                    processingTimeMs: processingTimeMs,
                    chunksProcessed: 0,
                    metadata: {
                        toolName: 'none',
                        totalChunks: 0,
                        successfulChunks: 0,
                        failedChunks: 0,
                        totalTokensProcessed: 0,
                        parallelProcessingTime: 0,
                        aggregationTime: 0
                    }
                };

                return response;
            }

            // Get the first tool call
            const toolCall = message.tool_calls[0];
            const toolName = toolCall.function.name;
            const toolParams = JSON.parse(toolCall.function.arguments);

            logger.info(`🔧 LLM selected tool: ${toolName}`);
            logger.info(`📝 Tool parameters: ${JSON.stringify(toolParams, null, 2)}`);

            // Add additional options if provided
            if (options?.temperature !== undefined) toolParams.temperature = options.temperature;
            if (options?.maxTokensPerChunk !== undefined) toolParams.maxTokensPerChunk = options.maxTokensPerChunk;
            if (options?.excludePatterns !== undefined) toolParams.excludePatterns = options.excludePatterns;

            // Execute the selected tool
            logger.info(`🔧 Executing MCP tool: ${toolName}`);
            const mcpServerResponse = await this.executeToolCall(toolName, toolParams);

            // Validate response
            if (!mcpServerResponse) {
                logger.error(`MCP tool returned no data`);
                throw new Error(`MCP tool execution failed: No data returned from MCP server.`);
            }

            // Transform response to standard format
            const transformedResponse = this.transformToStandardFormat(toolName, mcpServerResponse);

            const processingTimeMs = Date.now() - startTime;

            logger.info(`✅ MCP query processed successfully in ${processingTimeMs}ms`);
            logger.info(`   Tool used: ${toolName}`);
            logger.info(`   Answer length: ${transformedResponse.answer.length} chars`);

            // Format response to match MCPResponse interface
            const response: MCPResponse = {
                answer: transformedResponse.answer,
                sources: transformedResponse.sources || [],
                processingTimeMs: processingTimeMs,
                chunksProcessed: transformedResponse.chunksProcessed || 0,
                metadata: {
                    toolName: toolName,
                    repository: transformedResponse.repository,
                    branch: transformedResponse.branch,
                    totalChunks: transformedResponse.totalChunks || 0,
                    successfulChunks: transformedResponse.successfulChunks || 0,
                    failedChunks: transformedResponse.failedChunks || 0,
                    totalTokensProcessed: transformedResponse.totalTokensProcessed || 0,
                    parallelProcessingTime: transformedResponse.parallelProcessingTime || 0,
                    aggregationTime: 0
                }
            };

            return response;

        } catch (error: any) {
            logger.error('❌ Error in processMCPQuery:', error);
            throw new Error(`MCP query processing failed: ${error.message}`);
        }
    }

    private async executeToolCall(
        toolName: string,
        params: Record<string, any>
    ): Promise<any> {
        try {
            logger.info(`🔧 Calling MCP tool: ${toolName} with params: ${JSON.stringify(params, null, 2)}`);

            // Use extended timeout for LLM-heavy operations (5 minutes)
            const result = await mcpClient.client.callTool(
                {
                    name: toolName,
                    arguments: params
                },
                undefined,
                { timeout: 300000 } // 5 minutes timeout
            );

            // Parse the response
            const content = result.content as any;
            logger.info(`📦 MCP Response Content Type: ${Array.isArray(content) ? 'array' : typeof content}`);
            logger.info(`📦 MCP Response Content Length: ${content?.length || 0}`);
            
            if (content && Array.isArray(content) && content.length > 0) {
                const responseText = content[0].type === 'text' 
                    ? content[0].text 
                    : JSON.stringify(content[0]);
                
                logger.info(`📄 Raw MCP Response (first 500 chars): ${responseText.substring(0, 500)}`);
                
                const parsedResponse = JSON.parse(responseText);
                logger.info(`✅ Tool executed successfully`);
                logger.info(`📊 Parsed response keys: ${Object.keys(parsedResponse).join(', ')}`);
                
                return parsedResponse;
            }

            logger.error(`❌ Invalid MCP response structure:`, JSON.stringify(result, null, 2));
            throw new Error('No content returned from MCP tool');

        } catch (error: any) {
            logger.error(`❌ Error executing MCP tool ${toolName}:`, error);
            throw new Error(`Tool execution failed: ${error.message}`);
        }
    }

    async getAvailableTools(): Promise<any[]> {
        if (!this.isInitialized) {
            await this.initialize();
        }
        return this.availableTools;
    }

    /**
     * Transform any MCP tool response to standard format with answer field
     * MCP tools return pre-formatted content, this method structures it for the frontend
     */
    private transformToStandardFormat(toolName: string, response: any): any {
        // If response already has answer field (e.g., get_repository_code), return as-is
        if (response.answer) {
            return {
                answer: response.answer,
                sources: response.sources || [],
                repository: response.repository,
                branch: response.branch,
                chunksProcessed: response.metadata?.successfulChunks || 0,
                totalChunks: response.metadata?.totalChunks || 0,
                successfulChunks: response.metadata?.successfulChunks || 0,
                failedChunks: response.metadata?.failedChunks || 0,
                totalTokensProcessed: response.metadata?.totalTokensProcessed || 0,
                parallelProcessingTime: response.metadata?.processingTimeMs || 0
            };
        }

        // Handle error responses
        if (response.success === false && response.error) {
            return {
                answer: `Error: ${response.error}`,
                sources: [],
                chunksProcessed: 0,
                totalChunks: 0,
                successfulChunks: 0,
                failedChunks: 1,
                totalTokensProcessed: 0,
                parallelProcessingTime: 0
            };
        }

        // For Confluence and other tools, generate answer from structured data
        let answer = '';
        const sources: MCPSourceReference[] = [];

        if (toolName === 'confluence_list_pages') {
            const space = response.space || {};
            const pages = response.pages || [];
            answer = `Found ${response.totalPages || 0} page(s) in Confluence space **${space.name || 'Unknown'}** (${space.key || 'N/A'}):\n\n`;
            
            pages.forEach((page: any, index: number) => {
                answer += `${index + 1}. **${page.title}**\n`;
                answer += `   - Page ID: ${page.id}\n`;
                answer += `   - Status: ${page.status}\n\n`;
                
                const baseUrl = process.env.CONFLUENCE_BASE_URL || '';
                sources.push({
                    title: page.title,
                    url: `${baseUrl}/pages/${page.id}`,
                    snippet: `Page ID: ${page.id}`,
                    score: 1.0
                });
            });
            
            if (response.hasMore) {
                answer += `\n*Note: More pages are available. Use the limit parameter to retrieve more.*`;
            }
        } else if (toolName === 'confluence_read_page') {
            // MCP now returns pre-formatted content in formattedContent field
            const page = response.page || response;
            const pageTitle = page.title || 'Untitled';
            const pageId = page.id || 'N/A';
            const pageStatus = page.status || 'unknown';
            
            answer = `# ${pageTitle}\n\n`;
            answer += `**Page ID:** ${pageId}\n`;
            answer += `**Status:** ${pageStatus}\n`;
            answer += `**URL:** ${response.webUrl || 'N/A'}\n\n`;
            
            // Use pre-formatted content from MCP (already converted from XHTML to markdown)
            if (response.formattedContent) {
                answer += `## Content\n\n${response.formattedContent}`;
            }
            
            const baseUrl = process.env.CONFLUENCE_BASE_URL || '';
            sources.push({
                title: pageTitle,
                url: response.webUrl || `${baseUrl}/pages/${pageId}`,
                snippet: response.formattedContent?.substring(0, 200) || '',
                score: 1.0
            });
        } else if (toolName === 'confluence_create_page' || toolName === 'confluence_update_page') {
            // Response structure: { success, page: { id, title, spaceId, status, version }, webUrl, message }
            const page = response.page || {};
            const action = toolName === 'confluence_create_page' ? 'created' : 'updated';
            answer = `Successfully ${action} Confluence page!\n\n`;
            answer += `**Title:** ${page.title || 'N/A'}\n`;
            answer += `**Page ID:** ${page.id || 'N/A'}\n`;
            answer += `**Space ID:** ${page.spaceId || 'N/A'}\n`;
            answer += `**Status:** ${page.status || 'N/A'}\n`;
            answer += `**Version:** ${page.version?.number || 1}\n`;
            answer += `**URL:** ${response.webUrl || 'N/A'}\n`;
            
            if (response.message) {
                answer += `\n${response.message}`;
            }
            
            sources.push({
                title: page.title || 'Confluence Page',
                url: response.webUrl || '',
                snippet: `Page ${action} successfully`,
                score: 1.0
            });
        } else if (toolName === 'analyze_and_publish_to_confluence') {
            // Response structure: { success, analysis: { repository, query, filesAnalyzed, processingTimeMs }, 
            //                       confluence: { pageId, title, spaceKey, version, action }, webUrl, totalProcessingTimeMs }
            const analysis = response.analysis || {};
            const confluence = response.confluence || {};
            const repo = analysis.repository || {};
            
            answer = `Successfully analyzed repository and published to Confluence!\n\n`;
            answer += `## Repository Analysis\n`;
            answer += `**Repository:** ${repo.owner}/${repo.name}\n`;
            answer += `**Branch:** ${repo.branch || 'main'}\n`;
            answer += `**Query:** ${analysis.query || 'N/A'}\n`;
            answer += `**Files Analyzed:** ${analysis.filesAnalyzed || 0}\n`;
            answer += `**Analysis Time:** ${analysis.processingTimeMs || 0}ms\n\n`;
            
            answer += `## Confluence Page\n`;
            answer += `**Title:** ${confluence.title || 'N/A'}\n`;
            answer += `**Page ID:** ${confluence.pageId || 'N/A'}\n`;
            answer += `**Space:** ${confluence.spaceKey || 'N/A'}\n`;
            answer += `**Action:** ${confluence.action || 'created'}\n`;
            answer += `**Version:** ${confluence.version || 1}\n`;
            answer += `**URL:** ${response.webUrl || 'N/A'}\n\n`;
            answer += `**Total Processing Time:** ${response.totalProcessingTimeMs || 0}ms`;
            
            sources.push({
                title: confluence.title || 'Analysis Report',
                url: response.webUrl || '',
                snippet: `Repository analysis published to Confluence`,
                score: 1.0
            });
        } else {
            // Generic fallback: JSON stringify the response
            answer = `Tool **${toolName}** executed successfully.\n\n**Response:**\n\`\`\`json\n${JSON.stringify(response, null, 2)}\n\`\`\``;
        }

        return {
            answer,
            sources,
            chunksProcessed: 1,
            totalChunks: 1,
            successfulChunks: 1,
            failedChunks: 0,
            totalTokensProcessed: 0,
            parallelProcessingTime: 0
        };
    }

    /**
     * Convert MCP tool definitions to OpenAI function calling format
     */
    private convertMCPToolsToOpenAIFormat(mcpTools: any[]): any[] {
        return mcpTools.map(tool => ({
            type: 'function' as const,
            function: {
                name: tool.function.name,
                description: tool.function.description,
                parameters: tool.function.parameters
            }
        }));
    }

    /**
     * Build system prompt with Confluence space mapping information
     */
    private buildSystemPromptWithSpaces(): string {
        return `You are an AI assistant that helps users interact with GitHub repositories and Confluence documentation.

You have access to the following tools:
1. **get_repository_code** - Analyze GitHub repositories and answer questions about code
2. **confluence_read_page** - Read a specific Confluence page by ID
3. **confluence_list_pages** - List all pages in a Confluence space
4. **confluence_create_page** - Create a new page in a Confluence space
5. **confluence_update_page** - Update an existing Confluence page
6. **analyze_and_publish_to_confluence** - Analyze a GitHub repository and publish results to Confluence

**Available Confluence Spaces:**
When working with Confluence, you MUST use these exact space keys in your tool calls:
- **GL PFA Team** → spaceKey: "~712020058d27bbe809426096aa5af2d0deb47a"
- **NCR Secure SDLC** → spaceKey: "NCRSecureSDLC"
- **Cloud Platform Services** → spaceKey: "CLOUDPLATFORMSERVICES"
- **GAssist** → spaceKey: "GAssist"
- **Enterprise Architecture** → spaceKey: "EA"
- **CTD Enterprise Architecture** → spaceKey: "CTDEA"

**Instructions:**
- For general questions, informational queries, or greetings, respond conversationally WITHOUT calling any tool
- Examples of conversational queries: "What tools do you have?", "Hello", "How can you help me?", "What can you do?"
- ONLY call a tool when the user explicitly requests an action (analyze, read, create, update, list, publish)
- When a tool is needed, you MUST extract ALL required parameters from the user's query
- When calling confluence_list_pages or any Confluence tool:
  * ALWAYS include the spaceKey parameter
  * Map the user's friendly space name to the exact spaceKey from the list above
  * Example: If user says "GL PFA Team" → use spaceKey: "~712020058d27bbe809426096aa5af2d0deb47a"
  * Example: If user says "EPM GL FPA" or mentions GL/FPA → use spaceKey: "~712020058d27bbe809426096aa5af2d0deb47a"
- If the user doesn't specify a space but requests a Confluence operation, ask them which space to use
- If critical information is missing for a tool call, ask the user for clarification instead of calling the tool with incomplete parameters`;
    }
}

export const mcpService = new MCPService();

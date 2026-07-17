import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { 
    CallToolRequestSchema, 
    ListToolsRequestSchema, 
    McpError, 
    ErrorCode 
} from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { GitHubApiService } from "../features/github/githubApiService.js";
import { GithubAnalysisService } from "../features/github/githubAnalysisService.js";
import { LLMService } from "../services/llmService.js";
import { ConfluenceApiService } from "../features/confluence/confluenceApiService.js";
import { ConfluenceFormatterService } from "../features/confluence/confluenceFormatterService.js";
import { ConfluenceAnalysisService } from "../features/confluence/confluenceAnalysisService.js";
import type {
    ReadPageInput,
    ListPagesInput,
    CreatePageInput,
    UpdatePageInput,
    AnalyzeAndPublishInput
} from "../features/confluence/confluenceTypes.js";

export class githubServer {
    private server: Server;
    private readonly githubApiService: GitHubApiService;
    private readonly llmService: LLMService;
    private readonly githubAnalysisService: GithubAnalysisService;
    private readonly confluenceApiService: ConfluenceApiService;
    private readonly confluenceFormatterService: ConfluenceFormatterService;
    private readonly confluenceAnalysisService: ConfluenceAnalysisService;

    constructor() {
        // Initialize services
        this.githubApiService = new GitHubApiService();
        this.llmService = new LLMService();
        this.githubAnalysisService = new GithubAnalysisService(this.githubApiService, this.llmService);
        this.confluenceApiService = new ConfluenceApiService();
        this.confluenceFormatterService = new ConfluenceFormatterService(this.llmService);
        this.confluenceAnalysisService = new ConfluenceAnalysisService(
            this.confluenceApiService,
            this.confluenceFormatterService,
            this.githubAnalysisService
        );

        this.server = new Server(
            {
                name: "GitHub & Confluence Server",
                description: "Server for GitHub API integration with AI-powered code analysis and Confluence documentation management",
                version: "2.1.0",
            },
            {
                capabilities: {
                tools: {},
                },
            },
        );

        this.setupToolHandlers();
        this.server.onerror = (error) => {
            console.error("[MCP Server] Error:", error);
        };

        process.on("SIGINT", async () => {
            console.log("[MCP Server] SIGINT received, shutting down...");
            await this.server.close();
            process.exit(0);
        });
    }

    private setupToolHandlers() {
        this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
                // github tools
                {
                    name: "get_repository_code",
                    description: "Analyze GitHub repository code and return AI-generated insights, summaries, and answers to specific questions about the codebase. Performs comprehensive code analysis using LLM.",
                    inputSchema: {
                        type: "object",
                        properties: {
                            repositoryName: {
                                type: "string",
                                description: "Name of the GitHub repository to analyze"
                            },
                            query: {
                                type: "string",
                                description: "The user's question or analysis request about the repository"
                            },
                            branch: {
                                type: "string",
                                description: "Branch name to analyze (defaults to 'main')"
                            },
                            temperature: {
                                type: "number",
                                description: "LLM temperature for analysis (0.0-1.0, defaults to 0.7)"
                            },
                            maxTokensPerChunk: {
                                type: "number",
                                description: "Maximum tokens per chunk (defaults to 108000)"
                            },
                            excludePatterns: {
                                type: "array",
                                items: { type: "string" },
                                description: "File patterns to exclude from analysis (e.g., 'node_modules', 'dist')"
                            }
                        },
                        required: ["repositoryName", "query"],
                        additionalProperties: false
                    }
                },
                // Confluence Tools
                {
                    name: "confluence_read_page",
                    description: "Read a Confluence page by ID. Returns the page title, content (in storage or view format), version info, and metadata.",
                    inputSchema: {
                        type: "object",
                        properties: {
                            pageId: {
                                type: "string",
                                description: "The numeric ID of the Confluence page to read"
                            },
                            bodyFormat: {
                                type: "string",
                                enum: ["storage", "view"],
                                description: "Format for page content: 'storage' (raw XML) or 'view' (rendered HTML). Defaults to 'storage'"
                            }
                        },
                        required: ["pageId"],
                        additionalProperties: false
                    }
                },
                {
                    name: "confluence_list_pages",
                    description: "List all pages in a Confluence space. Returns page IDs, titles, and optional content. Supports pagination. Available spaces: GL PFA Team (~712020058d27bbe809426096aa5af2d0deb47a), NCR Secure SDLC (NCRSecureSDLC), Cloud Platform Services (CLOUDPLATFORMSERVICES), GAssist, Enterprise Architecture (EA), CTD Enterprise Architecture (CTDEA).",
                    inputSchema: {
                        type: "object",
                        properties: {
                            spaceKey: {
                                type: "string",
                                description: "The space key. Available keys: '~712020058d27bbe809426096aa5af2d0deb47a' (GL PFA Team), 'NCRSecureSDLC' (NCR Secure SDLC), 'CLOUDPLATFORMSERVICES' (Cloud Platform Services), 'GAssist', 'EA' (Enterprise Architecture), 'CTDEA' (CTD Enterprise Architecture). Will be resolved to space ID automatically."
                            },
                            limit: {
                                type: "number",
                                description: "Maximum number of pages to return (1-250, defaults to 25)"
                            },
                            depth: {
                                type: "string",
                                enum: ["root", "all"],
                                description: "Page depth: 'root' for top-level only, 'all' for all pages (default)"
                            },
                            includeContent: {
                                type: "boolean",
                                description: "Whether to include page content in response (defaults to false)"
                            }
                        },
                        required: ["spaceKey"],
                        additionalProperties: false
                    }
                },
                {
                    name: "confluence_create_page",
                    description: "Create a new page in a Confluence space. Content should be in plain text or markdown - it will be automatically formatted to Confluence storage format using AI. Available spaces: GL PFA Team (~712020058d27bbe809426096aa5af2d0deb47a), NCR Secure SDLC (NCRSecureSDLC), Cloud Platform Services (CLOUDPLATFORMSERVICES), GAssist, Enterprise Architecture (EA), CTD Enterprise Architecture (CTDEA).",
                    inputSchema: {
                        type: "object",
                        properties: {
                            spaceKey: {
                                type: "string",
                                description: "The space key where the page will be created. Available keys: '~712020058d27bbe809426096aa5af2d0deb47a' (GL PFA Team), 'NCRSecureSDLC' (NCR Secure SDLC), 'CLOUDPLATFORMSERVICES' (Cloud Platform Services), 'GAssist', 'EA' (Enterprise Architecture), 'CTDEA' (CTD Enterprise Architecture)."
                            },
                            title: {
                                type: "string",
                                description: "Title of the new page"
                            },
                            content: {
                                type: "string",
                                description: "Page content in plain text or markdown. Will be formatted to Confluence storage format."
                            },
                            parentPageId: {
                                type: "string",
                                description: "Optional parent page ID to create as child page"
                            },
                            formatWithAI: {
                                type: "boolean",
                                description: "Whether to use AI to format content to Confluence storage format (defaults to true)"
                            }
                        },
                        required: ["spaceKey", "title", "content"],
                        additionalProperties: false
                    }
                },
                {
                    name: "confluence_update_page",
                    description: "Update an existing Confluence page. Automatically handles version incrementing. Content will be formatted using AI if not already in storage format.",
                    inputSchema: {
                        type: "object",
                        properties: {
                            pageId: {
                                type: "string",
                                description: "The ID of the page to update"
                            },
                            content: {
                                type: "string",
                                description: "New page content. Will be formatted to Confluence storage format if formatWithAI is true."
                            },
                            title: {
                                type: "string",
                                description: "Optional new title for the page"
                            },
                            versionMessage: {
                                type: "string",
                                description: "Optional version comment describing the changes"
                            },
                            formatWithAI: {
                                type: "boolean",
                                description: "Whether to use AI to format content (defaults to true)"
                            },
                            appendMode: {
                                type: "boolean",
                                description: "If true, appends content to existing page instead of replacing (defaults to false)"
                            }
                        },
                        required: ["pageId", "content"],
                        additionalProperties: false
                    }
                },
                {
                    name: "analyze_and_publish_to_confluence",
                    description: "Combined workflow: Analyze a GitHub repository and publish the analysis results to Confluence. Creates a new page or updates an existing one with AI-formatted documentation. Available spaces: GL PFA Team (~712020058d27bbe809426096aa5af2d0deb47a), NCR Secure SDLC (NCRSecureSDLC), Cloud Platform Services (CLOUDPLATFORMSERVICES), GAssist, Enterprise Architecture (EA), CTD Enterprise Architecture (CTDEA).",
                    inputSchema: {
                        type: "object",
                        properties: {
                            repositoryName: {
                                type: "string",
                                description: "Name of the GitHub repository to analyze"
                            },
                            analysisQuery: {
                                type: "string",
                                description: "The analysis question or request (e.g., 'Document the API endpoints', 'Explain the architecture')"
                            },
                            spaceKey: {
                                type: "string",
                                description: "Confluence space key where the page will be created/updated. Available keys: '~712020058d27bbe809426096aa5af2d0deb47a' (GL PFA Team), 'NCRSecureSDLC' (NCR Secure SDLC), 'CLOUDPLATFORMSERVICES' (Cloud Platform Services), 'GAssist', 'EA' (Enterprise Architecture), 'CTDEA' (CTD Enterprise Architecture)."
                            },
                            pageTitle: {
                                type: "string",
                                description: "Title for the Confluence page"
                            },
                            existingPageId: {
                                type: "string",
                                description: "Optional: If provided, updates this page instead of creating new"
                            },
                            parentPageId: {
                                type: "string",
                                description: "Optional: Parent page ID for new page hierarchy"
                            },
                            branch: {
                                type: "string",
                                description: "GitHub branch to analyze (defaults to 'main')"
                            },
                            includeTableOfContents: {
                                type: "boolean",
                                description: "Include table of contents in the page (defaults to true)"
                            },
                            includeMetadataPanel: {
                                type: "boolean",
                                description: "Include metadata info panel (defaults to true)"
                            }
                        },
                        required: ["repositoryName", "analysisQuery", "spaceKey", "pageTitle"],
                        additionalProperties: false
                    }
                }
            ]
        }));

        this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
            try {
                const args = request.params.arguments as Record<string, any>;
                
                switch (request.params.name) {
                    case "get_repository_code": {
                        // Validate required parameters
                        if (!args.repositoryName) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameter: repositoryName"
                            );
                        }
                        
                        if (!args.query) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameter: query"
                            );
                        }

                        console.log(`[MCP Server] Analyzing repository: ${args.repositoryName}`);
                        console.log(`[MCP Server] Query: ${args.query}`);

                        // Orchestrate full analysis pipeline
                        const analyzedResponse = await this.githubAnalysisService.analyzeRepository(
                            args.repositoryName,
                            args.query,
                            {
                                branch: args.branch,
                                temperature: args.temperature,
                                maxTokensPerChunk: args.maxTokensPerChunk,
                                excludePatterns: args.excludePatterns
                            }
                        );

                        console.log(`[MCP Server] Analysis complete for ${args.repositoryName}`);

                        // Return complete analyzed response
                        return {
                            content: [
                                { 
                                    type: "text", 
                                    text: JSON.stringify(analyzedResponse, null, 2) 
                                }
                            ]
                        };
                    }
                    // Confluence Tool Handlers
                    case "confluence_read_page": {
                        const input = args as ReadPageInput;
                        
                        if (!input.pageId) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameter: pageId"
                            );
                        }

                        console.log(`[MCP Server] Reading Confluence page: ${input.pageId}`);

                        const readResponse = await this.confluenceAnalysisService.readPage(input);

                        return {
                            content: [
                                { type: "text", text: JSON.stringify(readResponse, null, 2) }
                            ]
                        };
                    }

                    case "confluence_list_pages": {
                        try {
                            const input = args as ListPagesInput;
                            
                            if (!input.spaceKey) {
                                throw new McpError(
                                    ErrorCode.InvalidRequest,
                                    "Missing required parameter: spaceKey"
                                );
                            }

                            console.log(`[MCP Server] Listing pages in space: ${input.spaceKey}`);
                            console.log(`[MCP Server] Input parameters:`, JSON.stringify(input, null, 2));

                            const listResponse = await this.confluenceAnalysisService.listPages(input);
                            
                            console.log(`[MCP Server] List pages response:`, JSON.stringify(listResponse, null, 2));

                            return {
                                content: [
                                    { type: "text", text: JSON.stringify(listResponse, null, 2) }
                                ]
                            };
                        } catch (error: any) {
                            console.error(`[MCP Server] Error in confluence_list_pages:`, error);
                            console.error(`[MCP Server] Error details:`, {
                                message: error.message,
                                stack: error.stack,
                                response: error.response?.data
                            });
                            throw error;
                        }
                    }

                    case "confluence_create_page": {
                        const input = args as CreatePageInput;
                        
                        if (!input.spaceKey || !input.title || !input.content) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: spaceKey, title, and content are required"
                            );
                        }

                        console.log(`[MCP Server] Creating page "${input.title}" in space: ${input.spaceKey}`);

                        const createResponse = await this.confluenceAnalysisService.createPage(input);

                        return {
                            content: [
                                { type: "text", text: JSON.stringify(createResponse, null, 2) }
                            ]
                        };
                    }

                    case "confluence_update_page": {
                        const input = args as UpdatePageInput;
                        
                        if (!input.pageId || !input.content) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: pageId and content are required"
                            );
                        }

                        console.log(`[MCP Server] Updating page: ${input.pageId}`);

                        const updateResponse = await this.confluenceAnalysisService.updatePage(input);

                        return {
                            content: [
                                { type: "text", text: JSON.stringify(updateResponse, null, 2) }
                            ]
                        };
                    }

                    case "analyze_and_publish_to_confluence": {
                        const input = args as AnalyzeAndPublishInput;
                        
                        if (!input.repositoryName || !input.analysisQuery || !input.spaceKey || !input.pageTitle) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: repositoryName, analysisQuery, spaceKey, and pageTitle are required"
                            );
                        }

                        console.log(`[MCP Server] Analyze & Publish workflow started`);
                        console.log(`[MCP Server] Repository: ${input.repositoryName}`);
                        console.log(`[MCP Server] Query: ${input.analysisQuery}`);
                        console.log(`[MCP Server] Target space: ${input.spaceKey}`);

                        const publishResponse = await this.confluenceAnalysisService.analyzeAndPublish(input);

                        return {
                            content: [
                                { type: "text", text: JSON.stringify(publishResponse, null, 2) }
                            ]
                        };
                    }
                    
                    default:
                        throw new McpError(
                            ErrorCode.MethodNotFound,
                            `Unknown tool: ${request.params.name}`
                        );
                }
            } catch (error) {
                if (error instanceof McpError) {
                    throw error;
                }
                
                console.error("[MCP Server] Tool execution error:", error);
                
                throw new McpError(
                    ErrorCode.InternalError,
                    error instanceof Error ? error.message : "Unknown error occurred"
                );
            }
        });
    }

    async run() {
        const transport = new StdioServerTransport();
        await this.server.connect(transport);
        console.log("[MCP Server] ✅ GitHub & Confluence MCP server connected and ready");
    }
}
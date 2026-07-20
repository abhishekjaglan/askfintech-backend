import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
    McpError,
    ErrorCode
} from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfluenceSearchService } from "../services/service.js";
import type { SearchConfluenceInput } from "../types/types.js";

export class RAGServer {
    private server: Server;
    private readonly confluenceSearchService: ConfluenceSearchService;

    constructor() {
        this.confluenceSearchService = new ConfluenceSearchService();

        this.server = new Server(
            {
                name: "RAG Server",
                description: "MCP server for RAG-powered Confluence search",
                version: "1.0.0",
            },
            { capabilities: { tools: {} } }
        );

        this.setupToolHandlers();
        this.server.onerror = (error) => console.error("[RAG MCP] Error:", error);
        process.on("SIGINT", async () => { await this.server.close(); process.exit(0); });
    }

    private setupToolHandlers() {
        this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
                {
                    name: "search_confluence",
                    description: `Search indexed Confluence documentation using hybrid search (full-text + semantic reranking + vector KNN) and generate an AI-synthesized answer from the retrieved pages.

Use this tool when the user asks questions about internal documentation, processes, architecture, runbooks, or any knowledge that lives in Confluence.

Returns a natural language answer synthesized from the most relevant pages, along with source references (page titles, URLs, spaces, authors).`,
                    inputSchema: {
                        type: "object",
                        properties: {
                            query: {
                                type: "string",
                                description: "The user's question or search query about Confluence documentation"
                            },
                            top: {
                                type: "number",
                                description: "Maximum number of documents to retrieve for context (defaults to 15)"
                            },
                            filter: {
                                type: "string",
                                description: "Optional OData filter for Azure AI Search (e.g., \"spaceKey eq 'EA'\" to search only Enterprise Architecture space)"
                            },
                            temperature: {
                                type: "number",
                                description: "LLM temperature for answer generation (0.0-1.0, defaults to 0.7)"
                            },
                            maxTokens: {
                                type: "number",
                                description: "Maximum tokens for the generated answer"
                            }
                        },
                        required: ["query"],
                        additionalProperties: false
                    }
                }
            ]
        }));

        this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
            try {
                const args = request.params.arguments as Record<string, any>;

                switch (request.params.name) {
                    case "search_confluence": {
                        if (!args.query) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: query");
                        }
                        const response = await this.confluenceSearchService.search(args as SearchConfluenceInput);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    default:
                        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`);
                }
            } catch (error) {
                if (error instanceof McpError) throw error;
                console.error("[RAG MCP] Tool execution error:", error);
                throw new McpError(ErrorCode.InternalError, error instanceof Error ? error.message : "Unknown error");
            }
        });
    }

    async run() {
        const transport = new StdioServerTransport();
        await this.server.connect(transport);
        console.log("[RAG MCP] Server connected and ready");
    }
}
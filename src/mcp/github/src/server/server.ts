

// import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { 
    CallToolRequestSchema, 
    ListToolsRequestSchema, 
    McpError, 
    ErrorCode 
} from "@modelcontextprotocol/sdk/types.js";
import { service, type Service } from "../services/service.js";

declare const process: {
    on(event: "SIGINT", listener: () => void | Promise<void>): void;
    exit(code?: number): never;
};

export class GithubServer {
    private server: Server;
    private githubService: Service;

    constructor() {
        this.server = new Server(
            {
                name: "Github MCP Server",
                description: "A MCP server for Github integration",
                version: "1.0.0",
            },
            {
                capabilities: {
                    tools: {},
                }
            }
        );

        this.githubService = service;
        this.setupToolHanlder();
        
        this.server.onerror = (error) => {
            console.error("[Github MCP Server] Error in MCP Server:", error);
        };

        process.on("SIGINT", async () => {
            console.log("[Github MCP Server] Shutting down MCP Server...");
            await this.server.close();
            process.exit(0);
        })
    }

    private setupToolHanlder(){
        this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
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
            ]
        }) );

        this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
            try {
                const args = request.params.arguments as Record<string, any>;

                switch (request.params.name) {
                    case "get_repository_code": {
                        if(!args.repositoryName || !args.query){
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: repositoryName and query are required."
                            );
                        }

                        console.log(`[Github Server] Analyzing repository: ${args.repositoryName}`);
                        console.log(`[Github Server] Query: ${args.query}`);

                        //call the service function
                        const analyzedResponse = await this.githubService.analyzeRepository(
                            args.repositoryName,
                            args.query,
                            {
                                branch: args.branch || "main",
                                temperature: args.temperature,
                                maxTokensPerChunk: args.maxTokensPerChunk,
                                excludePatterns: args.excludePatterns
                            }
                        );
                        return {
                            content: [
                                {
                                    type: "text",
                                    text: JSON.stringify(analyzedResponse, null, 2)
                                }
                            ]
                        };
                    }
                    default: {
                        throw new McpError(
                            ErrorCode.InvalidRequest,
                            `Unknown Tool: ${request.params.name}`
                        )
                    }
                }
            } catch (error) {
                if (error instanceof McpError) {
                    throw error;
                }
                console.error("[Github MCP Server] Tool execution error:", error);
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
        console.log("[Github MCP Server] Server is running and ready to receive requests.");
    }
}

export const githubServer = new GithubServer();
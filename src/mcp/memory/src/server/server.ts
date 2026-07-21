import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
    McpError,
    ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MemoryService } from "../services/service.js";
import type {
    MemoryStoreInput,
    MemoryRetrieveInput,
    MemoryAppendStepInput,
    MemoryGetAllStepsInput,
    MemoryListKeysInput,
} from "../types/types.js";

export class MemoryServer {
    private server: Server;
    private memoryService: MemoryService;

    constructor() {
        this.memoryService = new MemoryService();

        this.server = new Server(
            {
                name: "Memory Server",
                description: "Universal short-term working memory for multi-step reasoning",
                version: "1.0.0",
            },
            { capabilities: { tools: {} } }
        );

        this.setupToolHandlers();
        this.server.onerror = (error) => console.error("[Memory MCP] Error:", error);
        process.on("SIGINT", async () => {
            await this.server.close();
            process.exit(0);
        });
    }

    private setupToolHandlers(): void {
        // ====================================================================
        // LIST TOOLS
        // These schemas are what the LLM sees. Note: NO session_id anywhere.
        // The orchestrator injects session_id before routing calls to this server.
        // ====================================================================
        this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
                {
                    name: "memory_store",
                    description:
                        "Store a value in short-term working memory for the current reasoning session. " +
                        "Use this to save intermediate results, query outputs, or computed values that " +
                        "you'll need in later steps. Keys should be descriptive (e.g., 'emea_late_count', " +
                        "'revenue_by_quarter'). Values can be any JSON-serializable data (strings, numbers, " +
                        "objects, arrays).",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            key: {
                                type: "string",
                                description: "Descriptive key name (e.g., 'total_late_tasks', 'region_comparison')",
                            },
                            value: {
                                description: "Data to store (string, number, object, array, or boolean)",
                            },
                            ttl_seconds: {
                                type: "number",
                                description: "Time-to-live in seconds (default: 1800, max: 7200). Auto-expires after this.",
                            },
                        },
                        required: ["key", "value"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "memory_retrieve",
                    description:
                        "Retrieve a previously stored value from working memory. Returns the value " +
                        "if found, or null with a list of available keys if not found. Use this to " +
                        "recall results from earlier steps when building on previous findings.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            key: {
                                type: "string",
                                description: "Key to retrieve",
                            },
                        },
                        required: ["key"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "memory_append_step",
                    description:
                        "Record a reasoning step in the session's ordered step log. Use this to " +
                        "document what you did and what you learned at each stage of a multi-step " +
                        "analysis. The step log preserves order for later synthesis. Each step should " +
                        "capture the action taken and the key finding.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            summary: {
                                type: "string",
                                description: "What this step accomplished (e.g., 'Queried late tasks by region: EMEA=45, APAC=12')",
                            },
                            data: {
                                description: "Optional structured data for this step (query results, computed values)",
                            },
                        },
                        required: ["summary"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "memory_get_all_steps",
                    description:
                        "Retrieve all recorded reasoning steps for the session in chronological order. " +
                        "Use this before composing your final answer to review everything gathered " +
                        "across all steps. Returns the complete ordered log of actions, findings, and data.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {},
                        required: [],
                        additionalProperties: false,
                    },
                },
                {
                    name: "memory_list_keys",
                    description:
                        "List all keys stored in memory for this session. Shows what intermediate " +
                        "results are available for retrieval. Includes step count and session status.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {},
                        required: [],
                        additionalProperties: false,
                    },
                },
            ],
        }));

        // ====================================================================
        // CALL TOOL
        // Receives tool calls WITH session_id (injected by orchestrator).
        // Validates required params, dispatches to memoryService, returns JSON.
        // ====================================================================
        this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
            const args = request.params.arguments as Record<string, any>;

            try {
                switch (request.params.name) {
                    case "memory_store": {
                        if (!args.session_id || !args.key || args.value === undefined) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: session_id, key, value"
                            );
                        }
                        const response = await this.memoryService.store(args as MemoryStoreInput);
                        return {
                            content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
                        };
                    }

                    case "memory_retrieve": {
                        if (!args.session_id || !args.key) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: session_id, key"
                            );
                        }
                        const response = await this.memoryService.retrieve(args as MemoryRetrieveInput);
                        return {
                            content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
                        };
                    }

                    case "memory_append_step": {
                        if (!args.session_id || !args.summary) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: session_id, summary"
                            );
                        }
                        const response = await this.memoryService.appendStep(args as MemoryAppendStepInput);
                        return {
                            content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
                        };
                    }

                    case "memory_get_all_steps": {
                        if (!args.session_id) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameter: session_id"
                            );
                        }
                        const response = await this.memoryService.getAllSteps(args as MemoryGetAllStepsInput);
                        return {
                            content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
                        };
                    }

                    case "memory_list_keys": {
                        if (!args.session_id) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameter: session_id"
                            );
                        }
                        const response = await this.memoryService.listKeys(args as MemoryListKeysInput);
                        return {
                            content: [{ type: "text", text: JSON.stringify(response, null, 2) }],
                        };
                    }

                    default:
                        throw new McpError(
                            ErrorCode.MethodNotFound,
                            `Unknown tool: ${request.params.name}`
                        );
                }
            } catch (error: any) {
                if (error instanceof McpError) throw error;
                throw new McpError(ErrorCode.InternalError, `Memory operation failed: ${error.message}`);
            }
        });
    }

    async run(): Promise<void> {
        const transport = new StdioServerTransport();
        await this.server.connect(transport);
        console.log("[Memory MCP] Server connected and ready");
    }
}
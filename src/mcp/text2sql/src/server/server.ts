import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
    McpError,
    ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { SchemaService } from "../services/schemaService.js";
import { DomainKnowledgeService } from "../services/domainKnowledgeService.js";
import { QueryService } from "../services/queryService.js";

export class Text2SqlServer {
    private server: Server;
    private schemaService: SchemaService;
    private domainKnowledgeService: DomainKnowledgeService;
    private queryService: QueryService;

    constructor() {
        this.schemaService = new SchemaService();
        this.domainKnowledgeService = new DomainKnowledgeService();
        this.queryService = new QueryService();

        this.server = new Server(
            {
                name: "Text2SQL Server",
                description: "Database query tools for structured data analysis",
                version: "1.0.0",
            },
            { capabilities: { tools: {} } }
        );

        this.setupToolHandlers();
        this.server.onerror = (error) => console.error("[Text2SQL MCP] Error:", error);
        process.on("SIGINT", async () => {
            await this.server.close();
            process.exit(0);
        });
    }

    private setupToolHandlers(): void {
        // ================================================================
        // LIST TOOLS
        // ================================================================
        this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
                {
                    name: "text2sql_list_tables",
                    description:
                        "List all queryable database tables with descriptions and primary dimensions. Call this FIRST to understand what data is available before writing queries.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {},
                        required: [],
                        additionalProperties: false,
                    },
                },
                {
                    name: "text2sql_list_datasets",
                    description:
                        "List the selectable datasets (business-facing groupings of one or more physical tables/views) from the dataset manifest. Use this to map a frontend-selected dataset key to its underlying table(s).",
                    inputSchema: {
                        type: "object" as const,
                        properties: {},
                        required: [],
                        additionalProperties: false,
                    },
                },
                {
                    name: "text2sql_get_schema",
                    description:
                        "Get detailed schema for a table: column names, data types, descriptions, sample values, and 3 sample rows. Use this to know exact column names and types before writing SQL.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            table_name: {
                                type: "string",
                                description: "Table name (e.g., 'close_tasks', 'manual_journal_entries')",
                            },
                        },
                        required: ["table_name"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "text2sql_get_domain_knowledge",
                    description:
                        "Get business rules, calculation logic, and proven SQL patterns for a table. Includes counting rules, timing logic, amount handling, and validated query patterns. ALWAYS call this before writing queries involving business metrics — the rules are non-obvious and getting them wrong produces incorrect results.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            table_name: {
                                type: "string",
                                description: "Table to get domain knowledge for",
                            },
                            topic: {
                                type: "string",
                                description: "Optional topic name (dynamic per table). Use text2sql_list_domain_topics first if unsure.",
                            },
                        },
                        required: ["table_name"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "text2sql_list_domain_topics",
                    description:
                        "List all available domain-knowledge topics for a table. Use this to select valid topic names before calling text2sql_get_domain_knowledge with a topic.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            table_name: {
                                type: "string",
                                description: "Table to inspect domain-knowledge topics for",
                            },
                        },
                        required: ["table_name"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "text2sql_get_distinct_values",
                    description:
                        "Get distinct values for a column sorted by frequency. Use this to discover exact filter values before writing WHERE clauses — prevents mismatches like filtering 'North America' when the actual value is 'NAMER'.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            table_name: { type: "string", description: "Table name" },
                            column_name: { type: "string", description: "Column to inspect" },
                            limit: {
                                type: "number",
                                description: "Max values to return (default: 25, max: 50)",
                            },
                        },
                        required: ["table_name", "column_name"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "text2sql_validate_query",
                    description:
                        "Validate a SQL query for safety and correctness WITHOUT executing it. Checks: only SELECT allowed, no dangerous functions, AST validation, allowed-table check, and complexity scoring (informational only). Use this to pre-check complex queries.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            sql: { type: "string", description: "SQL SELECT query to validate" },
                            allowed_tables: {
                                type: "array",
                                items: { type: "string" },
                                description: "Optional: table names this query is allowed to reference. Defaults to the full dataset registry if omitted.",
                            },
                        },
                        required: ["sql"],
                        additionalProperties: false,
                    },
                },
                {
                    name: "text2sql_execute_query",
                    description:
                        "Execute a read-only SQL SELECT query and return results as JSON. Validates for safety before execution. Results capped at 200 rows. Error messages indicate the problem type (timeout, missing column, syntax) and suggest recovery actions.",
                    inputSchema: {
                        type: "object" as const,
                        properties: {
                            sql: { type: "string", description: "SQL SELECT query to execute" },
                            timeout_ms: {
                                type: "number",
                                description: "Query timeout in ms (default: 30000, max: 60000)",
                            },
                            allowed_tables: {
                                type: "array",
                                items: { type: "string" },
                                description: "Optional: table names this query is allowed to reference. Defaults to the full dataset registry if omitted.",
                            },
                        },
                        required: ["sql"],
                        additionalProperties: false,
                    },
                },
            ],
        }));

        // ================================================================
        // CALL TOOL
        // ================================================================
        this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
            const args = request.params.arguments as Record<string, any>;

            try {
                switch (request.params.name) {
                    case "text2sql_list_tables": {
                        const response = await this.schemaService.listTables();
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "text2sql_list_datasets": {
                        const response = this.schemaService.listDatasets();
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "text2sql_get_schema": {
                        if (!args.table_name) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: table_name");
                        }
                        const response = await this.schemaService.getSchema(args.table_name);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "text2sql_get_domain_knowledge": {
                        if (!args.table_name) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: table_name");
                        }
                        const response = this.domainKnowledgeService.getDomainKnowledge(
                            args.table_name,
                            args.topic
                        );
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "text2sql_list_domain_topics": {
                        if (!args.table_name) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: table_name");
                        }
                        const topics = this.domainKnowledgeService.getAvailableTopics(args.table_name);
                        return {
                            content: [{ type: "text", text: JSON.stringify({ table: args.table_name, topics }, null, 2) }],
                        };
                    }

                    case "text2sql_get_distinct_values": {
                        if (!args.table_name || !args.column_name) {
                            throw new McpError(
                                ErrorCode.InvalidRequest,
                                "Missing required parameters: table_name, column_name"
                            );
                        }
                        const response = await this.schemaService.getDistinctValues(
                            args.table_name,
                            args.column_name,
                            args.limit
                        );
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "text2sql_validate_query": {
                        if (!args.sql) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: sql");
                        }
                        const response = await this.queryService.validate(args.sql, args.allowed_tables);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "text2sql_execute_query": {
                        if (!args.sql) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: sql");
                        }
                        const response = await this.queryService.execute(args.sql, args.timeout_ms, args.allowed_tables);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    default:
                        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`);
                }
            } catch (error: any) {
                if (error instanceof McpError) throw error;
                throw new McpError(ErrorCode.InternalError, error.message);
            }
        });
    }

    async run(): Promise<void> {
        const transport = new StdioServerTransport();
        await this.server.connect(transport);
        console.log("[Text2SQL MCP] Server connected and ready");
    }
}

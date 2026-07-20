import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
    CallToolRequestSchema,
    ListToolsRequestSchema,
    McpError,
    ErrorCode
} from "@modelcontextprotocol/sdk/types.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfluenceApiService } from "../services/confluenceApiService.js";
import { ConfluenceService } from "../services/service.js";
import type {
    ReadPageInput,
    ListPagesInput,
    CreatePageInput,
    UpdatePageInput
} from "../types/types.js";

export class ConfluenceServer {
    private server: Server;
    private readonly confluenceService: ConfluenceService;

    constructor() {
        this.confluenceService = new ConfluenceService(new ConfluenceApiService());

        this.server = new Server(
            {
                name: "Confluence Server",
                description: "MCP server for Confluence page management",
                version: "1.0.0",
            },
            {
                capabilities: {
                    tools: {},
                },
            },
        );

        this.setupToolHandlers();
        this.server.onerror = (error) => {
            console.error("[Confluence MCP] Error:", error);
        };

        process.on("SIGINT", async () => {
            console.log("[Confluence MCP] SIGINT received, shutting down...");
            await this.server.close();
            process.exit(0);
        });
    }

    private setupToolHandlers() {
        this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
                {
                    name: "confluence_read_page",
                    description: "Read a Confluence page by ID. Returns the page title, content in storage format (XHTML), version info, and metadata.",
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
                                description: "Format for page content: 'storage' (raw XHTML) or 'view' (rendered HTML). Defaults to 'storage'"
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
                    description: `Create a new page in a Confluence space. Content MUST be in Confluence Storage Format (XHTML with Confluence macros). If a page with the same title already exists in the space, it will be updated instead. Available spaces: GL PFA Team (~712020058d27bbe809426096aa5af2d0deb47a), NCR Secure SDLC (NCRSecureSDLC), Cloud Platform Services (CLOUDPLATFORMSERVICES), GAssist, Enterprise Architecture (EA), CTD Enterprise Architecture (CTDEA).

                        CONFLUENCE STORAGE FORMAT REFERENCE:
                        - Headings: <h1>Title</h1>, <h2>Section</h2>, <h3>Subsection</h3>
                        - Paragraphs: <p>Text here</p>
                        - Bold: <strong>text</strong>, Italic: <em>text</em>
                        - Links: <a href="url">text</a>
                        - Unordered list: <ul><li>item</li></ul>
                        - Ordered list: <ol><li>item</li></ol>
                        - Tables: <table><tbody><tr><th>Header</th></tr><tr><td>Cell</td></tr></tbody></table>
                        - Code block: <ac:structured-macro ac:name="code"><ac:parameter ac:name="language">python</ac:parameter><ac:plain-text-body><![CDATA[code here]]></ac:plain-text-body></ac:structured-macro>
                        - Info panel (blue): <ac:structured-macro ac:name="info"><ac:rich-text-body><p>Info text</p></ac:rich-text-body></ac:structured-macro>
                        - Warning panel (yellow): <ac:structured-macro ac:name="warning"><ac:rich-text-body><p>Warning text</p></ac:rich-text-body></ac:structured-macro>
                        - Note panel: <ac:structured-macro ac:name="note"><ac:rich-text-body><p>Note text</p></ac:rich-text-body></ac:structured-macro>
                        - Table of contents: <ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro>
                        - Expand/collapse: <ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Click to expand</ac:parameter><ac:rich-text-body><p>Content</p></ac:rich-text-body></ac:structured-macro>
                        - Status badge: <ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Green</ac:parameter><ac:parameter ac:name="title">COMPLETE</ac:parameter></ac:structured-macro>

                        IMPORTANT: All tags must be properly closed. No markdown syntax. Output valid XHTML only.`,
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
                                description: "Page content in Confluence Storage Format (valid XHTML with Confluence macros). All tags must be properly nested and closed. Do NOT use markdown."
                            },
                            parentPageId: {
                                type: "string",
                                description: "Optional parent page ID to create as child page"
                            }
                        },
                        required: ["spaceKey", "title", "content"],
                        additionalProperties: false
                    }
                },
                {
                    name: "confluence_update_page",
                    description: `Update an existing Confluence page. Automatically handles version incrementing. Content MUST be in Confluence Storage Format (XHTML with Confluence macros).

                        CONFLUENCE STORAGE FORMAT REFERENCE:
                        - Headings: <h1>Title</h1>, <h2>Section</h2>, <h3>Subsection</h3>
                        - Paragraphs: <p>Text here</p>
                        - Bold: <strong>text</strong>, Italic: <em>text</em>
                        - Links: <a href="url">text</a>
                        - Lists: <ul><li>item</li></ul>, <ol><li>item</li></ol>
                        - Tables: <table><tbody><tr><th>Header</th></tr><tr><td>Cell</td></tr></tbody></table>
                        - Code block: <ac:structured-macro ac:name="code"><ac:parameter ac:name="language">python</ac:parameter><ac:plain-text-body><![CDATA[code here]]></ac:plain-text-body></ac:structured-macro>
                        - Info panel: <ac:structured-macro ac:name="info"><ac:rich-text-body><p>text</p></ac:rich-text-body></ac:structured-macro>
                        - Warning panel: <ac:structured-macro ac:name="warning"><ac:rich-text-body><p>text</p></ac:rich-text-body></ac:structured-macro>
                        - TOC: <ac:structured-macro ac:name="toc"><ac:parameter ac:name="maxLevel">3</ac:parameter></ac:structured-macro>
                        - Expand: <ac:structured-macro ac:name="expand"><ac:parameter ac:name="title">Title</ac:parameter><ac:rich-text-body><p>Content</p></ac:rich-text-body></ac:structured-macro>
                        - Status: <ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">Green</ac:parameter><ac:parameter ac:name="title">DONE</ac:parameter></ac:structured-macro>

                        IMPORTANT: All tags must be properly closed. No markdown. Valid XHTML only.`,
                    inputSchema: {
                        type: "object",
                        properties: {
                            pageId: {
                                type: "string",
                                description: "The ID of the page to update"
                            },
                            content: {
                                type: "string",
                                description: "New page content in Confluence Storage Format (valid XHTML with Confluence macros). All tags must be properly nested and closed."
                            },
                            title: {
                                type: "string",
                                description: "Optional new title for the page"
                            },
                            versionMessage: {
                                type: "string",
                                description: "Optional version comment describing the changes"
                            },
                            appendMode: {
                                type: "boolean",
                                description: "If true, appends content to existing page instead of replacing (defaults to false)"
                            }
                        },
                        required: ["pageId", "content"],
                        additionalProperties: false
                    }
                }
            ]
        }));

        this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
            try {
                const args = request.params.arguments as Record<string, any>;

                switch (request.params.name) {
                    case "confluence_read_page": {
                        if (!args.pageId) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: pageId");
                        }
                        const response = await this.confluenceService.readPage(args as ReadPageInput);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "confluence_list_pages": {
                        if (!args.spaceKey) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameter: spaceKey");
                        }
                        const response = await this.confluenceService.listPages(args as ListPagesInput);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "confluence_create_page": {
                        if (!args.spaceKey || !args.title || !args.content) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameters: spaceKey, title, content");
                        }
                        const response = await this.confluenceService.createPage(args as CreatePageInput);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    case "confluence_update_page": {
                        if (!args.pageId || !args.content) {
                            throw new McpError(ErrorCode.InvalidRequest, "Missing required parameters: pageId, content");
                        }
                        const response = await this.confluenceService.updatePage(args as UpdatePageInput);
                        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
                    }

                    default:
                        throw new McpError(ErrorCode.MethodNotFound, `Unknown tool: ${request.params.name}`);
                }
            } catch (error) {
                if (error instanceof McpError) {
                    throw error;
                }
                console.error("[Confluence MCP] Tool execution error:", error);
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
        console.log("[Confluence MCP] Server connected and ready");
    }
}
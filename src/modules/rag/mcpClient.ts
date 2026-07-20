import fs from "node:fs";
import path from "node:path";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { logger } from "../../shared/utils/logger.js";
import type { MCPConnectedServer, MCPFunctionDefinition, MCPServerId, MCPServerRuntime, MCPToolCallResult, MCPToolDefinition, MCPToolRegistration } from "../../shared/types/mcp.types.js";
import { config } from "../../shared/utils/config.js";
import { DEFAULT_MCP_SERVERS } from "./mcpConstants.js";

export class MCPClient {
    private readonly requestTimeoutMs = 1200000;
    private readonly clients = new Map<MCPServerId, MCPConnectedServer>();
    private readonly toolRegistry = new Map<string, MCPToolRegistration>();
    private initialized = false;
    private initPromise: Promise<void> | null = null;

    public functionDefinitions: MCPFunctionDefinition[] = [];

    async initialize(): Promise<void> {
        if (this.initialized) return;
        if (!this.initPromise) {
            this.initPromise = this.initializeInternal();
        }

        try {
            await this.initPromise;
        } finally {
            this.initPromise = null;
        }
    }

    private async initializeInternal(): Promise<void> {
        const serverIds = DEFAULT_MCP_SERVERS;
        const failedServerMessages: string[] = [];

        for (const serverId of serverIds) {
            let connected: MCPConnectedServer | null = null;
            try {
                connected = await this.connectServer(serverId);

                const toolsToRegister: MCPToolRegistration[] = [];
                for (const tool of connected.tools) {
                    if (this.toolRegistry.has(tool.name)) {
                        throw new Error(
                            `Duplicate MCP tool name detected: '${tool.name}'. Tool names must be globally unique.`
                        );
                    }

                    toolsToRegister.push({
                        serverId,
                        definition: tool,
                    });
                }

                this.clients.set(serverId, connected);
                for (const toolRegistration of toolsToRegister) {
                    this.toolRegistry.set(toolRegistration.definition.name, toolRegistration);
                }
            } catch (error: unknown) {
                if (connected) {
                    await this.closeConnectedServer(connected);
                }

                const message = this.formatError(error);
                failedServerMessages.push(`${serverId}: ${message}`);
                logger.error(`❌ Failed to initialize MCP server '${serverId}': ${message}`);
            }
        }

        if (this.clients.size === 0) {
            this.initialized = false;
            this.functionDefinitions = [];
            this.toolRegistry.clear();
            throw new Error(
                `Failed to initialize all MCP servers. ${failedServerMessages.join(' | ')}`
            );
        }

        this.functionDefinitions = Array.from(this.toolRegistry.values()).map(({ definition }) => ({
            type: "function",
            function: {
                name: definition.name,
                description: definition.description ?? "",
                parameters: definition.inputSchema ?? { type: "object", properties: {} },
            },
        }));

        this.initialized = true;

        if (failedServerMessages.length > 0) {
            logger.warn(
                `⚠️ MCP Client initialized in degraded mode. Connected ${this.clients.size}/${serverIds.length} servers. Failures: ${failedServerMessages.join(' | ')}`
            );
        } else {
            logger.info(
                `✅ MCP Client initialized with ${this.clients.size} servers and ${this.functionDefinitions.length} tools`
            );
        }
    }

    private resolveServerRuntimePath(serverId: MCPServerId): MCPServerRuntime {
        const configVar = `${serverId.toLowerCase()}_mcp_server_path`;
        const explicitPath = config[configVar as keyof typeof config] as string | undefined;

        const builtPath = path.resolve(process.cwd(), "build", "mcp", serverId, "src", "index.js");
        const sourcePath = path.resolve(process.cwd(), "src", "mcp", serverId, "src", "index.ts");

        const candidatePath =
            (explicitPath && fs.existsSync(path.resolve(explicitPath)) && path.resolve(explicitPath)) ||
            (fs.existsSync(builtPath) && builtPath) ||
            (fs.existsSync(sourcePath) && sourcePath) ||
            null;

        if (!candidatePath) {
            throw new Error(
                `Unable to resolve MCP server entry for '${serverId}'. Set ${configVar} or build the server first.`
            );
        }

        if (candidatePath.endsWith(".ts")) {
            return {
                serverId,
                command: "node",
                args: ["--loader", "ts-node/esm", candidatePath],
            };
        }

        return {
            serverId,
            command: "node",
            args: [candidatePath],
        };
    }

    private async connectServer(serverId: MCPServerId): Promise<MCPConnectedServer> {
        const runtime = this.resolveServerRuntimePath(serverId);
         const transportOptions = {
            command: runtime.command,
            args: runtime.args,
            env: Object.fromEntries(
                Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)
            ),
            stdio: ["pipe", "pipe", "pipe"],
            timeout: this.requestTimeoutMs,
            requestTimeout: this.requestTimeoutMs,
            responseTimeout: this.requestTimeoutMs,
        };
        const transport = new StdioClientTransport(transportOptions);

        const client = new Client({
            name: `finbot-mcp-client-${serverId}`,
            version: "2.0.0",
        });

        await client.connect(transport);
        const toolResponse = await client.listTools(undefined, { timeout: this.requestTimeoutMs });
        const tools = this.normalizeToolDefinitions(toolResponse.tools);

        logger.info(`🔌 Connected to MCP server '${serverId}' with ${tools.length} tools`);

        return {
            serverId,
            client,
            transport,
            tools,
        };
    }

    private normalizeToolDefinitions(rawTools: unknown): MCPToolDefinition[] {
        if (!Array.isArray(rawTools)) return [];

        const normalized: MCPToolDefinition[] = [];
        for (const raw of rawTools) {
            if (
                raw &&
                typeof raw === "object" &&
                "name" in raw &&
                typeof raw.name === "string"
            ) {
                const description =
                    "description" in raw && typeof raw.description === "string" ? raw.description : "";
                const inputSchema =
                    "inputSchema" in raw && raw.inputSchema && typeof raw.inputSchema === "object"
                        ? (raw.inputSchema as Record<string, unknown>)
                        : { type: "object", properties: {} };

                normalized.push({
                    name: raw.name,
                    description,
                    inputSchema,
                });
            }
        }
        return normalized;
    }

    async getFunctionDefinitions(toolNames?: string[]): Promise<MCPFunctionDefinition[]> {
        await this.initialize();
        if (!toolNames || toolNames.length === 0) {
            return this.functionDefinitions;
        }

        const allowed = new Set(toolNames);
        return this.functionDefinitions.filter((tool) => allowed.has(tool.function.name));
    }

    // Backward-compatible alias
    async functionDefinitionsFunction(): Promise<MCPFunctionDefinition[]> {
        return this.getFunctionDefinitions();
    }

    async getAvailableTools(): Promise<MCPToolDefinition[]> {
        await this.initialize();
        return Array.from(this.toolRegistry.values()).map((v) => v.definition);
    }

    hasTool(toolName: string): boolean {
        return this.toolRegistry.has(toolName);
    }

    async callTool(
        toolName: string,
        args: Record<string, unknown> = {},
        sessionId?: string
    ): Promise<MCPToolCallResult> {
        await this.initialize();

        const registration = this.toolRegistry.get(toolName);
        if (!registration) {
            throw new Error(`Unknown MCP tool: '${toolName}'`);
        }

        const connected = this.clients.get(registration.serverId);
        if (!connected) {
            throw new Error(`MCP server '${registration.serverId}' is not connected`);
        }

        const finalArgs = { ...args };
        if (toolName.startsWith("memory_") && sessionId && finalArgs.session_id === undefined) {
            finalArgs.session_id = sessionId;
        }

        const result = await connected.client.callTool(
            {
                name: toolName,
                arguments: finalArgs,
            },
            undefined,
            { timeout: this.requestTimeoutMs }
        );

        const content = this.extractToolContent(result);
        return {
            serverId: registration.serverId,
            toolName,
            parsed: this.tryParse(content),
            content,
        };
    }

    private extractToolContent(result: unknown): string {
        if (
            result &&
            typeof result === "object" &&
            "content" in result &&
            Array.isArray(result.content)
        ) {
            const textParts = result.content
                .map((item) => {
                    if (
                        item &&
                        typeof item === "object" &&
                        "type" in item &&
                        item.type === "text" &&
                        "text" in item &&
                        typeof item.text === "string"
                    ) {
                        return item.text;
                    }
                    return JSON.stringify(item);
                })
                .filter((v): v is string => Boolean(v));

            if (textParts.length > 0) {
                return textParts.join("\n");
            }
        }

        return JSON.stringify(result);
    }

    private tryParse(content: string): unknown {
        try {
            return JSON.parse(content);
        } catch {
            return content;
        }
    }

    private formatError(error: unknown): string {
        if (error instanceof Error) return error.message;
        return String(error);
    }

    private async closeConnectedServer(connected: MCPConnectedServer): Promise<void> {
        try {
            await connected.client.close();
        } catch (closeError: unknown) {
            logger.warn(
                `Failed to close partially initialized MCP server '${connected.serverId}': ${this.formatError(closeError)}`
            );
        }
    }

    async cleanup(): Promise<void> {
        const closeTasks = Array.from(this.clients.values()).map(async (connected) => {
            try {
                await connected.client.close();
                logger.info(`🧹 Closed MCP server connection: ${connected.serverId}`);
            } catch (error: unknown) {
                logger.warn(`Failed to close MCP server '${connected.serverId}': ${String(error)}`);
            }
        });

        await Promise.all(closeTasks);

        this.clients.clear();
        this.toolRegistry.clear();
        this.functionDefinitions = [];
        this.initialized = false;
        this.initPromise = null;
    }
}

export const mcpClient = new MCPClient();
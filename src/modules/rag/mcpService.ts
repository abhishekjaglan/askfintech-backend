import { logger } from '../../shared/utils/logger.js';
import { mcpClient } from './mcpClient.js';
import { azureOpenAIService } from '../../shared/utils/azureOpenAI.js';
import type { ChatCompletionOptions } from '../../shared/utils/azureOpenAI.js';
import type {
    ChatMessage,
    MCPFunctionDefinition,
    MCPQueryOptions,
    MCPResponse,
    MCPSourceReference,
    ToolCallRecord,
    StepExecutionOptions,
    StepReActResult
} from '../../shared/types/mcp.types.js';
import { randomUUID } from 'node:crypto';

export class MCPService {
    private isInitialized = false;
    private initPromise: Promise<void> | null = null;

    constructor() {
        if (process.env.NODE_ENV !== 'test') {
            void this.initialize();
        }
    }

    private async initialize(): Promise<void> {
        if (this.isInitialized) {
            return;
        }

        if (this.initPromise) {
            await this.initPromise;
            return;
        }

        this.initPromise = this.initializeInternal();
        await this.initPromise;
    }

    private async initializeInternal(): Promise<void> {
        try {
            logger.info('🔧 Initializing MCP Service...');

            await mcpClient.initialize();
            const tools = await mcpClient.getAvailableTools();

            this.isInitialized = true;
            logger.info(`✅ MCP Service initialized with ${tools.length} tools`);
        } catch (error: any) {
            logger.error('❌ Failed to initialize MCP Service:', error);
            this.isInitialized = false;
            throw new Error(`MCP Service initialization failed: ${error.message}`);
        } finally {
            this.initPromise = null;
        }
    }

    async processMCPQuery(
        userQuery: string,
        options?: MCPQueryOptions
    ): Promise<MCPResponse> {
        const startTime = Date.now();

        try {
            await this.initialize();

            logger.info(`📡 Processing MCP query: "${userQuery.substring(0, 100)}..."`);

            const sessionId = this.resolveSessionId(options);
            const maxIterations = Math.max(1, options?.maxIterations ?? 8);
            const openAITools = await this.getAvailableTools();

            if (openAITools.length === 0) {
                throw new Error('No MCP tools are available.');
            }

            const messages: ChatMessage[] = [
                { role: 'system', content: this.buildSystemPrompt(sessionId) },
                ...this.buildConversationHistory(options?.conversationHistory),
                { role: 'user', content: userQuery }
            ];

            const toolCallRecords: ToolCallRecord[] = [];
            let successfulToolCalls = 0;
            let failedToolCalls = 0;
            let finalAnswer: string | null = null;
            let iterationsUsed = 0;

            for (let i = 0; i < maxIterations; i++) {
                iterationsUsed = i + 1;

                const completionOptions: ChatCompletionOptions = {
                    temperature: options?.temperature ?? 0.2,
                    tools: openAITools,
                    tool_choice: 'auto'
                };
                if (options?.maxTokens !== undefined) {
                    completionOptions.maxTokens = options.maxTokens;
                }

                const llmResponse = await azureOpenAIService.getChatCompletion(
                    messages,
                    completionOptions
                ) as any;

                const assistantMessage = llmResponse?.choices?.[0]?.message;
                if (!assistantMessage) {
                    throw new Error('No assistant message returned from model.');
                }

                const assistantToolCalls = this.normalizeAssistantToolCalls(assistantMessage.tool_calls);
                const assistantChatMessage: ChatMessage = assistantToolCalls.length > 0
                    ? {
                        role: 'assistant',
                        content: assistantMessage.content ?? '',
                        tool_calls: assistantToolCalls
                    }
                    : {
                        role: 'assistant',
                        content: assistantMessage.content ?? ''
                    };
                messages.push(assistantChatMessage);

                if (assistantToolCalls.length === 0) {
                    finalAnswer = (assistantMessage.content ?? '').trim();
                    break;
                }

                for (const toolCall of assistantToolCalls) {
                    const toolName = toolCall.function.name;
                    const toolArgs = this.enrichToolArguments(
                        toolName,
                        this.parseToolArguments(toolCall.function.arguments),
                        options
                    );

                    logger.info(`🔧 Executing MCP tool: ${toolName}`);

                    try {
                        const toolResult = await mcpClient.callTool(toolName, toolArgs, sessionId);
                        successfulToolCalls += 1;
                        toolCallRecords.push({
                            toolName: toolResult.toolName,
                            serverId: toolResult.serverId,
                            output: toolResult.parsed
                        });

                        messages.push({
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: this.toToolMessageContent(toolResult.parsed)
                        });
                    } catch (error: any) {
                        failedToolCalls += 1;
                        const failurePayload = {
                            success: false,
                            error: error?.message ?? String(error)
                        };

                        toolCallRecords.push({
                            toolName,
                            serverId: 'unknown',
                            output: failurePayload
                        });

                        messages.push({
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: JSON.stringify(failurePayload)
                        });

                        logger.error(`❌ MCP tool '${toolName}' failed`, error);
                    }
                }
            }

            if (!finalAnswer) {
                finalAnswer = await this.synthesizeFinalAnswer(messages, options);
            }

            const processingTimeMs = Date.now() - startTime;
            const sources = this.extractSources(toolCallRecords);
            const toolNames = toolCallRecords.map((record) => record.toolName);
            const primaryTool = toolNames[toolNames.length - 1] ?? 'none';

            logger.info(`✅ MCP query processed successfully in ${processingTimeMs}ms`);
            logger.info(`   Tools used: ${toolNames.join(', ') || 'none'}`);
            logger.info(`   Answer length: ${finalAnswer.length} chars`);

            const response: MCPResponse = {
                answer: finalAnswer,
                sources,
                processingTimeMs,
                chunksProcessed: successfulToolCalls,
                metadata: {
                    toolName: primaryTool,
                    totalChunks: toolCallRecords.length,
                    successfulChunks: successfulToolCalls,
                    failedChunks: failedToolCalls,
                    totalTokensProcessed: 0,
                    parallelProcessingTime: processingTimeMs,
                    aggregationTime: 0,
                    toolsUsed: toolNames,
                    sessionId,
                    iterations: iterationsUsed
                }
            };

            return response;

        } catch (error: any) {
            logger.error('❌ Error in processMCPQuery:', error);
            throw new Error(`MCP query processing failed: ${error.message}`);
        }
    }

    async getAvailableTools(allowedToolNames?: string[]): Promise<MCPFunctionDefinition[]> {
        await this.initialize();
        if (allowedToolNames && allowedToolNames.length === 0) {
            return [];
        }
        return mcpClient.getFunctionDefinitions(allowedToolNames);
    }

    /**
     * Execute a single step using a focused ReAct loop.
     * Used by the PlannerExecutorService to run individual plan steps.
     */
    async executeStep(
        stepInstruction: string,
        options: StepExecutionOptions
    ): Promise<StepReActResult> {
        try {
            await this.initialize();

            const maxIterations = Math.max(1, options.maxIterations ?? 5);
            const openAITools = await this.getAvailableTools(options.allowedToolNames);

            if (openAITools.length === 0) {
                if (!(options.requireToolCall ?? false)) {
                    const fallback = await azureOpenAIService.getChatCompletion(
                        [
                            { role: 'system', content: this.buildStepSystemPrompt(options.sessionId) },
                            ...this.buildConversationHistory(options.conversationHistory),
                            { role: 'user', content: stepInstruction }
                        ],
                        { temperature: options.temperature ?? 0.2 }
                    );

                    const answer = typeof fallback === 'string'
                        ? fallback
                        : fallback?.choices?.[0]?.message?.content ?? '';

                    return {
                        answer,
                        toolsUsed: [],
                        iterationsUsed: 1,
                        toolCallRecords: [],
                        successfulToolCalls: 0,
                        failedToolCalls: 0,
                        toolErrors: [],
                        success: true
                    };
                }

                return {
                    answer: '',
                    toolsUsed: [],
                    iterationsUsed: 0,
                    toolCallRecords: [],
                    successfulToolCalls: 0,
                    failedToolCalls: 0,
                    toolErrors: ['No MCP tools are available for this step.'],
                    success: false,
                    error: 'No MCP tools are available.'
                };
            }

            const messages: ChatMessage[] = [
                { role: 'system', content: this.buildStepSystemPrompt(options.sessionId) },
                ...this.buildConversationHistory(options.conversationHistory),
                { role: 'user', content: stepInstruction }
            ];

            const toolCallRecords: ToolCallRecord[] = [];
            const toolsUsed: string[] = [];
            const toolErrors: string[] = [];
            let successfulToolCalls = 0;
            let failedToolCalls = 0;
            let finalAnswer: string | null = null;
            let iterationsUsed = 0;
            const allowedToolSet = options.allowedToolNames ? new Set(options.allowedToolNames) : null;
            const requiredToolSet = options.requiredToolNames ? new Set(options.requiredToolNames) : null;

            for (let i = 0; i < maxIterations; i++) {
                iterationsUsed = i + 1;

                const completionOptions: ChatCompletionOptions = {
                    temperature: options.temperature ?? 0.2,
                    tools: openAITools,
                    tool_choice: 'auto'
                };
                if (options.maxTokens !== undefined) {
                    completionOptions.maxTokens = options.maxTokens;
                }

                const llmResponse = await azureOpenAIService.getChatCompletion(
                    messages,
                    completionOptions
                ) as any;

                const assistantMessage = llmResponse?.choices?.[0]?.message;
                if (!assistantMessage) {
                    return {
                        answer: '',
                        toolsUsed,
                        iterationsUsed,
                        toolCallRecords,
                        successfulToolCalls,
                        failedToolCalls,
                        toolErrors,
                        success: false,
                        error: 'No assistant message returned from model.'
                    };
                }

                const assistantToolCalls = this.normalizeAssistantToolCalls(assistantMessage.tool_calls);
                const assistantChatMessage: ChatMessage = assistantToolCalls.length > 0
                    ? { role: 'assistant', content: assistantMessage.content ?? '', tool_calls: assistantToolCalls }
                    : { role: 'assistant', content: assistantMessage.content ?? '' };
                messages.push(assistantChatMessage);

                if (assistantToolCalls.length === 0) {
                    finalAnswer = (assistantMessage.content ?? '').trim();
                    break;
                }

                for (const toolCall of assistantToolCalls) {
                    const toolName = toolCall.function.name;
                    const toolArgs = this.enrichToolArgumentsForStep(
                        toolName,
                        this.parseToolArguments(toolCall.function.arguments),
                        options.sessionId
                    );

                    if (!toolsUsed.includes(toolName)) {
                        toolsUsed.push(toolName);
                    }

                    options.onToolCall?.(toolName, toolArgs);

                    if (allowedToolSet && !allowedToolSet.has(toolName)) {
                        const policyMessage = `Tool '${toolName}' is not allowed for this step. Allowed tools: ${Array.from(allowedToolSet).join(', ')}`;
                        const failurePayload = { success: false, error: policyMessage };
                        failedToolCalls += 1;
                        toolErrors.push(policyMessage);
                        toolCallRecords.push({ toolName, serverId: 'policy', output: failurePayload });
                        messages.push({
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: JSON.stringify(failurePayload)
                        });
                        continue;
                    }

                    try {
                        const toolResult = await mcpClient.callTool(toolName, toolArgs, options.sessionId);
                        const semanticError = this.getToolSemanticError(toolResult.parsed);
                        if (semanticError) {
                            failedToolCalls += 1;
                            toolErrors.push(`${toolName}: ${semanticError}`);
                        } else {
                            successfulToolCalls += 1;
                        }
                        toolCallRecords.push({
                            toolName: toolResult.toolName,
                            serverId: toolResult.serverId,
                            output: toolResult.parsed
                        });

                        options.onToolResult?.(toolName, toolResult.parsed);

                        messages.push({
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: this.toToolMessageContent(toolResult.parsed)
                        });

                        if (semanticError) {
                            logger.warn(`⚠️ Step tool '${toolName}' reported failure payload: ${semanticError}`);
                        }
                    } catch (error: any) {
                        failedToolCalls += 1;
                        const toolError = error?.message ?? String(error);
                        toolErrors.push(`${toolName}: ${toolError}`);
                        const failurePayload = { success: false, error: error?.message ?? String(error) };
                        toolCallRecords.push({ toolName, serverId: 'unknown', output: failurePayload });

                        messages.push({
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: JSON.stringify(failurePayload)
                        });

                        logger.error(`❌ Step tool '${toolName}' failed`, error);
                    }
                }
            }

            if (!finalAnswer) {
                const synthesisMsg: ChatMessage = {
                    role: 'user',
                    content: 'Summarize what you found/accomplished in this step. Be concise and factual.'
                };
                const synthesis = await azureOpenAIService.getChatCompletion(
                    [...messages, synthesisMsg],
                    { temperature: 0.2 }
                );
                finalAnswer = typeof synthesis === 'string'
                    ? synthesis
                    : synthesis?.choices?.[0]?.message?.content ?? 'Step completed but no summary available.';
            }

            if ((options.requireToolCall ?? false) && toolCallRecords.length === 0) {
                return {
                    answer: finalAnswer || '',
                    toolsUsed,
                    iterationsUsed,
                    toolCallRecords,
                    successfulToolCalls,
                    failedToolCalls,
                    toolErrors,
                    success: false,
                    error: 'Step did not call any tools. At least one tool call is required.'
                };
            }

            if (requiredToolSet) {
                const missingRequiredTools = Array.from(requiredToolSet).filter((toolName) => !toolsUsed.includes(toolName));
                if (missingRequiredTools.length > 0) {
                    return {
                        answer: finalAnswer || '',
                        toolsUsed,
                        iterationsUsed,
                        toolCallRecords,
                        successfulToolCalls,
                        failedToolCalls,
                        toolErrors,
                        success: false,
                        error: `Step did not use required tools: ${missingRequiredTools.join(', ')}`
                    };
                }
            }

            if ((options.failOnAnyToolError ?? false) && failedToolCalls > 0) {
                return {
                    answer: finalAnswer || '',
                    toolsUsed,
                    iterationsUsed,
                    toolCallRecords,
                    successfulToolCalls,
                    failedToolCalls,
                    toolErrors,
                    success: false,
                    error: `One or more tool calls failed: ${toolErrors.join(' | ')}`
                };
            }

            return {
                answer: finalAnswer || 'Step completed.',
                toolsUsed,
                iterationsUsed,
                toolCallRecords,
                successfulToolCalls,
                failedToolCalls,
                toolErrors,
                success: true
            };

        } catch (error: any) {
            logger.error('❌ Error in executeStep:', error);
            return {
                answer: '',
                toolsUsed: [],
                iterationsUsed: 0,
                toolCallRecords: [],
                successfulToolCalls: 0,
                failedToolCalls: 0,
                toolErrors: [error.message],
                success: false,
                error: error.message
            };
        }
    }

    async storeMemoryValue(
        sessionId: string,
        key: string,
        value: unknown,
        ttlSeconds?: number
    ): Promise<{ success: boolean; key: string; expiresInSeconds?: number; error?: string }> {
        await this.initialize();
        const args: Record<string, unknown> = { key, value };
        if (ttlSeconds !== undefined) {
            args.ttl_seconds = ttlSeconds;
        }
        const result = await mcpClient.callTool('memory_store', args, sessionId);
        const parsed = this.asRecord(result.parsed);
        if (!parsed) {
            return { success: false, key, error: 'Invalid memory_store response' };
        }

        const response: { success: boolean; key: string; expiresInSeconds?: number; error?: string } = {
            success: Boolean(parsed.success),
            key: String(parsed.key ?? key)
        };

        if (typeof parsed.expiresInSeconds === 'number') {
            response.expiresInSeconds = parsed.expiresInSeconds;
        }
        if (typeof parsed.error === 'string') {
            response.error = parsed.error;
        }

        return response;
    }

    async retrieveMemoryValue(
        sessionId: string,
        key: string
    ): Promise<{ found: boolean; value: unknown; availableKeys?: string[] }> {
        await this.initialize();
        const result = await mcpClient.callTool('memory_retrieve', { key }, sessionId);
        const parsed = this.asRecord(result.parsed);
        if (!parsed) {
            return { found: false, value: null };
        }

        const response: { found: boolean; value: unknown; availableKeys?: string[] } = {
            found: Boolean(parsed.found),
            value: parsed.value
        };

        if (Array.isArray(parsed.availableKeys)) {
            response.availableKeys = parsed.availableKeys.filter((v): v is string => typeof v === 'string');
        }

        return response;
    }

    async appendMemoryStep(
        sessionId: string,
        summary: string,
        data?: unknown
    ): Promise<{ success: boolean; stepNumber?: number; totalSteps?: number; error?: string }> {
        await this.initialize();
        const args: Record<string, unknown> = { summary };
        if (data !== undefined) {
            args.data = data;
        }

        const result = await mcpClient.callTool('memory_append_step', args, sessionId);
        const parsed = this.asRecord(result.parsed);
        if (!parsed) {
            return { success: false, error: 'Invalid memory_append_step response' };
        }

        const response: { success: boolean; stepNumber?: number; totalSteps?: number; error?: string } = {
            success: Boolean(parsed.success)
        };

        if (typeof parsed.stepNumber === 'number') {
            response.stepNumber = parsed.stepNumber;
        }
        if (typeof parsed.totalSteps === 'number') {
            response.totalSteps = parsed.totalSteps;
        }
        if (typeof parsed.error === 'string') {
            response.error = parsed.error;
        }

        return response;
    }

    async listMemoryKeys(
        sessionId: string
    ): Promise<{ keys: string[]; stepCount: number; sessionActive: boolean }> {
        await this.initialize();
        const result = await mcpClient.callTool('memory_list_keys', {}, sessionId);
        const parsed = this.asRecord(result.parsed);
        if (!parsed) {
            return { keys: [], stepCount: 0, sessionActive: false };
        }

        return {
            keys: Array.isArray(parsed.keys)
                ? parsed.keys.filter((v): v is string => typeof v === 'string')
                : [],
            stepCount: typeof parsed.stepCount === 'number' ? parsed.stepCount : 0,
            sessionActive: Boolean(parsed.sessionActive)
        };
    }

    private resolveSessionId(options?: MCPQueryOptions): string {
        return (
            options?.sessionId ||
            options?.conversationId ||
            (typeof options?.parameters?.session_id === 'string' ? options.parameters.session_id : undefined) ||
            randomUUID()
        );
    }

    private buildConversationHistory(
        history?: Array<{ role: 'user' | 'assistant'; content: string }>
    ): ChatMessage[] {
        if (!history || history.length === 0) {
            return [];
        }

        return history
            .filter((message) => message.content && (message.role === 'user' || message.role === 'assistant'))
            .map((message) => ({ role: message.role, content: message.content }));
    }

    private buildSystemPrompt(sessionId: string): string {
        return `You are an MCP-first assistant using a ReAct workflow.

Session ID: ${sessionId}

Rules:
- Think through the task step-by-step internally, but do not expose hidden reasoning.
- Use tools whenever factual data, calculations, or external state is needed.
- Use only tools that are available in this session.
- For multi-step tasks, persist key progress and final outputs using memory_* tools (if available) with the same session_id.
- If a tool fails, adjust inputs and continue. Do not fabricate tool results.
- Ask for clarification only when a required parameter is genuinely missing.
- Produce a direct final answer that includes concrete results from tool outputs.`;
    }

    private buildStepSystemPrompt(sessionId: string): string {
        return `You are executing a single step in a multi-step analysis plan.

Session ID: ${sessionId}

Rules:
- Focus ONLY on the specific step instruction given. Do not try to answer the full question.
- Use tools to gather data or perform the action described in the step.
- Choose tools that match the step objective:
  - GitHub repository/code analysis -> get_repository_code
  - Confluence documentation/search -> search_confluence or confluence_* tools
  - Structured data/metrics analysis -> text2sql_* tools
- Avoid mutating tools unless the step explicitly requests creation/update actions.
- If using text2sql_* tools, prefer smaller, focused SQL operations over one large complex query.
- If the step input artifacts already contain schema/domain/filter context, reuse those inputs and avoid re-calling discovery/schema/domain tools unless required.
- Be concise in your response — summarize what you found/did.
- If a tool fails, try an alternative approach or report the failure clearly.
- Do NOT use memory_* tools — the orchestrator handles memory externally.
- Return factual results from tool outputs without embellishment.`;
    }

    /**
     * Enriches tool arguments for step execution (only injects session_id for memory tools)
     */
    private enrichToolArgumentsForStep(
        toolName: string,
        baseArgs: Record<string, unknown>,
        sessionId: string
    ): Record<string, unknown> {
        if (toolName.startsWith('memory_')) {
            return { ...baseArgs, session_id: sessionId };
        }
        return baseArgs;
    }

    private normalizeAssistantToolCalls(rawToolCalls: unknown): Array<{
        id: string;
        type: 'function';
        function: { name: string; arguments: string };
    }> {
        if (!Array.isArray(rawToolCalls)) {
            return [];
        }

        return rawToolCalls
            .filter(
                (toolCall): toolCall is {
                    id?: string;
                    type?: string;
                    function?: { name?: string; arguments?: string };
                } =>
                    !!toolCall &&
                    typeof toolCall === 'object' &&
                    'function' in toolCall &&
                    !!toolCall.function &&
                    typeof toolCall.function === 'object' &&
                    typeof toolCall.function.name === 'string'
            )
            .map((toolCall) => ({
                id: toolCall.id ?? randomUUID(),
                type: 'function' as const,
                function: {
                    name: toolCall.function!.name!,
                    arguments: typeof toolCall.function!.arguments === 'string' ? toolCall.function!.arguments : '{}'
                }
            }));
    }

    private parseToolArguments(rawArguments: string): Record<string, unknown> {
        if (!rawArguments || rawArguments.trim().length === 0) {
            return {};
        }

        try {
            const parsed = JSON.parse(rawArguments);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                throw new Error('Tool arguments must be a JSON object.');
            }
            return parsed as Record<string, unknown>;
        } catch (error: any) {
            throw new Error(`Invalid tool arguments JSON: ${error.message}`);
        }
    }

    private enrichToolArguments(
        toolName: string,
        baseArgs: Record<string, unknown>,
        options?: MCPQueryOptions
    ): Record<string, unknown> {
        const mergedArgs: Record<string, unknown> = {
            ...baseArgs,
            ...(options?.parameters ?? {})
        };

        if (toolName === 'get_repository_code') {
            if (options?.maxTokensPerChunk !== undefined && mergedArgs.maxTokensPerChunk === undefined) {
                mergedArgs.maxTokensPerChunk = options.maxTokensPerChunk;
            }
            if (options?.excludePatterns && mergedArgs.excludePatterns === undefined) {
                mergedArgs.excludePatterns = options.excludePatterns;
            }
        }

        return mergedArgs;
    }

    private async synthesizeFinalAnswer(messages: ChatMessage[], options?: MCPQueryOptions): Promise<string> {
        const synthesisPrompt: ChatMessage = {
            role: 'user',
            content: 'Now provide the final response to the user using the tool outputs above. Be explicit and concise.'
        };

        const completionOptions: ChatCompletionOptions = {
            temperature: options?.temperature ?? 0.2
        };
        if (options?.maxTokens !== undefined) {
            completionOptions.maxTokens = options.maxTokens;
        }

        const synthesis = await azureOpenAIService.getChatCompletion(
            [...messages, synthesisPrompt],
            completionOptions
        );

        if (typeof synthesis === 'string') {
            return synthesis;
        }

        return synthesis?.choices?.[0]?.message?.content ?? 'I completed the tool workflow but could not produce a final response.';
    }

    private toToolMessageContent(toolOutput: unknown): string {
        if (typeof toolOutput === 'string') {
            return toolOutput;
        }

        const serialized = JSON.stringify(toolOutput ?? null);
        if (serialized.length <= 20000) {
            return serialized;
        }

        return `${serialized.substring(0, 20000)}...(truncated)`;
    }

    private asRecord(value: unknown): Record<string, unknown> | null {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            return null;
        }
        return value as Record<string, unknown>;
    }

    private getToolSemanticError(value: unknown): string | null {
        const parsed = this.asRecord(value);
        if (!parsed) {
            return null;
        }

        if (typeof parsed.success === 'boolean') {
            if (parsed.success) {
                return null;
            }
            if (typeof parsed.error === 'string' && parsed.error.trim().length > 0) {
                return parsed.error;
            }
            return 'Tool returned success=false.';
        }

        return null;
    }

    private extractSources(toolCalls: ToolCallRecord[]): MCPSourceReference[] {
        const sources: MCPSourceReference[] = [];

        for (const call of toolCalls) {
            const output = call.output;
            if (!output || typeof output !== 'object') {
                continue;
            }

            const outputRecord = output as Record<string, unknown>;
            if (Array.isArray(outputRecord.sources)) {
                for (const source of outputRecord.sources) {
                    if (source && typeof source === 'object') {
                        const sourceRecord = source as Record<string, unknown>;
                        const normalizedSource: MCPSourceReference = {};

                        if (typeof sourceRecord.title === 'string') normalizedSource.title = sourceRecord.title;
                        if (typeof sourceRecord.url === 'string') normalizedSource.url = sourceRecord.url;
                        if (typeof sourceRecord.snippet === 'string') normalizedSource.snippet = sourceRecord.snippet;
                        if (typeof sourceRecord.score === 'number') normalizedSource.score = sourceRecord.score;
                        if (typeof sourceRecord.summary === 'string') normalizedSource.summary = sourceRecord.summary;

                        if (Object.keys(normalizedSource).length > 0) {
                            sources.push(normalizedSource);
                        }
                    }
                }
                continue;
            }

            if (typeof outputRecord.webUrl === 'string' || typeof outputRecord.url === 'string') {
                const normalizedSource: MCPSourceReference = {
                    title: typeof outputRecord.title === 'string' ? outputRecord.title : call.toolName,
                    url: typeof outputRecord.webUrl === 'string' ? outputRecord.webUrl : outputRecord.url as string
                };

                if (typeof outputRecord.message === 'string') {
                    normalizedSource.summary = outputRecord.message;
                }

                sources.push(normalizedSource);
            }
        }

        return sources;
    }
}

export const mcpService = new MCPService();

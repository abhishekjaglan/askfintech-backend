/**
 * DagExecutorService — Kahn's-algorithm level-order executor for the
 * text-to-SQL DAG. Independent nodes at the same dependency level run
 * concurrently (`Promise.allSettled`); a node that exhausts its repair
 * attempts is marked failed and every node that transitively depends on it
 * is marked skipped WITHOUT running — sibling branches are unaffected. There
 * is no whole-plan replan: failures are always handled at the single-node
 * level, per the plan.
 */

import { mcpClient } from '../../rag/mcpClient.js';
import { azureOpenAIService } from '../../../shared/utils/azureOpenAI.js';
import type { ChatCompletionMessage } from '../../../shared/utils/azureOpenAI.js';
import { logger } from '../../../shared/utils/logger.js';
import type { DagNode, DagPlan, SqlGenerationResult } from '../../../shared/types/dag.types.js';
import type { SSEEmitter } from '../../../shared/types/sse.types.js';
import type { ResolvedTableContext } from './runTrackerService.js';
import { runTrackerService } from './runTrackerService.js';
import { schemaResolutionService } from './schemaResolutionService.js';
import { parseJsonCompletion } from './dagJsonUtil.js';
import { resolveGranularity, buildGranularityInstruction } from './granularityResolver.js';

const MAX_SCHEMA_ESCALATIONS_PER_NODE = 2;

interface SqlQueryOutput {
    sql: string;
    columns: string[];
    rows: Record<string, unknown>[];
    rowCount: number;
    truncated: boolean;
}

export interface DagExecutionContext {
    runId: string;
    conversationId: string;
    userQuery: string;
    /** Primary table(s) selected by the user, already resolved (schema + business rules). */
    rootContext: Map<string, ResolvedTableContext>;
    /** Every table name the generated SQL is allowed to reference (primary + supporting), for the MCP allowlist gate. */
    allowedTables: string[];
    /** Supporting-table names available for on-demand fetch_related_schema escalation. */
    supportingTableKeys: string[];
    emitter: SSEEmitter;
}

export interface DagExecutionResult {
    completedNodes: number;
    failedNodes: number;
    skippedNodes: number;
    finalAnswer: string;
    /** SQL + row counts for every successfully-executed sql_query node, surfaced to the user as source citations. */
    queries: Array<{ sql: string; rowCount: number }>;
}

type NodeOutcome = { status: 'completed'; output: unknown } | { status: 'failed'; error: string };

export class DagExecutorService {
    private readonly mcp = mcpClient;
    private readonly openAI = azureOpenAIService;
    private readonly runTracker = runTrackerService;
    private readonly schemaResolution = schemaResolutionService;

    async execute(plan: DagPlan, ctx: DagExecutionContext): Promise<DagExecutionResult> {
        const nodesById = new Map(plan.nodes.map((n) => [n.id, n]));
        const dependents = new Map<string, string[]>();
        const inDegree = new Map<string, number>();
        for (const node of plan.nodes) {
            inDegree.set(node.id, node.dependsOn.length);
            for (const depId of node.dependsOn) {
                if (!dependents.has(depId)) dependents.set(depId, []);
                dependents.get(depId)!.push(node.id);
            }
        }

        const outputByNodeId = new Map<string, unknown>();
        const failedAncestor = new Set<string>();
        let completed = 0;
        let failed = 0;
        let skipped = 0;

        let readyIds = plan.nodes.filter((n) => inDegree.get(n.id) === 0).map((n) => n.id);

        while (readyIds.length > 0) {
            const toExecute = readyIds.filter((id) => !failedAncestor.has(id));
            const toSkip = readyIds.filter((id) => failedAncestor.has(id));

            for (const id of toSkip) {
                const node = nodesById.get(id)!;
                node.status = 'skipped';
                node.skippedReason = 'Upstream dependency failed';
                skipped++;
                ctx.emitter.emit({ type: 'node_skipped', nodeId: id, reason: node.skippedReason });
                await this.runTracker.markNodeStatus(ctx.runId, id, 'skipped', { error: node.skippedReason });
            }

            const results = await Promise.allSettled(
                toExecute.map((id) => this.executeNode(nodesById.get(id)!, ctx, outputByNodeId))
            );

            const resolvedThisRound = [...toSkip];
            toExecute.forEach((id, i) => {
                const settled = results[i]!;
                const outcome: NodeOutcome =
                    settled.status === 'fulfilled' ? settled.value : { status: 'failed', error: settled.reason?.message ?? String(settled.reason) };
                const node = nodesById.get(id)!;

                if (outcome.status === 'completed') {
                    node.status = 'completed';
                    outputByNodeId.set(id, outcome.output);
                    completed++;
                } else {
                    node.status = 'failed';
                    node.error = outcome.error;
                    failed++;
                }
                resolvedThisRound.push(id);
            });

            const nextReady: string[] = [];
            for (const id of resolvedThisRound) {
                const node = nodesById.get(id)!;
                for (const depId of dependents.get(id) ?? []) {
                    inDegree.set(depId, inDegree.get(depId)! - 1);
                    if (node.status === 'failed' || node.status === 'skipped' || failedAncestor.has(id)) {
                        failedAncestor.add(depId);
                    }
                    if (inDegree.get(depId) === 0) nextReady.push(depId);
                }
            }
            readyIds = nextReady;
        }

        // Safety net: an LLM-produced plan could (rarely) contain a cycle or a dangling
        // dependency id that never resolves. Anything still 'pending' at this point would
        // otherwise vanish silently from the final answer, so surface it as skipped.
        for (const node of plan.nodes) {
            if (node.status === 'pending') {
                node.status = 'skipped';
                node.skippedReason = 'Unresolved dependency (plan may contain a cycle or invalid dependsOn id)';
                skipped++;
                ctx.emitter.emit({ type: 'node_skipped', nodeId: node.id, reason: node.skippedReason });
                await this.runTracker.markNodeStatus(ctx.runId, node.id, 'skipped', { error: node.skippedReason });
            }
        }

        const synthesizeNode = plan.nodes.find((n) => n.type === 'synthesize');
        const finalAnswer =
            synthesizeNode && synthesizeNode.status === 'completed'
                ? (outputByNodeId.get(synthesizeNode.id) as string)
                : this.buildFailureAnswer(plan.nodes);

        const queries = plan.nodes
            .filter((n) => n.type === 'sql_query' && n.status === 'completed')
            .map((n) => {
                const output = outputByNodeId.get(n.id) as SqlQueryOutput;
                return { sql: output.sql, rowCount: output.rowCount };
            });

        return { completedNodes: completed, failedNodes: failed, skippedNodes: skipped, finalAnswer, queries };
    }

    private async executeNode(node: DagNode, ctx: DagExecutionContext, outputByNodeId: Map<string, unknown>): Promise<NodeOutcome> {
        node.status = 'running';
        ctx.emitter.emit({ type: 'node_started', nodeId: node.id, description: node.description });
        await this.runTracker.markNodeStatus(ctx.runId, node.id, 'running');

        try {
            const outcome = await this.dispatch(node, ctx, outputByNodeId);
            if (outcome.status === 'completed') {
                ctx.emitter.emit({ type: 'node_completed', nodeId: node.id, summary: this.summarize(node, outcome.output) });
                await this.runTracker.markNodeStatus(ctx.runId, node.id, 'completed', { output: outcome.output, attempt: node.attempt });
            } else {
                // A node can fail via a normal return value (e.g. executeSqlQueryNode
                // exhausting its repair attempts) without ever throwing — this branch
                // was previously missing, leaving the node stuck at 'running' in the
                // durable tracker forever even though its in-memory status (used for
                // cascade-skip) was set correctly. Persist it here too.
                await this.runTracker.markNodeStatus(ctx.runId, node.id, 'failed', { error: outcome.error, attempt: node.attempt });
            }
            return outcome;
        } catch (error: any) {
            const message = error.message ?? String(error);
            logger.error(`❌ DAG node '${node.id}' (${node.type}) threw unexpectedly: ${message}`);
            await this.runTracker.markNodeStatus(ctx.runId, node.id, 'failed', { error: message, attempt: node.attempt });
            return { status: 'failed', error: message };
        }
    }

    private dispatch(node: DagNode, ctx: DagExecutionContext, outputByNodeId: Map<string, unknown>): Promise<NodeOutcome> {
        switch (node.type) {
            case 'sql_query':
                return this.executeSqlQueryNode(node, ctx);
            case 'fetch_related_schema':
                return this.executeFetchRelatedSchemaNode(node, ctx);
            case 'synthesize':
                return this.executeSynthesizeNode(node, ctx, outputByNodeId);
            default:
                return Promise.resolve({ status: 'failed', error: `Unknown node type: ${node.type}` });
        }
    }

    // ------------------------------------------------------------------
    // sql_query — plain-completion SQL generation, deterministic validate/execute, bounded repair
    // ------------------------------------------------------------------

    private async executeSqlQueryNode(node: DagNode, ctx: DagExecutionContext): Promise<NodeOutcome> {
        const extraContext: ResolvedTableContext[] = [];
        let lastError: string | undefined;
        let escalations = 0;

        for (let attempt = 1; attempt <= node.maxAttempts; ) {
            node.attempt = attempt;
            const generation = await this.generateSql(node, ctx, extraContext, lastError);

            if (generation.needsSchemaFor) {
                const tableKey = generation.needsSchemaFor;
                if (escalations >= MAX_SCHEMA_ESCALATIONS_PER_NODE || !ctx.supportingTableKeys.includes(tableKey)) {
                    lastError = `'${tableKey}' is not an available related table for this question — do not reference it.`;
                    attempt++;
                    continue;
                }
                ctx.emitter.emit({ type: 'node_progress', nodeId: node.id, detail: `Fetching schema for related table '${tableKey}'` });
                try {
                    const resolved = await this.schemaResolution.resolveTable(ctx.conversationId, tableKey);
                    extraContext.push(resolved);
                    escalations++;
                } catch (error: any) {
                    // Same recovery path as a failed validate/execute: feed the real error
                    // back and let the next generation attempt try again, rather than
                    // letting this bypass the repair loop and fail the whole node outright.
                    lastError = `Could not resolve schema for '${tableKey}': ${error.message}`;
                    attempt++;
                }
                continue; // a successful escalation does not consume an attempt
            }

            if (!generation.sql) {
                // Malformed model output (neither `sql` nor `needsSchemaFor`) — treat as a
                // failed attempt with a clear error rather than crashing the whole node.
                lastError = 'Model response included neither "sql" nor "needsSchemaFor".';
                attempt++;
                continue;
            }
            const sql = generation.sql;
            ctx.emitter.emit({ type: 'node_progress', nodeId: node.id, detail: 'Validating SQL' });
            const validation = await this.mcp.callTool('text2sql_validate_query', { sql, allowed_tables: ctx.allowedTables });
            const validationResult = validation.parsed as { isValid: boolean; errors: string[]; complexity?: { score: number; reasons: string[] } };

            if (!validationResult.isValid) {
                lastError = validationResult.errors.join('; ');
                const willRetry = attempt < node.maxAttempts;
                ctx.emitter.emit({ type: 'node_failed', nodeId: node.id, error: lastError, attempt, willRetry });
                attempt++;
                continue;
            }

            ctx.emitter.emit({ type: 'node_progress', nodeId: node.id, detail: 'Executing SQL' });
            const execution = await this.mcp.callTool('text2sql_execute_query', { sql, allowed_tables: ctx.allowedTables });
            const executionResult = execution.parsed as
                | { success: true; columns: string[]; rows: Record<string, unknown>[]; rowCount: number; truncated: boolean }
                | { success: false; error: string };

            if (executionResult.success) {
                const output: SqlQueryOutput = {
                    sql,
                    columns: executionResult.columns,
                    rows: executionResult.rows,
                    rowCount: executionResult.rowCount,
                    truncated: executionResult.truncated,
                };
                if (validationResult.complexity) {
                    logger.debug(`📊 Node '${node.id}' complexity: ${validationResult.complexity.score}/10 (${validationResult.complexity.reasons.join(', ')})`);
                }
                return { status: 'completed', output };
            }

            lastError = executionResult.error;
            const willRetry = attempt < node.maxAttempts;
            ctx.emitter.emit({ type: 'node_failed', nodeId: node.id, error: lastError, attempt, willRetry });
            attempt++;
        }

        return { status: 'failed', error: lastError ?? 'SQL generation failed for an unknown reason' };
    }

    private async generateSql(
        node: DagNode,
        ctx: DagExecutionContext,
        extraContext: ResolvedTableContext[],
        lastError: string | undefined
    ): Promise<SqlGenerationResult> {
        const allTables = [...ctx.rootContext.values(), ...extraContext];
        const tableContext = allTables
            .map((t) => {
                const columns = t.columns.map((c) => `  - ${c.name} (${c.dataType}${c.nullable ? ', nullable' : ''}): ${c.description}`).join('\n');
                const granularity = resolveGranularity(ctx.userQuery, t.tableName);
                const granularityLine = granularity ? `\n\n${buildGranularityInstruction(t.tableName, granularity)}` : '';
                return `### ${t.tableName}\n${t.description}\n\nColumns:\n${columns}\n\nBusiness rules:\n${t.domainKnowledge}${granularityLine}`;
            })
            .join('\n\n');

        const systemPrompt = `You are a PostgreSQL query writer for a financial reporting system. Given the schema and business rules below, write ONE SELECT query answering the specific sub-question. Respond with ONLY a JSON object, no markdown fences:
- If you have everything needed: {"sql": "<the SELECT query>"}
- If the business rules mention a supporting/lookup table not shown above that you genuinely need to JOIN to: {"needsSchemaFor": "<table_name>"}
Never invent column or table names beyond what is listed. Only SELECT statements — no other statement types.`;

        let userMessage = `Schema + business rules:\n\n${tableContext}\n\nSub-question: "${node.subQuestion ?? node.description}"`;
        if (lastError) {
            userMessage += `\n\nYour previous attempt failed with this error: ${lastError}\nFix the query and respond again in the same JSON format.`;
        }

        const messages: ChatCompletionMessage[] = [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userMessage },
        ];
        const responseText = await this.openAI.getChatCompletion(messages, { temperature: 0.1 });
        return parseJsonCompletion<SqlGenerationResult>(responseText as string);
    }

    // ------------------------------------------------------------------
    // fetch_related_schema — deterministic, no LLM call
    // ------------------------------------------------------------------

    private async executeFetchRelatedSchemaNode(node: DagNode, ctx: DagExecutionContext): Promise<NodeOutcome> {
        const tableKey = node.relatedTableKey;
        if (!tableKey || !ctx.supportingTableKeys.includes(tableKey)) {
            return { status: 'failed', error: `'${tableKey}' is not a whitelisted supporting table for the selected dataset(s).` };
        }
        const resolved = await this.schemaResolution.resolveTable(ctx.conversationId, tableKey);
        return { status: 'completed', output: resolved };
    }

    // ------------------------------------------------------------------
    // synthesize — one plain completion over all completed sql_query outputs
    // ------------------------------------------------------------------

    private async executeSynthesizeNode(node: DagNode, ctx: DagExecutionContext, outputByNodeId: Map<string, unknown>): Promise<NodeOutcome> {
        const queryResults: string[] = [];
        const gaps: string[] = [];

        for (const depId of node.dependsOn) {
            const output = outputByNodeId.get(depId) as SqlQueryOutput | undefined;
            if (output) {
                queryResults.push(`Query: ${output.sql}\nResult (${output.rowCount} row(s)${output.truncated ? ', truncated to first 200' : ''}): ${JSON.stringify(output.rows.slice(0, 20))}`);
            } else {
                gaps.push(depId);
            }
        }

        if (queryResults.length === 0) {
            return { status: 'failed', error: 'No query results were available to synthesize an answer from.' };
        }

        const gapsNote = gaps.length > 0 ? `\n\nNote: ${gaps.length} planned step(s) did not complete successfully and are omitted above — acknowledge this honestly if it affects the completeness of the answer.` : '';

        const messages: ChatCompletionMessage[] = [
            {
                role: 'system',
                content:
                    'You are a financial data analyst assistant. Given SQL query results, answer the user\'s original question clearly and concisely in plain language. If some data is missing or a step failed, say so honestly rather than guessing or fabricating numbers.',
            },
            { role: 'user', content: `Original question: "${ctx.userQuery}"\n\n${queryResults.join('\n\n')}${gapsNote}` },
        ];
        const answer = await azureOpenAIService.getChatCompletion(messages, { temperature: 0.3 });
        return { status: 'completed', output: answer as string };
    }

    private summarize(node: DagNode, output: unknown): string {
        if (node.type === 'sql_query') {
            const o = output as SqlQueryOutput;
            return `Returned ${o.rowCount} row(s)`;
        }
        if (node.type === 'fetch_related_schema') {
            const o = output as ResolvedTableContext;
            return `Resolved schema for ${o.tableName}`;
        }
        return 'Completed';
    }

    /** Best-effort, honest answer when synthesis never ran — surfaces the actual failure/skip reasons instead of a generic message. */
    private buildFailureAnswer(nodes: DagNode[]): string {
        const failures = nodes.filter((n) => n.type !== 'synthesize' && n.status === 'failed' && n.error);
        if (failures.length === 0) {
            return 'I was unable to complete this request — one or more required steps failed. Please try rephrasing your question or narrowing its scope.';
        }
        const reasons = failures.map((n) => `- ${n.description || n.id}: ${n.error}`).join('\n');
        return `I couldn't complete this request. Here's what went wrong:\n${reasons}\n\nTry rephrasing your question or narrowing its scope.`;
    }
}

export const dagExecutorService = new DagExecutorService();

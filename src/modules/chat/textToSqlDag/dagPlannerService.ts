/**
 * DagPlannerService — the single planning LLM call for the text-to-SQL DAG engine.
 *
 * Takes already-resolved schema/domain-knowledge (see schemaResolutionService —
 * fetched with zero LLM involvement) and asks the model, in one plain completion,
 * to emit a full dependency graph of sql_query/fetch_related_schema/synthesize
 * nodes. Root schema-fetch nodes for the user-selected tables are NOT part of
 * this output — they're already resolved before planning starts and injected
 * here as context, so the model only ever plans the work that's actually
 * conditional on the question.
 */

import { randomUUID } from 'node:crypto';
import { azureOpenAIService } from '../../../shared/utils/azureOpenAI.js';
import type { ChatCompletionMessage } from '../../../shared/utils/azureOpenAI.js';
import type { DagNode, DagNodeType, DagPlan } from '../../../shared/types/dag.types.js';
import type { ResolvedTableContext } from './runTrackerService.js';
import { parseJsonCompletion } from './dagJsonUtil.js';
import { resolveGranularity, buildGranularityInstruction } from './granularityResolver.js';

const VALID_NODE_TYPES = new Set<DagNodeType>(['sql_query', 'fetch_related_schema', 'synthesize']);

interface RawPlanNode {
    id?: unknown;
    type?: unknown;
    description?: unknown;
    dependsOn?: unknown;
    outputKey?: unknown;
    relatedTableKey?: unknown;
    subQuestion?: unknown;
}

export class DagPlannerService {
    private readonly openAI = azureOpenAIService;

    async createPlan(
        userQuery: string,
        resolvedTables: Map<string, ResolvedTableContext>,
        maxNodes: number,
        maxAttemptsPerNode: number,
        conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>
    ): Promise<DagPlan> {
        const messages = this.buildMessages(userQuery, resolvedTables, maxNodes, conversationHistory);
        const responseText = await this.openAI.getChatCompletion(messages, { temperature: 0.1 });

        const parsed = parseJsonCompletion<{ reasoning?: unknown; nodes?: RawPlanNode[] }>(responseText as string);

        const nodes = this.normalizeNodes(parsed.nodes ?? [], maxNodes, maxAttemptsPerNode);
        return {
            reasoning: typeof parsed.reasoning === 'string' ? parsed.reasoning : 'Plan generated.',
            nodes,
        };
    }

    private buildMessages(
        userQuery: string,
        resolvedTables: Map<string, ResolvedTableContext>,
        maxNodes: number,
        conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>
    ): ChatCompletionMessage[] {
        const tableContext = Array.from(resolvedTables.values())
            .map((t) => {
                const columns = t.columns.map((c) => `  - ${c.name} (${c.dataType}${c.nullable ? ', nullable' : ''}): ${c.description}`).join('\n');
                const granularity = resolveGranularity(userQuery, t.tableName);
                const granularityLine = granularity ? `\n\n${buildGranularityInstruction(t.tableName, granularity)}` : '';
                return `### ${t.tableName}\n${t.description}\n\nColumns:\n${columns}\n\nBusiness rules:\n${t.domainKnowledge}${granularityLine}`;
            })
            .join('\n\n');


        const systemPrompt = `You are a SQL planning engine for a financial reporting system. Given a user question and the resolved schema + business rules for the table(s) already selected by the user, produce a JSON execution plan: a directed acyclic graph of nodes.

Node types:
- "sql_query": one PostgreSQL SELECT query answering a specific sub-question. Break a complex question into multiple sql_query nodes only when it genuinely helps (e.g. resolve distinct dimension values first, then run a follow-up aggregate); do not create more nodes than necessary.
- "fetch_related_schema": fetch schema for a supporting/lookup table named in the business rules above (set relatedTableKey to its table name), only if a sql_query node actually needs to JOIN to it. Must appear in a dependent sql_query node's dependsOn.
- "synthesize": always exactly one, always the last node, dependsOn every sql_query node.

Rules:
- Maximum ${maxNodes} nodes total.
- Every node needs a unique "id" (e.g. "n1", "n2"), a "dependsOn" array of node ids that must finish first ([] if none), and an "outputKey" (short snake_case name for its result).
- sql_query nodes need "subQuestion" (the specific question this query answers).
- fetch_related_schema nodes need "relatedTableKey".
- Do not invent columns or tables beyond what's listed above and what business rules explicitly name as a related table.
- Respond with ONLY a JSON object, no markdown fences: { "reasoning": string, "nodes": [...] }`;

        const userMessage = `Selected table context:\n\n${tableContext}\n\nUser question: "${userQuery}"`;

        const messages: ChatCompletionMessage[] = [{ role: 'system', content: systemPrompt }];
        for (const turn of conversationHistory ?? []) {
            messages.push({ role: turn.role, content: turn.content });
        }
        messages.push({ role: 'user', content: userMessage });
        return messages;
    }

    private normalizeNodes(raw: RawPlanNode[], maxNodes: number, maxAttemptsPerNode: number): DagNode[] {
        const capped = raw.slice(0, maxNodes);
        const nodes: DagNode[] = [];

        for (const r of capped) {
            const type = typeof r.type === 'string' && VALID_NODE_TYPES.has(r.type as DagNodeType) ? (r.type as DagNodeType) : null;
            if (!type) continue; // skip anything malformed rather than failing the whole plan

            nodes.push({
                id: typeof r.id === 'string' && r.id.length > 0 ? r.id : randomUUID(),
                type,
                description: typeof r.description === 'string' ? r.description : '',
                dependsOn: Array.isArray(r.dependsOn) ? r.dependsOn.filter((d): d is string => typeof d === 'string') : [],
                outputKey: typeof r.outputKey === 'string' && r.outputKey.length > 0 ? r.outputKey : `node_${nodes.length + 1}`,
                relatedTableKey: typeof r.relatedTableKey === 'string' ? r.relatedTableKey : undefined,
                subQuestion: typeof r.subQuestion === 'string' ? r.subQuestion : undefined,
                status: 'pending',
                attempt: 0,
                // Only sql_query nodes benefit from a repair retry (a different LLM completion can
                // produce different SQL); fetch_related_schema/synthesize are deterministic or
                // read-only, so retrying them verbatim wouldn't change the outcome.
                maxAttempts: type === 'sql_query' ? maxAttemptsPerNode : 1,
            });
        }

        if (!nodes.some((n) => n.type === 'synthesize')) {
            nodes.push({
                id: randomUUID(),
                type: 'synthesize',
                description: 'Synthesize the final answer from all completed query results.',
                dependsOn: nodes.filter((n) => n.type === 'sql_query').map((n) => n.id),
                outputKey: 'final_answer',
                status: 'pending',
                attempt: 0,
                maxAttempts: 1,
            });
        }

        return nodes;
    }
}

export const dagPlannerService = new DagPlannerService();

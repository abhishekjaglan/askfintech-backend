/**
 * SchemaResolutionService — resolves schema + domain-knowledge context for
 * physical tables with ZERO LLM calls. The DAG planner's root context is always
 * pre-resolved here (deterministically, before any planning LLM call), so the
 * model never has to "decide" to fetch schema — and results are cached per
 * conversation so a second question in the same chat doesn't re-fetch.
 */

import { mcpClient } from '../../rag/mcpClient.js';
import { logger } from '../../../shared/utils/logger.js';
import { runTrackerService, type ResolvedTableContext } from './runTrackerService.js';

interface GetSchemaToolResponse {
    table: string;
    description: string;
    columns: Array<{ name: string; dataType: string; nullable: boolean; description: string }>;
    relatedTables: string[];
}

interface GetDomainKnowledgeToolResponse {
    table: string;
    rules: string;
}

export class SchemaResolutionService {
    private readonly mcp = mcpClient;
    private readonly runTracker = runTrackerService;

    /** Resolve context for every table in `tableNames`, cache-checked, fetching misses concurrently. */
    async resolveTables(conversationId: string, tableNames: string[]): Promise<Map<string, ResolvedTableContext>> {
        const resolved = new Map<string, ResolvedTableContext>();

        const results = await Promise.all(
            tableNames.map(async (tableName) => {
                const cached = await this.runTracker.getCachedTableContext(conversationId, tableName);
                if (cached) return cached;
                return this.fetchAndCache(conversationId, tableName);
            })
        );

        tableNames.forEach((tableName, i) => resolved.set(tableName, results[i]!));
        return resolved;
    }

    /** Resolve a single table on demand (the "related table" escalation path). */
    async resolveTable(conversationId: string, tableName: string): Promise<ResolvedTableContext> {
        const cached = await this.runTracker.getCachedTableContext(conversationId, tableName);
        if (cached) return cached;
        return this.fetchAndCache(conversationId, tableName);
    }

    private async fetchAndCache(conversationId: string, tableName: string): Promise<ResolvedTableContext> {
        const [schemaResult, domainResult] = await Promise.all([
            this.mcp.callTool('text2sql_get_schema', { table_name: tableName }),
            this.mcp.callTool('text2sql_get_domain_knowledge', { table_name: tableName }),
        ]);

        const schema = schemaResult.parsed as GetSchemaToolResponse;
        const domain = domainResult.parsed as GetDomainKnowledgeToolResponse;

        const context: ResolvedTableContext = {
            tableName: schema.table,
            description: schema.description,
            columns: schema.columns,
            domainKnowledge: domain.rules,
        };

        await this.runTracker.setCachedTableContext(conversationId, tableName, context);
        logger.debug(`📐 Resolved schema+domain-knowledge for '${tableName}' (${schema.columns.length} columns)`);
        return context;
    }
}

export const schemaResolutionService = new SchemaResolutionService();

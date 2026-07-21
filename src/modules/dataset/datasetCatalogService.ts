/**
 * DatasetCatalogService
 *
 * Thin cache in front of the `text2sql_list_datasets` MCP tool — the dataset
 * manifest (backend/src/mcp/text2sql/src/utils/datasetManifest.ts) is the single
 * source of truth for selectable datasets; this service is NOT a second copy of
 * that data, it just avoids re-fetching it over MCP on every request. The
 * manifest only changes on deploy, so a process-lifetime cache (no TTL) is
 * sufficient — a fresh process naturally picks up manifest changes.
 */

import { mcpClient } from '../rag/mcpClient.js';
import { logger } from '../../shared/utils/logger.js';

export interface DatasetSummary {
    key: string;
    displayName: string;
    description: string;
}

interface DatasetCatalogEntry extends DatasetSummary {
    primaryTables: string[];
    supportingTables: string[];
}

interface ListDatasetsToolResponse {
    datasets: DatasetCatalogEntry[];
}

export class DatasetCatalogService {
    private readonly mcp = mcpClient;
    private entries: DatasetCatalogEntry[] | null = null;
    private loadPromise: Promise<DatasetCatalogEntry[]> | null = null;

    /** Frontend-facing dataset list (picker options). */
    async listDatasets(): Promise<DatasetSummary[]> {
        const entries = await this.ensureLoaded();
        return entries.map(({ key, displayName, description }) => ({ key, displayName, description }));
    }

    /** Union of primary tables across the given dataset keys. Throws on an unknown key. */
    async getPrimaryTables(datasetKeys: string[]): Promise<string[]> {
        const entries = await this.ensureLoaded();
        const tables = new Set<string>();
        for (const key of datasetKeys) {
            const entry = entries.find((e) => e.key === key);
            if (!entry) {
                const available = entries.map((e) => e.key).join(', ');
                throw new Error(`Unknown dataset key: '${key}'. Available: ${available}`);
            }
            entry.primaryTables.forEach((t) => tables.add(t));
        }
        return Array.from(tables);
    }

    /** Supporting (JOIN-whitelisted) table names for a given primary table. */
    async getSupportingTables(primaryTableName: string): Promise<string[]> {
        const entries = await this.ensureLoaded();
        const entry = entries.find((e) => e.primaryTables.includes(primaryTableName));
        return entry?.supportingTables ?? [];
    }

    private async ensureLoaded(): Promise<DatasetCatalogEntry[]> {
        if (this.entries) return this.entries;
        if (!this.loadPromise) {
            this.loadPromise = this.load();
        }
        return this.loadPromise;
    }

    private async load(): Promise<DatasetCatalogEntry[]> {
        try {
            const result = await this.mcp.callTool('text2sql_list_datasets', {});
            const parsed = result.parsed as ListDatasetsToolResponse;
            if (!parsed?.datasets?.length) {
                throw new Error('text2sql_list_datasets returned no datasets');
            }
            this.entries = parsed.datasets;
            logger.info(`✅ Dataset catalog loaded: ${this.entries.map((e) => e.key).join(', ')}`);
            return this.entries;
        } catch (error: any) {
            this.loadPromise = null; // allow a retry on the next call instead of caching a failure
            throw new Error(`Failed to load dataset catalog: ${error.message}`);
        }
    }
}

export const datasetCatalogService = new DatasetCatalogService();

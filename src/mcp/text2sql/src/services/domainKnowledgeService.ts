import type { GetDomainKnowledgeResponse } from "../types/types.js";
import { KNOWLEDGE } from "../utils/tableKnowledge.js";
import { DATASET_MANIFEST } from "../utils/datasetManifest.js";

export class DomainKnowledgeService {

    getDomainKnowledge(tableName: string, topic?: string): GetDomainKnowledgeResponse {
        const tableKnowledge = KNOWLEDGE[tableName];
        if (!tableKnowledge) {
            const fallback = this.buildSupportingTableFallback(tableName, topic);
            if (fallback) return fallback;
            const available = Object.keys(KNOWLEDGE).join(", ");
            throw new Error(`No domain knowledge for table '${tableName}'. Available: ${available}`);
        }

        if (topic) {
            const content = tableKnowledge[topic];
            if (!content) {
                const topics = Object.keys(tableKnowledge).join(", ");
                throw new Error(
                    `Topic '${topic}' not found for table '${tableName}'. Available topics: ${topics}. Use text2sql_list_domain_topics to discover valid topics first.`
                );
            }
            return { table: tableName, topic, rules: content };
        }

        // No topic specified — return all knowledge concatenated
        const allRules = Object.entries(tableKnowledge)
            .map(([t, content]) => `### Topic: ${t}\n\n${content}`)
            .join("\n\n---\n\n");

        return { table: tableName, topic: null, rules: allRules };
    }

    getAvailableTopics(tableName: string): string[] {
        const tableKnowledge = KNOWLEDGE[tableName];
        if (tableKnowledge) return Object.keys(tableKnowledge);
        return this.buildSupportingTableFallback(tableName) ? ["relationships"] : [];
    }

    /**
     * Supporting/lookup tables (e.g. employee_hierarchy) are never curated in
     * tableKnowledge.ts on purpose — per the dataset manifest's design goal,
     * a supporting table only needs its join hint + one-line description
     * authored ONCE, on the manifest itself, not duplicated into a second
     * KNOWLEDGE entry. Synthesize a response from that manifest data instead
     * of requiring redundant authorship (or, previously, throwing).
     */
    private buildSupportingTableFallback(tableName: string, topic?: string): GetDomainKnowledgeResponse | null {
        for (const dataset of DATASET_MANIFEST) {
            const ref = dataset.supportingTables.find((t) => t.tableKey === tableName);
            if (ref) {
                const rules = `## Relationship to ${dataset.primaryTables.join(", ")}\n\n${ref.description}\n\nJoin condition: ${ref.joinHint}`;
                return { table: tableName, topic: topic ?? "relationships", rules };
            }
        }
        return null;
    }
}

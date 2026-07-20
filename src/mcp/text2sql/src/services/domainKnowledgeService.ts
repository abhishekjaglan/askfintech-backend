import type { GetDomainKnowledgeResponse } from "../types/types.js";
import { KNOWLEDGE } from "../utils/tableKnowledge.js";

export class DomainKnowledgeService {

    getDomainKnowledge(tableName: string, topic?: string): GetDomainKnowledgeResponse {
        const tableKnowledge = KNOWLEDGE[tableName];
        if (!tableKnowledge) {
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
        if (!tableKnowledge) return [];
        return Object.keys(tableKnowledge);
    }
}

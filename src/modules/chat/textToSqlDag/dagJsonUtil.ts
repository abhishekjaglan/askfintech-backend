/**
 * Shared JSON-completion parsing for the DAG engine. Both the planner and the
 * per-node SQL-generation completions ask the model for a bare JSON object and
 * occasionally get one wrapped in a markdown fence despite instructions not to
 * — this strips that fence before parsing, in one place instead of two.
 */

export function parseJsonCompletion<T>(text: string): T {
    let cleaned = text.trim();
    if (cleaned.startsWith('```')) {
        cleaned = cleaned.replace(/^```(?:json)?\s*\n?/, '').replace(/\n?```\s*$/, '');
    }
    try {
        return JSON.parse(cleaned.trim()) as T;
    } catch (error: any) {
        throw new Error(`Model did not return valid JSON: ${error.message}`);
    }
}

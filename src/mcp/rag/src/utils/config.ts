import dotenv from 'dotenv';
import type { Config } from '../types/types.js';
dotenv.config();

export const config: Config = {
    AZURE_OPENAI_API_KEY: process.env.AZURE_OPENAI_KEY || '',
    AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT || '',
    AZURE_OPENAI_API_VERSION: process.env.AZURE_OPENAI_API_VERSION || '2024-08-01-preview',
    CHAT_DEPLOYMENT_NAME: process.env.AZURE_OPENAI_CHAT_MODEL_DEPLOYMENT || 'gpt-4o',
    EMBEDDING_DEPLOYMENT_NAME: process.env.AZURE_OPENAI_EMBEDDING_MODEL_DEPLOYMENT || 'text-embedding-ada-002',
    AZURE_SEARCH_ENDPOINT:
        process.env.AZURE_AI_SEARCH_FAI_ENDPOINT ||
        process.env.AZURE_SEARCH_ENDPOINT ||
        '',
    AZURE_SEARCH_API_KEY:
        process.env.AZURE_AI_SEARCH_FAI_API_KEY ||
        process.env.AZURE_SEARCH_API_KEY ||
        '',
    AZURE_SEARCH_INDEX: process.env.AZURE_SEARCH_INDEX || 'confluence-rag-index',
};

if (!config.AZURE_OPENAI_API_KEY) throw new Error('AZURE_OPENAI_KEY is required');
if (!config.AZURE_OPENAI_ENDPOINT) throw new Error('AZURE_OPENAI_ENDPOINT is required');
if (!config.AZURE_SEARCH_ENDPOINT) throw new Error('AZURE_SEARCH_ENDPOINT is required');
if (!config.AZURE_SEARCH_API_KEY) throw new Error('AZURE_SEARCH_API_KEY is required');

console.log('[RAG MCP] Configuration loaded');
console.log(`[RAG MCP] Search index: ${config.AZURE_SEARCH_INDEX}`);
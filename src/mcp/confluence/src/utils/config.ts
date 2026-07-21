import dotenv from 'dotenv';
import type { Config } from '../types/types.js';
dotenv.config();

export const config : Config = {
    // Confluence (V2 API)
    CONFLUENCE_BASE_URL: process.env.CONFLUENCE_BASE_URL || 'https://ncratleosengtools.atlassian.net/wiki/api/v2',
    CONFLUENCE_EMAIL: process.env.CONFLUENCE_EMAIL || '',
    CONFLUENCE_API_TOKEN: process.env.CONFLUENCE_API_TOKEN || '',
    // Azure OpenAI
    AZURE_OPENAI_API_KEY: process.env.AZURE_OPENAI_KEY || '',
    AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT || '',
    AZURE_OPENAI_API_VERSION: process.env.AZURE_OPENAI_API_VERSION || '2024-08-01-preview',
    CHAT_DEPLOYMENT_NAME: process.env.AZURE_OPENAI_CHAT_MODEL_DEPLOYMENT || 'gpt-4o',
}

// Validate required config
if (!config.CONFLUENCE_API_TOKEN) {
    console.error('[Confluence MCP Server] ❌ CONFLUENCE_API_TOKEN is required but not provided');
    throw new Error('CONFLUENCE_API_TOKEN environment variable is required');
}

if (!config.CONFLUENCE_EMAIL) {
    console.warn('[Confluence MCP Server] ⚠️ CONFLUENCE_EMAIL not provided, using default or will fail on API calls');
}

if (!config.AZURE_OPENAI_API_KEY) {
    console.error('[Confluence MCP Server] ❌ AZURE_OPENAI_API_KEY is required but not provided');
    throw new Error('AZURE_OPENAI_API_KEY environment variable is required');
}

if (!config.AZURE_OPENAI_ENDPOINT) {
    console.error('[Confluence MCP Server] ❌ AZURE_OPENAI_ENDPOINT is required but not provided');
    throw new Error('AZURE_OPENAI_ENDPOINT environment variable is required');
}

console.log('[Confluence MCP Server] ✅ Configuration loaded successfully');
console.log(`[Confluence MCP Server] Confluence Base URL: ${config.CONFLUENCE_BASE_URL}`);
console.log(`[Confluence MCP Server] Confluence Email: ${config.CONFLUENCE_EMAIL}`);
console.log(`[Confluence MCP Server] Azure OpenAI Endpoint: ${config.AZURE_OPENAI_ENDPOINT}`);
console.log(`[Confluence MCP Server] Chat Model: ${config.CHAT_DEPLOYMENT_NAME}`);
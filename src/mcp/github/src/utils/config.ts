import dotenv from 'dotenv';
import type { Config } from '../types/types.js';
dotenv.config();

export const config : Config = {
    GITHUB_BASE_URL: process.env.GITHUB_BASE_URL || 'https://api.github.com',
    GITHUB_TOKEN: process.env.GITHUB_TOKEN || '',
    GITHUB_ORG: process.env.GITHUB_ORG || '',
    // Azure OpenAI
    AZURE_OPENAI_API_KEY: process.env.AZURE_OPENAI_KEY || '',
    AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT || '',
    AZURE_OPENAI_API_VERSION: process.env.AZURE_OPENAI_API_VERSION || '2024-08-01-preview',
    CHAT_DEPLOYMENT_NAME: process.env.AZURE_OPENAI_CHAT_MODEL_DEPLOYMENT || 'gpt-4o',
}

// Validate required config
if (!config.GITHUB_TOKEN) {
    console.error('[Github MCP Server] ❌ GITHUB_TOKEN is required but not provided');
    throw new Error('GITHUB_TOKEN environment variable is required');
}

if (!config.GITHUB_ORG) {
    console.warn('[Github MCP Server] ⚠️ GITHUB_ORG not provided, using default or will fail on API calls');
}

if (!config.AZURE_OPENAI_API_KEY) {
    console.error('[Github MCP Server] ❌ AZURE_OPENAI_API_KEY is required but not provided');
    throw new Error('AZURE_OPENAI_API_KEY environment variable is required');
}

if (!config.AZURE_OPENAI_ENDPOINT) {
    console.error('[Github MCP Server] ❌ AZURE_OPENAI_ENDPOINT is required but not provided');
    throw new Error('AZURE_OPENAI_ENDPOINT environment variable is required');
}

console.log('[Github MCP Server] ✅ Configuration loaded successfully');
console.log(`[Github MCP Server] GitHub Org: ${config.GITHUB_ORG}`);
console.log(`[Github MCP Server] GitHub Base URL: ${config.GITHUB_BASE_URL}`);
console.log(`[Github MCP Server] Azure OpenAI Endpoint: ${config.AZURE_OPENAI_ENDPOINT}`);
console.log(`[Github MCP Server] Chat Model: ${config.CHAT_DEPLOYMENT_NAME}`);
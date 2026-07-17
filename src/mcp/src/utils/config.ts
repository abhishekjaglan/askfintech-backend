import dotenv from "dotenv";
dotenv.config();

interface Config {
    // GitHub
    GITHUB_BASE_URL: string;
    GITHUB_TOKEN: string;
    GITHUB_ORG: string;
    // Azure OpenAI
    AZURE_OPENAI_API_KEY: string;
    AZURE_OPENAI_ENDPOINT: string;
    AZURE_OPENAI_API_VERSION: string;
    CHAT_DEPLOYMENT_NAME: string;
    // Confluence
    CONFLUENCE_BASE_URL: string;
    CONFLUENCE_EMAIL: string;
    CONFLUENCE_API_TOKEN: string;
}

const config: Config = {
    // GitHub
    GITHUB_BASE_URL: process.env.GITHUB_BASE_URL || 'https://api.github.com',
    GITHUB_TOKEN: process.env.GITHUB_TOKEN || '',
    GITHUB_ORG: process.env.GITHUB_ORG || '',
    // Azure OpenAI
    AZURE_OPENAI_API_KEY: process.env.AZURE_OPENAI_KEY || '',
    AZURE_OPENAI_ENDPOINT: process.env.AZURE_OPENAI_ENDPOINT || '',
    AZURE_OPENAI_API_VERSION: process.env.AZURE_OPENAI_API_VERSION || '2024-08-01-preview',
    CHAT_DEPLOYMENT_NAME: process.env.AZURE_OPENAI_CHAT_MODEL_DEPLOYMENT || 'gpt-4o',
    // Confluence (V2 API)
    CONFLUENCE_BASE_URL: process.env.CONFLUENCE_BASE_URL || 'https://ncratleosengtools.atlassian.net/wiki/api/v2',
    CONFLUENCE_EMAIL: process.env.CONFLUENCE_EMAIL || '',
    CONFLUENCE_API_TOKEN: process.env.CONFLUENCE_API_TOKEN || ''
};

// Validate required config
if (!config.GITHUB_TOKEN) {
    console.error('[MCP] ❌ GITHUB_TOKEN is required but not provided');
    throw new Error('GITHUB_TOKEN environment variable is required');
}

if (!config.GITHUB_ORG) {
    console.warn('[MCP] ⚠️ GITHUB_ORG not provided, using default or will fail on API calls');
}

if (!config.AZURE_OPENAI_API_KEY) {
    console.error('[MCP] ❌ AZURE_OPENAI_API_KEY is required but not provided');
    throw new Error('AZURE_OPENAI_API_KEY environment variable is required');
}

if (!config.AZURE_OPENAI_ENDPOINT) {
    console.error('[MCP] ❌ AZURE_OPENAI_ENDPOINT is required but not provided');
    throw new Error('AZURE_OPENAI_ENDPOINT environment variable is required');
}

// Confluence config validation (warn only - tools won't work without them)
if (!config.CONFLUENCE_EMAIL || !config.CONFLUENCE_API_TOKEN) {
    console.warn('[MCP] ⚠️ CONFLUENCE_EMAIL or CONFLUENCE_API_TOKEN not provided - Confluence tools will fail');
}

console.log('[MCP] ✅ Configuration loaded successfully');
console.log(`[MCP] GitHub Org: ${config.GITHUB_ORG}`);
console.log(`[MCP] GitHub Base URL: ${config.GITHUB_BASE_URL}`);
console.log(`[MCP] Azure OpenAI Endpoint: ${config.AZURE_OPENAI_ENDPOINT}`);
console.log(`[MCP] Chat Model: ${config.CHAT_DEPLOYMENT_NAME}`);
console.log(`[MCP] Confluence Base URL: ${config.CONFLUENCE_BASE_URL}`);

export default config;


import { configDotenv } from "dotenv"
import path from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";

// Get __dirname equivalent in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

configDotenv();

export const config = {
    // app
    port: process.env.PORT,
    env: process.env.NODE_ENV,
    
    // Database - Three environment setup
    // 1. local/development: Uses Docker MongoDB (port 27017)
    // 2. test: Uses Azure Cosmos DB via Private Endpoint (auto-creates DB)
    // 3. production: Uses Azure Cosmos DB via Private Endpoint (auto-creates DB)
    cosmos_db_connection_string: (() => {
        const env = process.env.NODE_ENV || 'development';
        
        if (env === 'production') {
            return process.env.COSMOS_DB_PROD_CONNECTION_STRING;
        } else if (env === 'test') {
            return process.env.COSMOS_DB_TEST_CONNECTION_STRING;
        } else {
            // Local development - use Docker MongoDB
            return process.env.COSMOS_DB_LOCAL_CONNECTION_STRING || 
                   'mongodb://admin:password123@localhost:27017';
        }
    })(),
    
    cosmos_db_name: (() => {
        const env = process.env.NODE_ENV || 'development';
        
        if (env === 'production') {
            return process.env.COSMOS_DB_PROD_NAME || 'ragfindb';
        } else if (env === 'test') {
            return process.env.COSMOS_DB_TEST_NAME || 'ragfindb';
        } else {
            return process.env.COSMOS_DB_LOCAL_NAME || 'rag-db-local';
        }
    })(),
    // jwt
    jwt_secret: process.env.JWT_SECRET,
    
    // Azure OpenAI - Simplified
    azure_openai_endpoint: process.env.AZURE_OPENAI_ENDPOINT,
    azure_openai_key: process.env.AZURE_OPENAI_KEY,
    azure_openai_api_version: process.env.AZURE_OPENAI_API_VERSION,
    
    // Model deployments
    azure_openai_chat_model_deployment: process.env.AZURE_OPENAI_CHAT_MODEL_DEPLOYMENT,
    azure_openai_embedding_model: process.env.AZURE_OPENAI_EMBEDDING_MODEL,

    // AI Search - General (used for Confluence)
    azure_search_endpoint: process.env.AZURE_SEARCH_ENDPOINT,
    azure_search_api_key: process.env.AZURE_SEARCH_API_KEY,
    
    // AI Search - Confluence Index
    azure_search_confluence_index_name: process.env.AZURE_SEARCH_CONFLUENCE_INDEX_NAME || 'confluence-rag-index',
    
    // AI Search - Configuration
    azure_search_semantic_config_name: process.env.AZURE_SEARCH_SEMANTIC_CONFIG_NAME || 'confluence-semantic',
    azure_search_top_k: parseInt(process.env.AZURE_SEARCH_TOP_K || '5'),

    // Azure Blob Storage
    azure_blob_storage_connection_string_source: process.env.AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE,
    azure_blob_storage_connection_string_target: process.env.AZURE_BLOB_STORAGE_CONNECTION_STRING_TARGET,

    // Cron Schedules
    cron_schedule_close_task_data_load: process.env.CRON_SCHEDULE_CLOSE_TASK_DATA_LOAD || '*/10 * * * *',

    // MCP - Path resolves to build/mcp/src/index.js when running from build/utils/config.js
    jira_mcp_path: process.env.JIRA_MCP_PATH ||
    (process.env.DOCKER_ENV === 'true' 
        ? '/app/server/build/index.js'  // Server code copied into client container
        : path.join(__dirname, '..', 'mcp', 'src', 'index.js')
    ),
    
    // PostgreSQL - Month-End Close (Text-to-SQL)
    // Environment-based: development uses Docker, test/prod use Azure PostgreSQL or VM-hosted
    postgres_host: (() => {
        const env = process.env.NODE_ENV || 'development';
        if (env === 'production') {
            return process.env.POSTGRES_HOST;
        } else if (env === 'test') {
            return process.env.POSTGRES_HOST;
        } else {
            return process.env.POSTGRES_HOST || 'localhost';
        }
    })(),
    postgres_port: parseInt(process.env.POSTGRES_PORT || '5432'),
    postgres_user: (() => {
        const env = process.env.NODE_ENV || 'development';
        if (env === 'production') {
            return process.env.POSTGRES_USER || 'rag_readonly';
        } else if (env === 'test') {
            return process.env.POSTGRES_USER || 'rag_readonly';
        } else {
            return process.env.POSTGRES_USER || 'rag_user';
        }
    })(),
    postgres_password: (() => {
        const env = process.env.NODE_ENV || 'development';
        if (env === 'production') {
            return process.env.POSTGRES_PASSWORD;
        } else if (env === 'test') {
            return process.env.POSTGRES_PASSWORD;
        } else {
            return process.env.POSTGRES_DEV_PASSWORD || 'rag_password123';
        }
    })(),
    postgres_db: (() => {
        const env = process.env.NODE_ENV || 'development';
        if (env === 'production') {
            return process.env.POSTGRES_DB || 'rag_analytics_prod';
        } else if (env === 'test') {
            return process.env.POSTGRES_DB || 'rag_analytics_test';
        } else {
            return process.env.POSTGRES_DB || 'rag_analytics';
        }
    })(),
    postgres_statement_timeout: parseInt(process.env.POSTGRES_STATEMENT_TIMEOUT || '30000'), // 30 seconds
    postgres_max_pool_size: parseInt(process.env.POSTGRES_MAX_POOL_SIZE || '20'),
    postgres_max_rows: parseInt(process.env.POSTGRES_MAX_ROWS || '3000'),
    postgres_close_tasks_table: process.env.POSTGRES_CLOSE_TASKS_TABLE || 'close_tasks',
};
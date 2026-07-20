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

    mongo_db_connection_string: (() => {
        const env = process.env.NODE_ENV || 'development';
        
        if (env === 'production') {
            return process.env.MONGO_DB_PROD_CONNECTION_STRING;
        } else if (env === 'test') {
            return process.env.MONGO_DB_TEST_CONNECTION_STRING;
        } else {
            // Local development - use Docker MongoDB
            return process.env.MONGO_DB_LOCAL_CONNECTION_STRING || 
                   'mongodb://admin:password123@localhost:27017';
        }
    })(),
    
    mongo_db_name: (() => {
        const env = process.env.NODE_ENV || 'development';
        
        if (env === 'production') {
            return process.env.MONGO_DB_PROD_NAME || 'ragfindb';
        } else if (env === 'test') {
            return process.env.MONGO_DB_TEST_NAME || 'ragfindb';
        } else {
            return process.env.MONGO_DB_LOCAL_NAME || 'rag-db-local';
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
    // MJE incremental load: default 5:20 AM ET daily (America/New_York timezone in scheduler)
    cron_schedule_mje_incremental_load: process.env.CRON_SCHEDULE_MJE_INCREMENTAL_LOAD || '20 5 * * *',
    // ATR data load: every 3 hours (America/New_York timezone in scheduler)
    cron_schedule_atr_data_load: process.env.CRON_SCHEDULE_ATR_DATA_LOAD || '0 */3 * * *',

    // MCP
    confluence_mcp_server_path:(process.env.DOCKER_ENV === 'true' 
            ? '/app/src/mcp/build/index.js'  // MCP server copied into container at /app/src/mcp
            : path.join(__dirname, '..', '..', 'mcp', 'confluence', 'src', 'index.js')
        ),
    rag_mcp_server_path:(process.env.DOCKER_ENV === 'true' 
            ? '/app/src/mcp/build/index.js'  // MCP server copied into container at /app/src/mcp
            : path.join(__dirname, '..', '..', 'mcp', 'rag', 'src', 'index.js')
        ),
    text2sql_mcp_server_path:(process.env.DOCKER_ENV === 'true' 
            ? '/app/src/mcp/build/index.js'  // MCP server copied into container at /app/src/mcp
            : path.join(__dirname, '..', '..', 'mcp', 'text2sql', 'src', 'index.js')
        ),
    github_mcp_server_path:(process.env.DOCKER_ENV === 'true' 
            ? '/app/src/mcp/build/index.js'  // MCP server copied into container at /app/src/mcp
            : path.join(__dirname, '..', '..', 'mcp', 'github', 'src', 'index.js')
        ),
    memory_mcp_server_path:(process.env.DOCKER_ENV === 'true' 
            ? '/app/src/mcp/build/index.js'  // MCP server copied into container at /app/src/mcp
            : path.join(__dirname, '..', '..', 'mcp', 'memory', 'src', 'index.js')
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
    postgres_statement_timeout: parseInt(process.env.POSTGRES_STATEMENT_TIMEOUT || '60000'), // 60 seconds (chat / text-to-SQL)
    postgres_mje_analytics_timeout: parseInt(process.env.POSTGRES_MJE_ANALYTICS_TIMEOUT || '600000'), // 600 seconds (MJE dashboard — 8.4M rows)
    postgres_catm_analytics_timeout: parseInt(process.env.POSTGRES_CATM_ANALYTICS_TIMEOUT || '600000'), // 600 seconds (CATM dashboard)
    postgres_revpro_analytics_timeout: parseInt(process.env.POSTGRES_REVPRO_ANALYTICS_TIMEOUT || '120000'), // 120 seconds (RevPro-GL dashboard — ~900K rows)
    postgres_max_pool_size: parseInt(process.env.POSTGRES_MAX_POOL_SIZE || '40'), // Increased from 20 to handle concurrent dashboard card queries

    postgres_close_tasks_table: process.env.POSTGRES_CLOSE_TASKS_TABLE || 'close_tasks',
    postgres_mje_table: process.env.POSTGRES_MJE_TABLE || 'manual_journal_entries',
    postgres_catm_table: process.env.POSTGRES_CATM_TABLE || 'catm_manual_journal_entries',

    // Redis Cache Configuration
    redis_host: process.env.REDIS_HOST || 'localhost',
    redis_port: parseInt(process.env.REDIS_PORT || '6379', 10),
    redis_password: process.env.REDIS_PASSWORD || undefined,
    redis_enabled: process.env.REDIS_ENABLED !== 'false', // Default enabled

    // Jira API
    jira_base_url: process.env.JIRA_BASE_URL || 'https://ncratleosengtools.atlassian.net',
    jira_email: process.env.JIRA_EMAIL || '',
    jira_api_token: process.env.JIRA_API_TOKEN || '',
    jira_project_key: process.env.JIRA_PROJECT_KEY || 'FTCRI',
    jira_board_id: parseInt(process.env.JIRA_BOARD_ID || '13720'),
    jira_story_issue_type_id: process.env.JIRA_STORY_ISSUE_TYPE_ID || '10012',

    // Azure AD SSO (OAuth 2.0 / OpenID Connect)
    azure_ad_client_id: process.env.AZURE_AD_CLIENT_ID,
    azure_ad_client_secret: process.env.AZURE_AD_CLIENT_SECRET,
    azure_ad_tenant_id: process.env.AZURE_AD_TENANT_ID,
    azure_ad_redirect_uri: process.env.AZURE_AD_REDIRECT_URI || 'http://localhost:3001/api/auth/callback',
    frontend_url: (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, ''),

    // Email Alert Configuration (for data load failure notifications)
    smtp_host: process.env.SMTP_HOST || 'smtp.office365.com',
    smtp_port: parseInt(process.env.SMTP_PORT || '587', 10),
    smtp_secure: process.env.SMTP_SECURE === 'true', // false for STARTTLS on port 587
    sender_email_id: process.env.SENDER_EMAIL_ID,
    smtp_password: process.env.SMTP_PASSWORD,
    alert_recipients: process.env.ALERT_RECIPIENTS || '', // Comma-separated email addresses
};
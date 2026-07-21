import { configDotenv } from "dotenv"
import path from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";

// Get __dirname equivalent in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

configDotenv();

// Managed identity used by the deployed Container App (mi-vm-fai-fai-eus-dev). Only set when
// running in ACA — used both to scope DefaultAzureCredential to the right identity, and as the
// signal that secrets should be fetched from Key Vault at startup instead of read from .env.
const MANAGED_IDENTITY_CLIENT_ID = process.env.MANAGED_IDENTITY_CLIENT_ID;

// PostgreSQL naming convention: POSTGRES_{ENV}_HOST, POSTGRES_READ_{ENV}_USER/PASSWORD,
// POSTGRES_WRITE_{ENV}_USER/PASSWORD, where {ENV} is DEV | TEST | PROD (derived from NODE_ENV).
// PORT/DB/SSL are shared across environments (not env-suffixed).
const POSTGRES_ENV_SUFFIX = (() => {
    const env = process.env.NODE_ENV || 'development';
    if (env === 'production') return 'PROD';
    if (env === 'test') return 'TEST';
    return 'DEV';
})();

const resolveMcpServerPath = (serverId: string): string => (
    process.env.DOCKER_ENV === 'true'
        ? `/app/src/mcp/${serverId}/build/index.js`
        : path.join(__dirname, '..', '..', 'mcp', serverId, 'src', 'index.js')
);

export const config = {
    // app
    port: process.env.PORT,
    env: process.env.NODE_ENV,


    // Managed Identity / Key Vault (kv-fai-eus-dev)
    managed_identity_client_id: MANAGED_IDENTITY_CLIENT_ID,
    key_vault_uri: process.env.AZURE_KEY_VAULT_URI || 'https://kv-fai-eus-dev.vault.azure.net',


    // jwt
    jwt_secret: process.env.JWT_SECRET,
    

    // Azure OpenAI - Simplified
    azure_openai_endpoint: process.env.AZURE_OPENAI_ENDPOINT,
    azure_openai_key: process.env.AZURE_OPENAI_KEY,
    azure_openai_api_version: process.env.AZURE_OPENAI_API_VERSION,
    

    // Model deployments
    azure_openai_chat_model_deployment: process.env.AZURE_OPENAI_CHAT_MODEL_DEPLOYMENT,
    azure_openai_embedding_model: process.env.AZURE_OPENAI_EMBEDDING_MODEL,


    // AI Search - ais-fai-eus-dev (new instance, same subscription as the Container Apps).
    azure_ai_search_fai_endpoint: process.env.AZURE_AI_SEARCH_FAI_ENDPOINT,
    azure_ai_search_fai_api_key: process.env.AZURE_AI_SEARCH_FAI_API_KEY,
    // Local-dev-only DNS override: when the corporate DNS resolver doesn't resolve the
    // AI Search hostname to its private endpoint IP, set this to that IP in .env. Leave
    // unset in ACA (its own DNS resolves correctly). See shared/utils/localDnsOverride.ts.
    azure_ai_search_fai_dns_override_ip: process.env.AZURE_AI_SEARCH_FAI_DNS_OVERRIDE_IP || undefined,
    
    // AI Search - Confluence Index
    azure_search_confluence_index_name: process.env.AZURE_SEARCH_CONFLUENCE_INDEX_NAME || 'confluence-rag-index',
    
    // AI Search - Configuration
    azure_search_semantic_config_name: process.env.AZURE_SEARCH_SEMANTIC_CONFIG_NAME || 'confluence-semantic',
    azure_search_top_k: parseInt(process.env.AZURE_SEARCH_TOP_K || '5'),

    // Confluence API
    confluence_base_url: process.env.CONFLUENCE_BASE_URL || 'https://ncr.atlassian.net/wiki',
    confluence_pipeline_base_url : process.env.CONFLUENCE_PIPELINE_BASE_URL,
    confluence_email: process.env.CONFLUENCE_EMAIL || '',
    confluence_api_token: process.env.CONFLUENCE_API_TOKEN || '',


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
    confluence_mcp_server_path: resolveMcpServerPath('confluence'),
    rag_mcp_server_path: resolveMcpServerPath('rag'),
    text2sql_mcp_server_path: resolveMcpServerPath('text2sql'),
    github_mcp_server_path: resolveMcpServerPath('github'),
    memory_mcp_server_path: resolveMcpServerPath('memory'),
    
    // PostgreSQL
    postgres_host: process.env[`POSTGRES_${POSTGRES_ENV_SUFFIX}_HOST`],
    postgres_port: parseInt(process.env.POSTGRES_PORT || '5432'),
    postgres_read_user: process.env[`POSTGRES_READ_${POSTGRES_ENV_SUFFIX}_USER`],
    postgres_read_password: process.env[`POSTGRES_READ_${POSTGRES_ENV_SUFFIX}_PASSWORD`],
    postgres_write_user: process.env[`POSTGRES_WRITE_${POSTGRES_ENV_SUFFIX}_USER`],
    postgres_write_password: process.env[`POSTGRES_WRITE_${POSTGRES_ENV_SUFFIX}_PASSWORD`],
    postgres_db: process.env.POSTGRES_DB || 'aft_db',
    postgres_statement_timeout: parseInt(process.env.POSTGRES_STATEMENT_TIMEOUT || '60000'), // 60 seconds (chat / text-to-SQL)
    postgres_mje_analytics_timeout: parseInt(process.env.POSTGRES_MJE_ANALYTICS_TIMEOUT || '600000'), // 600 seconds (MJE dashboard — 8.4M rows)
    postgres_catm_analytics_timeout: parseInt(process.env.POSTGRES_CATM_ANALYTICS_TIMEOUT || '600000'), // 600 seconds (CATM dashboard)
    postgres_max_pool_size: parseInt(process.env.POSTGRES_MAX_POOL_SIZE || '40'), // Increased from 20 to handle concurrent dashboard card queries
    // Azure Postgres Flexible Server requires TLS; local Docker Postgres does not.
    postgres_ssl: process.env.POSTGRES_SSL === 'true',

    postgres_close_tasks_table: process.env.POSTGRES_CLOSE_TASKS_TABLE || 'close_tasks',
    postgres_mje_table: process.env.POSTGRES_MJE_TABLE || 'manual_journal_entries',
    postgres_catm_table: process.env.POSTGRES_CATM_TABLE || 'catm_manual_journal_entries',

    // Redis Cache Configuration
    redis_host: process.env.REDIS_HOST || 'localhost',
    redis_port: parseInt(process.env.REDIS_PORT || '6379', 10),
    redis_password: process.env.REDIS_PASSWORD || undefined,
    redis_enabled: process.env.REDIS_ENABLED !== 'false', // Default enabled
    // Azure Cache for Redis requires TLS (port 6380); local Docker Redis does not.
    redis_tls: process.env.REDIS_TLS === 'true',
    // Local-dev-only DNS override: when the corporate DNS resolver doesn't resolve
    // redis_host to its private endpoint IP, set this to that IP in .env. The real
    // hostname is still used for TLS SNI/cert validation. Leave unset in ACA (its
    // own DNS resolves correctly).
    redis_dns_override_ip: process.env.REDIS_DNS_OVERRIDE_IP || undefined,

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
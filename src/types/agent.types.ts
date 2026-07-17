
export enum AgentType {
    CONFLUENCE = 'confluence',
    MONTH_END_CLOSE = 'month_end_close',
    MISC_MCP = 'misc_mcp'
}

/**
 * Configuration for each agent type
 */
export interface AgentConfig {
    /** Unique identifier */
    type: AgentType;
    
    /** Display name for UI */
    name: string;
    
    /** Short description */
    description: string;
    
    /** Category for grouping */
    category: 'documentation' | 'finance' | 'development';
    
    /** Whether agent is currently available */
    enabled: boolean;
    
    /** Search strategy to use */
    strategy: 'vectorstore' | 'aisearch' | 'mcp' | 'sql';
    
    /** Index name for AI Search (if applicable) */
    indexName?: string;
    
    /** Table name for SQL strategy (if applicable) */
    tableName?: string;
    
    /** Vector store ID (if applicable) */
    vectorStoreId?: string;
    
    /** Assistant ID (if applicable) */
    assistantId?: string;
}

/**
 * Build agent configurations with environment variables
 * This function is called at runtime to get actual config values
 */
function buildAgentConfigs(): Record<AgentType, AgentConfig> {
    return {
        [AgentType.CONFLUENCE]: {
            type: AgentType.CONFLUENCE,
            name: 'Confluence Docs',
            description: 'Search through Confluence documentation and knowledge base',
            category: 'documentation',
            enabled: true,
            strategy: 'aisearch',
            indexName: 'confluence-rag-index'
        },
        
        [AgentType.MONTH_END_CLOSE]: {
            type: AgentType.MONTH_END_CLOSE,
            name: 'Month-End Close',
            description: 'Query month-end close tasks using natural language - converts questions to SQL',
            category: 'finance',
            enabled: true,
            strategy: 'sql',
            tableName: process.env.POSTGRES_CLOSE_TASKS_TABLE || 'close_tasks'
        },
        
        [AgentType.MISC_MCP]: {
            type: AgentType.MISC_MCP,
            name: 'MCP Tools',
            description: 'Execute MCP server tools for GitHub code analysis and repository insights',
            category: 'development',
            enabled: true,
            strategy: 'mcp'
        }
    };
}

/**
 * Agent configuration map
 */
export const AGENT_CONFIGS = buildAgentConfigs();

/**
 * Validate if an agent type is valid and enabled
 */
export function isValidAgent(agentType: string): agentType is AgentType {
    return Object.values(AgentType).includes(agentType as AgentType);
}

/**
 * Get agent configuration
 */
export function getAgentConfig(agentType: AgentType): AgentConfig {
    const config = AGENT_CONFIGS[agentType];
    if (!config) {
        throw new Error(`Invalid agent type: ${agentType}`);
    }
    return config;
}

/**
 * Get all enabled agents
 */
export function getEnabledAgents(): AgentConfig[] {
    return Object.values(AGENT_CONFIGS).filter(config => config.enabled);
}

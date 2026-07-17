/**
 * RAG Service Orchestrator
 * Routes queries to the appropriate search strategy based on agent type
 */

import { logger } from '../utils/logger.js';
import { AgentType, getAgentConfig } from '../types/agent.types.js';
import type { ChatResponse } from '../types/rag.types.js';
import type { ISearchStrategy, QueryOptions } from './strategies/baseSearchStrategy.js';
import { ConfluenceAISearchStrategy } from './strategies/confluenceAISearchStrategy.js';
import { SQLSearchStrategy } from './strategies/sqlSearchStrategy.js';

export class RAGService {
    private strategies: Map<AgentType, ISearchStrategy>;
    
    constructor() {
        this.strategies = new Map();
        this.initializeStrategies();
        logger.info('✅ RAGService Orchestrator initialized');
    }
    
    /**
     * Initialize all available search strategies
     */
    private initializeStrategies(): void {
        try {
            // Initialize Confluence AI Search Strategy
            // const confluenceStrategy = new ConfluenceAISearchStrategy();
            // this.strategies.set(AgentType.CONFLUENCE, confluenceStrategy);
            // logger.info(`✅ Registered strategy: ${AgentType.CONFLUENCE}`);
            
            // Initialize SQL Search Strategy (Month-End Close)
            const sqlSearchStrategy = new SQLSearchStrategy();
            this.strategies.set(AgentType.MONTH_END_CLOSE, sqlSearchStrategy);
            logger.info(`✅ Registered strategy: ${AgentType.MONTH_END_CLOSE}`);
            
            // GitHub Activity strategy will be added in the future
            // const githubStrategy = new GitHubSearchStrategy();
            // this.strategies.set(AgentType.GITHUB_ACTIVITY, githubStrategy);
            
        } catch (error: any) {
            logger.error('Error initializing strategies:', error);
            throw new Error(`Strategy initialization failed: ${error.message}`);
        }
    }
    
    /**
     * Get the appropriate strategy for an agent type
     */
    private getStrategy(agentType: AgentType): ISearchStrategy {
        const strategy = this.strategies.get(agentType);
        
        if (!strategy) {
            throw new Error(`No strategy found for agent type: ${agentType}`);
        }
        
        // Check if agent is enabled
        const agentConfig = getAgentConfig(agentType);
        if (!agentConfig.enabled) {
            throw new Error(`Agent '${agentConfig.name}' is currently disabled`);
        }
        
        return strategy;
    }
    
    /**
     * Process a query using the specified agent
     */
    async processQuery(
        agentType: AgentType,
        userPrompt: string,
        options?: QueryOptions
    ): Promise<ChatResponse> {
        try {
            logger.info(`Processing query with agent: ${agentType}`);
            
            // Get the appropriate strategy
            const strategy = this.getStrategy(agentType);
            
            // Process query using the strategy
            const response = await strategy.processQuery(userPrompt, options);
            
            logger.info(`Query processed successfully by ${agentType}`);
            return response;
            
        } catch (error: any) {
            logger.error(`Error processing query with agent ${agentType}:`, error);
            throw new Error(`Query processing failed: ${error.message}`);
        }
    }
    
    /**
     * Get all available agents
     */
    getAvailableAgents(): Array<{ type: AgentType; name: string; description: string; enabled: boolean }> {
        return Array.from(this.strategies.keys()).map(agentType => {
            const config = getAgentConfig(agentType);
            return {
                type: agentType,
                name: config.name,
                description: config.description,
                enabled: config.enabled
            };
        });
    }
}

export const ragService = new RAGService();

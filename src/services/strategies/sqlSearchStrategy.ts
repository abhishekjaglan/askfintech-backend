/**
 * Month-End Close SQL Search Strategy
 * Converts natural language queries about month-end close tasks to SQL,
 * executes them safely, and generates natural language responses from the results
 */

import { logger } from '../../utils/logger.js';
import { config } from '../../utils/config.js';
import { AgentType } from '../../types/agent.types.js';
import { PostgresConnection } from '../../database/postgres.js';
import type { QueryResult } from '../../database/postgres.js';
import { getChatCompletion } from '../../utils/azureOpenAI.js';
import {
    validateSelectQuery,
    quickValidateSelectOnly,
    estimateQueryComplexity,
    getCloseTasksSchemaContext,
    getSqlGenerationSystemPrompt,
    getAnswerGenerationSystemPrompt,
    formatResultsAsMarkdown,
    buildSqlGenerationContext
} from '../../utils/textToSql/index.js';
import type { ChatResponse, SourceReference } from '../../types/rag.types.js';
import type { ISearchStrategy, QueryOptions, SearchResult } from './baseSearchStrategy.js';
import { BaseSearchStrategy } from './baseSearchStrategy.js';

/**
 * Source reference for SQL queries
 */
interface SqlSourceReference extends SourceReference {
    sqlQuery?: string;
    rowCount?: number;
    executionTimeMs?: number;
}

export class SQLSearchStrategy extends BaseSearchStrategy implements ISearchStrategy {
    readonly agentType = AgentType.MONTH_END_CLOSE;
    private isInitialized: boolean = false;

    constructor() {
        super();
        this.validateConfiguration();
        // Test connection at startup (async - will complete in background)
        this.ensureInitialized().catch((err) => {
            logger.error('❌ PostgreSQL connection test failed during initialization:', err.message);
        });
        logger.info(`✅ SQLSearchStrategy initialized for Month-End Close`);
    }

    validateConfiguration(): void {
        // PostgreSQL config validation
        if (!config.postgres_host) {
            logger.warn('⚠️ POSTGRES_HOST not configured - Month-End Close will fail until database is available');
        }
        if (!config.postgres_db) {
            logger.warn('⚠️ POSTGRES_DB not configured - using default: rag_analytics');
        }
    }

    /**
     * Initialize and test database connection
     */
    private async ensureInitialized(): Promise<void> {
        if (this.isInitialized) return;

        const connected = await PostgresConnection.testConnection();
        if (!connected) {
            throw new Error('PostgreSQL database is not available. Please ensure the database is running and properly configured.');
        }
        this.isInitialized = true;
    }

    /**
     * Main entry point - process a natural language query
     */
    async processQuery(
        userPrompt: string,
        options?: QueryOptions
    ): Promise<ChatResponse> {
        const { temperature = 0.3, maxTokens } = options || {};
        const startTime = Date.now();

        try {
            // Step 0: Ensure database is available
            await this.ensureInitialized();

            logger.info('🔄 Processing Month-End Close query...');
            logger.info(`   User prompt: "${userPrompt.substring(0, 100)}..."`);

            // Step 1: Generate SQL from natural language
            logger.info('📝 Generating SQL query from natural language...');
            const generatedSql = await this.generateSqlQuery(userPrompt, temperature);
            logger.info(`   Generated SQL: ${generatedSql.substring(0, 200)}...`);

            // Step 2: Validate the generated SQL
            logger.info('🔒 Validating SQL query for safety...');
            const validationResult = await this.validateSql(generatedSql);
            
            if (!validationResult.isValid) {
                const errorMsg = `Generated SQL failed validation: ${validationResult.errors.join('; ')}`;
                logger.error(`❌ ${errorMsg}`);
                throw new Error(errorMsg);
            }

            if (validationResult.warnings.length > 0) {
                logger.warn(`⚠️ SQL validation warnings: ${validationResult.warnings.join('; ')}`);
            }

            // Step 3: Check query complexity
            const complexity = estimateQueryComplexity(generatedSql);
            logger.info(`   Query complexity: ${complexity.score}/10 (${complexity.reasons.join(', ') || 'simple query'})`);

            if (complexity.score > 8) {
                throw new Error(`Query too complex (score: ${complexity.score}/10). Please simplify your question or be more specific.`);
            }

            // Step 4: Execute the SQL query
            logger.info('📊 Executing SQL query...');
            const sqlStartTime = Date.now();
            const queryResult = await PostgresConnection.executeQuery(generatedSql);
            const sqlExecutionTime = Date.now() - sqlStartTime;
            logger.info(`   Query returned ${queryResult.rowCount} rows in ${sqlExecutionTime}ms`);

            // Step 5: Generate natural language answer from results
            logger.info('🤖 Generating natural language answer...');
            const { answer, visualization } = await this.generateAnswer(
                userPrompt,
                generatedSql,
                queryResult,
                temperature,
                maxTokens
            );

            // Step 6: Build response
            const processingTimeMs = Date.now() - startTime;
            
            const sources: SqlSourceReference[] = [{
                fileId: 'sql-query',
                fileName: config.postgres_close_tasks_table || 'close_tasks',
                quote: generatedSql,
                sqlQuery: generatedSql,
                rowCount: queryResult.rowCount,
                executionTimeMs: sqlExecutionTime
            }];

            logger.info(`✅ Month-End Close query processed in ${processingTimeMs}ms`);

            const response: ChatResponse = {
                answer,
                sources,
                threadId: `sql-${Date.now()}`,
                processingTimeMs,
                agentType: this.agentType
            };

            if (visualization) {
                response.visualization = visualization;
            }

            return response;

        } catch (error: any) {
            const processingTimeMs = Date.now() - startTime;
            logger.error('❌ Error in SQLSearchStrategy.processQuery:', error);

            // Return user-friendly error response
            return {
                answer: this.formatErrorResponse(error),
                sources: [],
                threadId: `sql-error-${Date.now()}`,
                processingTimeMs,
                agentType: this.agentType
            };
        }
    }

    /**
     * Generate SQL query from natural language using LLM
     */
    private async generateSqlQuery(userPrompt: string, temperature: number): Promise<string> {
        const systemPrompt = getSqlGenerationSystemPrompt();
        const context = buildSqlGenerationContext(userPrompt);

        const messages = [
            { role: 'system' as const, content: systemPrompt },
            { role: 'user' as const, content: context }
        ];

        const response = await getChatCompletion(messages, { temperature });

        logger.info(response);

        if (!response || typeof response !== 'string' || response.trim().length === 0) {
            throw new Error('LLM failed to generate SQL query');
        }

        // Clean the response - remove any markdown code blocks if present
        let sql = response.trim();
        
        // Remove markdown SQL code blocks if present
        if (sql.startsWith('```sql')) {
            sql = sql.slice(6);
        } else if (sql.startsWith('```')) {
            sql = sql.slice(3);
        }
        if (sql.endsWith('```')) {
            sql = sql.slice(0, -3);
        }
        
        return sql.trim();
    }

    /**
     * Validate SQL query for safety
     */
    private async validateSql(sql: string): Promise<{ isValid: boolean; errors: string[]; warnings: string[] }> {
        // Quick pre-check
        if (!quickValidateSelectOnly(sql)) {
            return {
                isValid: false,
                errors: ['Query does not appear to be a SELECT statement'],
                warnings: []
            };
        }

        // Full AST validation (async)
        return await validateSelectQuery(sql);
    }

    /**
     * Generate natural language answer from query results
     * Also parses visualization config if LLM provides one
     */
    private async generateAnswer(
        userPrompt: string,
        sql: string,
        result: QueryResult,
        temperature: number,
        maxTokens?: number
    ): Promise<{ answer: string; visualization?: import('../../types/rag.types.js').VisualizationConfig }> {
        const systemPrompt = getAnswerGenerationSystemPrompt();

        // Format results as markdown table
        const resultsMarkdown = formatResultsAsMarkdown(result.rows, result.fields);

        const userContent = `## Original Question:
${userPrompt}

## SQL Query Executed:
\`\`\`sql
${sql}
\`\`\`

## Query Results (${result.rowCount} rows):
${resultsMarkdown}

Please provide a clear, concise answer to the original question based on these results. If the data is suitable for visualization, include a visualization config block.`;

        const messages = [
            { role: 'system' as const, content: systemPrompt },
            { role: 'user' as const, content: userContent }
        ];

        const completionOptions: any = { temperature };
        if (maxTokens) {
            completionOptions.maxTokens = maxTokens;
        }

        const response = await getChatCompletion(messages, completionOptions);

        if (!response || typeof response !== 'string' || response.trim().length === 0) {
            // Fallback response if LLM fails
            if (result.rowCount === 0) {
                return { answer: 'No data found matching your query.' };
            }
            return { answer: `Query returned ${result.rowCount} rows. Here are the results:\n\n${resultsMarkdown}` };
        }

        logger.info('📝 LLM response length:', response.length, 'chars');
        logger.info('🔍 Checking for visualization block...');

        // Parse visualization config if present
        return this.parseVisualizationConfig(response, result.rows);
    }

    /**
     * Parse visualization configuration from LLM response
     * Extracts visualization block and attaches SQL data
     */
    private parseVisualizationConfig(
        llmResponse: string,
        sqlData: Record<string, any>[]
    ): { answer: string; visualization?: import('../../types/rag.types.js').VisualizationConfig } {
        
        // Look for visualization code block
        const vizMatch = llmResponse.match(/```visualization\n([\s\S]*?)```/);
        
        if (vizMatch && vizMatch[1]) {
            try {
                const config = JSON.parse(vizMatch[1]);
                
                logger.info('📊 Visualization config detected:', JSON.stringify({
                    type: config.type,
                    title: config.title,
                    dataRows: sqlData.length
                }));
                
                // Transform data: convert numeric strings to numbers for chart rendering
                let transformedData = sqlData.map(row => {
                    const newRow: Record<string, any> = {};
                    for (const [key, value] of Object.entries(row)) {
                        // Convert numeric strings to numbers
                        if (typeof value === 'string' && !isNaN(Number(value)) && value.trim() !== '') {
                            newRow[key] = Number(value);
                        } else {
                            newRow[key] = value;
                        }
                    }
                    return newRow;
                });
                
                // Limit data for readability - max 20 items for bar/line charts, 10 for pie charts
                const maxItems = (config.type === 'pie' || config.type === 'donut') ? 10 : 20;
                if (transformedData.length > maxItems) {
                    logger.info(`📊 Limiting visualization data from ${transformedData.length} to top ${maxItems} items`);
                    transformedData = transformedData.slice(0, maxItems);
                }
                
                return {
                    answer: llmResponse.replace(/```visualization[\s\S]*?```/, '').trim(),
                    visualization: {
                        type: config.type,
                        title: config.title,
                        data: transformedData,  // Use transformed and limited data
                        xKey: config.xKey,
                        yKey: config.yKey,
                        categoryKey: config.categoryKey,
                        valueKey: config.valueKey,
                        colors: config.colors
                    }
                };
            } catch (error) {
                logger.error('Failed to parse visualization config:', error);
                // If parsing fails, just return the text without visualization
            }
        } else {
            logger.info('❌ No visualization block found in LLM response');
        }
        
        return { answer: llmResponse };
    }

    /**
     * Format error messages for user consumption
     */
    private formatErrorResponse(error: any): string {
        const message = error.message || 'An unexpected error occurred';

        // Categorize errors for user-friendly messages
        if (message.includes('Query timeout')) {
            return `⏱️ **Query Timeout**\n\n${message}\n\nTry asking a more specific question or limiting the data range.`;
        }
        
        if (message.includes('Table not found')) {
            return `❌ **Database Error**\n\nThe data table is not available. Please contact support if this persists.`;
        }
        
        if (message.includes('Column not found')) {
            return `❌ **Query Error**\n\n${message}\n\nPlease rephrase your question using valid column names.`;
        }
        
        if (message.includes('SQL syntax error')) {
            return `❌ **Query Generation Error**\n\nI couldn't generate a valid query for your question. Please try rephrasing it more clearly.`;
        }
        
        if (message.includes('validation')) {
            return `🔒 **Security Validation Failed**\n\n${message}\n\nOnly read-only queries are allowed. Please ask a question that retrieves data.`;
        }
        
        if (message.includes('complexity') || message.includes('too complex')) {
            return `⚠️ **Query Too Complex**\n\n${message}\n\nTry breaking your question into smaller, more specific parts.`;
        }
        
        if (message.includes('not available') || message.includes('not running')) {
            return `🔌 **Database Unavailable**\n\nThe database is currently not available. Please try again later or contact support.`;
        }

        // Generic error
        return `❌ **Error Processing Request**\n\n${message}\n\nPlease try rephrasing your question or contact support if this persists.`;
    }

    /**
     * Search method - returns raw search results
     * For SQL strategy, this executes the query and returns raw results
     */
    async search(
        query: string,
        options?: QueryOptions
    ): Promise<SearchResult> {
        const startTime = Date.now();

        try {
            await this.ensureInitialized();

            // Generate and validate SQL
            const generatedSql = await this.generateSqlQuery(query, 0.3);
            const validation = await this.validateSql(generatedSql);

            if (!validation.isValid) {
                throw new Error(`SQL validation failed: ${validation.errors.join('; ')}`);
            }

            // Execute query
            const result = await PostgresConnection.executeQuery(generatedSql);

            return {
                documents: result.rows,
                totalCount: result.rowCount,
                processingTimeMs: Date.now() - startTime
            };

        } catch (error: any) {
            logger.error('Error in SQLSearchStrategy.search:', error);
            throw error;
        }
    }

    getName(): string {
        return 'Month-End Close (PostgreSQL)';
    }
}

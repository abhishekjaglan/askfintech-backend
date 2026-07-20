import { AzureOpenAI } from 'openai';
import { config } from './config.js';
import { logger } from './logger.js';
import https from 'https';

// HTTPS agent configuration for SSL handling in development
const httpsAgent = process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' 
    ? new https.Agent({ rejectUnauthorized: false })
    : undefined;

// Export model deployment names for convenience
export const CHAT_MODEL = config.azure_openai_chat_model_deployment || 'gpt-4o';
export const EMBEDDING_MODEL = config.azure_openai_embedding_model || 'text-embedding-ada-002';

/**
 * Chat completion options
 */
export interface ChatCompletionOptions {
    temperature?: number;
    maxTokens?: number;
    topP?: number;
    frequencyPenalty?: number;
    presencePenalty?: number;
    tools?: Array<{
        type: 'function';
        function: {
            name: string;
            description: string;
            parameters: any;
        };
    }>;
    tool_choice?: 'auto' | 'required' | { type: 'function'; function: { name: string } };
}

export interface ChatCompletionMessage {
    role: 'system' | 'user' | 'assistant' | 'tool';
    content: string | null;
    tool_call_id?: string;
    tool_calls?: Array<{
        id: string;
        type: 'function';
        function: {
            name: string;
            arguments: string;
        };
    }>;
}

/**
 * AzureOpenAIService - OOP wrapper for Azure OpenAI chat and embedding clients.
 * Singleton exported as `azureOpenAIService`.
 */
export class AzureOpenAIService {
    private readonly config = config;
    private readonly logger = logger;

    private chatClient: AzureOpenAI | null = null;
    private embeddingClient: AzureOpenAI | null = null;

    /**
     * Get or create the chat client
     */
    private getChatClient(): AzureOpenAI {
        if (!this.chatClient) {
            try {
                this.chatClient = new AzureOpenAI({
                    apiKey: this.config.azure_openai_key,
                    endpoint: this.config.azure_openai_endpoint,
                    apiVersion: this.config.azure_openai_api_version,
                    ...(httpsAgent && { httpAgent: httpsAgent as any }),
                });
                this.logger.info('✅ Azure OpenAI Chat client initialized');
            } catch (error: any) {
                this.logger.error('❌ Failed to initialize Chat client:', error);
                throw new Error(`Chat client initialization failed: ${error.message}`);
            }
        }
        return this.chatClient;
    }

    /**
     * Get or create the embedding client
     */
    private getEmbeddingClient(): AzureOpenAI {
        if (!this.embeddingClient) {
            try {
                this.embeddingClient = new AzureOpenAI({
                    apiKey: this.config.azure_openai_key,
                    endpoint: this.config.azure_openai_endpoint,
                    apiVersion: this.config.azure_openai_api_version,
                    ...(httpsAgent && { httpAgent: httpsAgent as any }),
                });
                this.logger.info('✅ Azure OpenAI Embedding client initialized');
            } catch (error: any) {
                this.logger.error('❌ Failed to initialize Embedding client:', error);
                throw new Error(`Embedding client initialization failed: ${error.message}`);
            }
        }
        return this.embeddingClient;
    }

    /**
     * Generate embeddings for a given text using Azure OpenAI
     * @param text - The text to generate embeddings for
     * @param model - Optional embedding model deployment name (defaults to config)
     * @returns Array of embedding values (number[])
     */
    public async getEmbeddings(text: string, model?: string): Promise<number[]> {
        try {
            const deploymentName = model || EMBEDDING_MODEL;
            
            if (!text || text.trim().length === 0) {
                throw new Error('Text cannot be empty for embedding generation');
            }

            const client = this.getEmbeddingClient();
            const response = await client.embeddings.create({
                model: deploymentName,
                input: text,
            });

            if (!response.data || response.data.length === 0 || !response.data[0]) {
                throw new Error('No embedding data returned from Azure OpenAI');
            }

            return response.data[0].embedding;
        } catch (error: any) {
            this.logger.error('❌ Failed to generate embeddings:', error);
            throw new Error(`Embedding generation failed: ${error.message}`);
        }
    }

    /**
     * Generate embeddings for multiple texts in batch
     * @param texts - Array of texts to generate embeddings for
     * @param model - Optional embedding model deployment name (defaults to config)
     * @returns Array of embedding arrays (number[][])
     */
    public async getBatchEmbeddings(texts: string[], model?: string): Promise<number[][]> {
        try {
            const deploymentName = model || EMBEDDING_MODEL;
            
            if (!texts || texts.length === 0) {
                throw new Error('Texts array cannot be empty for batch embedding generation');
            }

            // Filter out empty texts
            const validTexts = texts.filter(text => text && text.trim().length > 0);
            
            if (validTexts.length === 0) {
                throw new Error('No valid texts provided for embedding generation');
            }

            const client = this.getEmbeddingClient();
            const response = await client.embeddings.create({
                model: deploymentName,
                input: validTexts,
            });

            if (!response.data || response.data.length === 0) {
                throw new Error('No embedding data returned from Azure OpenAI');
            }

            return response.data.map(item => item.embedding);
        } catch (error: any) {
            this.logger.error('❌ Failed to generate batch embeddings:', error);
            throw new Error(`Batch embedding generation failed: ${error.message}`);
        }
    }

    /**
     * Generate chat completion using Azure OpenAI
     * @param messages - Array of chat messages
     * @param options - Optional chat parameters
     * @returns The completion response content (string) or full response object when tools are provided
     */
    public async getChatCompletion(
        messages: ChatCompletionMessage[],
        options?: ChatCompletionOptions
    ): Promise<string | any> {
        try {
            const {
                temperature = 0.7,
                maxTokens,
                topP = 1.0,
                frequencyPenalty = 0,
                presencePenalty = 0,
                tools,
                tool_choice
            } = options || {};

            const deploymentName = CHAT_MODEL;

            const requestParams: any = {
                model: deploymentName,
                messages,
                temperature,
                top_p: topP,
                frequency_penalty: frequencyPenalty,
                presence_penalty: presencePenalty
            };

            if (maxTokens && maxTokens > 0) {
                requestParams.max_completion_tokens = maxTokens;
            }

            // Add function calling support
            if (tools && tools.length > 0) {
                requestParams.tools = tools;
                if (tool_choice) {
                    requestParams.tool_choice = tool_choice;
                }
            }

            const client = this.getChatClient();
            const response = await client.chat.completions.create(requestParams);

            if (!response.choices || response.choices.length === 0 || !response.choices[0] || !response.choices[0].message) {
                throw new Error('No completion returned from Azure OpenAI');
            }

            // If tools were provided, return full response for tool call handling
            if (tools && tools.length > 0) {
                return response;
            }

            return response.choices[0].message.content || '';

        } catch (error: any) {
            this.logger.error('❌ Failed to generate chat completion:', error);
            throw new Error(`Chat completion failed: ${error.message}`);
        }
    }
}

// Singleton instance
export const azureOpenAIService = new AzureOpenAIService();

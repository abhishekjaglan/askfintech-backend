import { AzureOpenAI } from 'openai';
import { config } from './config.js';
import { logger } from './logger.js';
import https from 'https';

// HTTPS agent configuration for SSL handling in development
const httpsAgent = process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' 
    ? new https.Agent({ rejectUnauthorized: false })
    : undefined;

/**
 * Azure OpenAI Chat Client Instance
 * Used for chat completions with GPT models
 */
class ChatClient {
    private static instance: AzureOpenAI;

    static getInstance(): AzureOpenAI {
        if (!ChatClient.instance) {
            try {
                ChatClient.instance = new AzureOpenAI({
                    apiKey: config.azure_openai_key,
                    endpoint: config.azure_openai_endpoint,
                    apiVersion: config.azure_openai_api_version,
                    ...(httpsAgent && { httpAgent: httpsAgent as any }),
                });
                logger.info('✅ Azure OpenAI Chat client initialized');
            } catch (error: any) {
                logger.error('❌ Failed to initialize Chat client:', error);
                throw new Error(`Chat client initialization failed: ${error.message}`);
            }
        }
        return ChatClient.instance;
    }
}

/**
 * Azure OpenAI Embedding Client Instance
 * Used for generating text embeddings
 */
class EmbeddingClient {
    private static instance: AzureOpenAI;

    static getInstance(): AzureOpenAI {
        if (!EmbeddingClient.instance) {
            try {
                EmbeddingClient.instance = new AzureOpenAI({
                    apiKey: config.azure_openai_key,
                    endpoint: config.azure_openai_endpoint,
                    apiVersion: config.azure_openai_api_version,
                    ...(httpsAgent && { httpAgent: httpsAgent as any }),
                });
                logger.info('✅ Azure OpenAI Embedding client initialized');
            } catch (error: any) {
                logger.error('❌ Failed to initialize Embedding client:', error);
                throw new Error(`Embedding client initialization failed: ${error.message}`);
            }
        }
        return EmbeddingClient.instance;
    }
}

// Export singleton instances
export const chatClient = ChatClient.getInstance();
export const embeddingClient = EmbeddingClient.getInstance();

// Export model deployment names for convenience
export const CHAT_MODEL = config.azure_openai_chat_model_deployment || 'gpt-4o';
export const EMBEDDING_MODEL = config.azure_openai_embedding_model || 'text-embedding-ada-002';

/**
 * Generate embeddings for a given text using Azure OpenAI
 * @param text - The text to generate embeddings for
 * @param model - Optional embedding model deployment name (defaults to config)
 * @returns Array of embedding values (number[])
 */
export async function getEmbeddings(text: string, model?: string): Promise<number[]> {
    try {
        const deploymentName = model || EMBEDDING_MODEL;
        
        if (!text || text.trim().length === 0) {
            throw new Error('Text cannot be empty for embedding generation');
        }

        const response = await embeddingClient.embeddings.create({
            model: deploymentName,
            input: text,
        });

        if (!response.data || response.data.length === 0 || !response.data[0]) {
            throw new Error('No embedding data returned from Azure OpenAI');
        }

        return response.data[0].embedding;
    } catch (error: any) {
        logger.error('❌ Failed to generate embeddings:', error);
        throw new Error(`Embedding generation failed: ${error.message}`);
    }
}

/**
 * Generate embeddings for multiple texts in batch
 * @param texts - Array of texts to generate embeddings for
 * @param model - Optional embedding model deployment name (defaults to config)
 * @returns Array of embedding arrays (number[][])
 */
export async function getBatchEmbeddings(texts: string[], model?: string): Promise<number[][]> {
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

        const response = await embeddingClient.embeddings.create({
            model: deploymentName,
            input: validTexts,
        });

        if (!response.data || response.data.length === 0) {
            throw new Error('No embedding data returned from Azure OpenAI');
        }

        return response.data.map(item => item.embedding);
    } catch (error: any) {
        logger.error('❌ Failed to generate batch embeddings:', error);
        throw new Error(`Batch embedding generation failed: ${error.message}`);
    }
}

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

/**
 * Generate chat completion using Azure OpenAI
 * @param messages - Array of chat messages
 * @param options - Optional chat parameters
 * @returns The completion response content (string) or full response object when tools are provided
 */
export async function getChatCompletion(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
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
            requestParams.max_tokens = maxTokens;
        }

        // Add function calling support
        if (tools && tools.length > 0) {
            requestParams.tools = tools;
            if (tool_choice) {
                requestParams.tool_choice = tool_choice;
            }
        }

        const response = await chatClient.chat.completions.create(requestParams);

        if (!response.choices || response.choices.length === 0 || !response.choices[0] || !response.choices[0].message) {
            throw new Error('No completion returned from Azure OpenAI');
        }

        // If tools were provided, return full response for tool call handling
        if (tools && tools.length > 0) {
            return response;
        }

        return response.choices[0].message.content || '';

    } catch (error: any) {
        logger.error('❌ Failed to generate chat completion:', error);
        throw new Error(`Chat completion failed: ${error.message}`);
    }
}

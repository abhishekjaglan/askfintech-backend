import { AzureOpenAI } from 'openai';
import config from './config.js';
import https from 'https';

const httpsAgent = process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' 
    ? new https.Agent({ rejectUnauthorized: false })
    : undefined;

// Singleton Azure OpenAI Chat Client
class ChatClient {
    private static instance: AzureOpenAI;

    static getInstance(): AzureOpenAI {
        if (!ChatClient.instance) {
            try {
                ChatClient.instance = new AzureOpenAI({
                    apiKey: config.AZURE_OPENAI_API_KEY,
                    endpoint: config.AZURE_OPENAI_ENDPOINT,
                    apiVersion: config.AZURE_OPENAI_API_VERSION,
                    ...(httpsAgent && { httpAgent: httpsAgent as any }),
                });
                console.log('[MCP] ✅ Azure OpenAI Chat client initialized');
            } catch (error: any) {
                console.error('[MCP] ❌ Failed to initialize Chat client:', error);
                throw new Error(`Chat client initialization failed: ${error.message}`);
            }
        }
        return ChatClient.instance;
    }
}

export const chatClient = ChatClient.getInstance();

export const CHAT_MODEL = config.CHAT_DEPLOYMENT_NAME;

export async function getChatCompletion(
    messages: Array<{ role: string; content: string }>,
    options?: {
        temperature?: number;
        maxTokens?: number;
        model?: string;
    }
) {
    try {
        const response = await chatClient.chat.completions.create({
            model: options?.model || CHAT_MODEL,
            messages: messages as any,
            temperature: options?.temperature ?? 0.7,
            max_tokens: options?.maxTokens ?? 4000,
        });

        return response;
    } catch (error: any) {
        console.error('[MCP] ❌ Error getting chat completion:', error);
        throw error;
    }
}

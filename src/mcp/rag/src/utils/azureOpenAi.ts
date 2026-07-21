import { AzureOpenAI } from 'openai';
import { config } from './config.js';

class AzureOpenAIService {
    private client: AzureOpenAI;

    constructor() {
        this.client = new AzureOpenAI({
            apiKey: config.AZURE_OPENAI_API_KEY,
            endpoint: config.AZURE_OPENAI_ENDPOINT,
            apiVersion: config.AZURE_OPENAI_API_VERSION,
        });
        console.log('[RAG MCP][AzureOpenAI] Initialized');
    }

    async getEmbeddings(text: string): Promise<number[]> {
        const response = await this.client.embeddings.create({
            model: config.EMBEDDING_DEPLOYMENT_NAME,
            input: text
        });
        return response.data[0]!.embedding;
    }

    async getChatCompletion(
        messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
        options?: { temperature?: number; maxTokens?: number }
    ): Promise<string> {
        const request: Record<string, unknown> = {
            model: config.CHAT_DEPLOYMENT_NAME,
            messages,
            temperature: options?.temperature ?? 0.7,
            ...(options?.maxTokens !== undefined ? { max_completion_tokens: options.maxTokens } : {})
        };

        const response = await this.client.chat.completions.create(request as any);
        return response.choices[0]?.message?.content || '';
    }
}

export const azureOpenAIService = new AzureOpenAIService();
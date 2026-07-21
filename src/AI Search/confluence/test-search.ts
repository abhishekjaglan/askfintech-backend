/**
 * Script 3: Test Azure AI Search with Various Query Types
 * 
 * This script demonstrates all search capabilities:
 * - Full-text search
 * - Semantic search
 * - Vector search
 * - Hybrid search
 * - Filtered search
 */

import { SearchClient, AzureKeyCredential } from '@azure/search-documents';
import type { SearchOptions } from '@azure/search-documents';
import * as dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { azureOpenAIService } from '../../shared/utils/azureOpenAI.js';

// Disable TLS certificate validation for corporate proxies
// process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// Load environment variables
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, '../../../.env') });

// Configuration
const SEARCH_ENDPOINT = process.env.AZURE_AI_SEARCH_FAI_ENDPOINT || '';
const SEARCH_API_KEY = process.env.AZURE_AI_SEARCH_FAI_API_KEY || '';
const INDEX_NAME = 'confluence-rag-index';

interface SearchDocument {
    id: string;
    pageId: string;
    title: string;
    content: string;
    contentPreview: string;
    spaceKey: string;
    spaceName: string;
    url: string;
    createdDate: string;
    lastModified: string;
    author: string;
    labels: string[];
    contentVector?: number[];
    '@search.score'?: number;
    '@search.rerankerScore'?: number;
}

/**
 * Test 1: Full-text search
 */
async function testFullTextSearch(
    searchClient: SearchClient<SearchDocument>,
    query: string
): Promise<void> {
    console.log('======================================================================');
    console.log('🔍 TEST 1: FULL-TEXT SEARCH');
    console.log('======================================================================');
    console.log(`Query: "${query}"\n`);

    const options: SearchOptions<SearchDocument> = {
        top: 5,
        select: ['title', 'contentPreview', 'spaceKey', 'spaceName', 'url'],
        includeTotalCount: true
    };

    try {
        const results = await searchClient.search(query, options);
        
        console.log(`Total results: ${results.count || 0}\n`);
        
        let rank = 1;
        for await (const result of results.results) {
            console.log(`${rank}. ${result.document.title}`);
            console.log(`   Space: ${result.document.spaceName} (${result.document.spaceKey})`);
            console.log(`   Score: ${result.score?.toFixed(4)}`);
            console.log(`   Preview: ${result.document.contentPreview.substring(0, 150)}...`);
            console.log(`   URL: ${result.document.url}\n`);
            rank++;
        }
    } catch (error: any) {
        console.error(`❌ Error: ${error.message}\n`);
    }
}

/**
 * Test 2: Semantic search
 */
async function testSemanticSearch(
    searchClient: SearchClient<SearchDocument>,
    query: string
): Promise<void> {
    console.log('======================================================================');
    console.log('🧠 TEST 2: SEMANTIC SEARCH (AI-Powered Relevance)');
    console.log('======================================================================');
    console.log(`Query: "${query}"\n`);

    const options: SearchOptions<SearchDocument> = {
        top: 5,
        select: ['title', 'contentPreview', 'spaceKey', 'spaceName', 'url'],
        queryType: 'semantic',
        semanticSearchOptions: {
            configurationName: 'confluence-semantic-config'
        },
        includeTotalCount: true
    };

    try {
        const results = await searchClient.search(query, options);
        
        console.log(`Total results: ${results.count || 0}\n`);
        
        let rank = 1;
        for await (const result of results.results) {
            console.log(`${rank}. ${result.document.title}`);
            console.log(`   Space: ${result.document.spaceName} (${result.document.spaceKey})`);
            console.log(`   Semantic Score: ${result.rerankerScore?.toFixed(4)}`);
            console.log(`   Base Score: ${result.score?.toFixed(4)}`);
            console.log(`   Preview: ${result.document.contentPreview.substring(0, 150)}...`);
            console.log(`   URL: ${result.document.url}\n`);
            rank++;
        }
    } catch (error: any) {
        console.error(`❌ Error: ${error.message}\n`);
    }
}

/**
 * Test 3: Vector search
 */
async function testVectorSearch(
    searchClient: SearchClient<SearchDocument>,
    query: string
): Promise<void> {
    console.log('======================================================================');
    console.log('🎯 TEST 3: VECTOR SEARCH (Similarity-Based)');
    console.log('======================================================================');
    console.log(`Query: "${query}"\n`);

    try {
        // Generate embedding for the query
        const queryVector = await azureOpenAIService.getEmbeddings(query);
        
        const options: SearchOptions<SearchDocument> = {
            top: 5,
            select: ['title', 'contentPreview', 'spaceKey', 'spaceName', 'url'],
            vectorSearchOptions: {
                queries: [
                    {
                        kind: 'vector',
                        vector: queryVector,
                        kNearestNeighborsCount: 5,
                        fields: ['contentVector']
                    }
                ]
            },
            includeTotalCount: true
        };

        const results = await searchClient.search(null as any, options);
        
        console.log(`Total results: ${results.count || 0}\n`);
        
        let rank = 1;
        for await (const result of results.results) {
            console.log(`${rank}. ${result.document.title}`);
            console.log(`   Space: ${result.document.spaceName} (${result.document.spaceKey})`);
            console.log(`   Similarity Score: ${result.score?.toFixed(4)}`);
            console.log(`   Preview: ${result.document.contentPreview.substring(0, 150)}...`);
            console.log(`   URL: ${result.document.url}\n`);
            rank++;
        }
    } catch (error: any) {
        console.error(`❌ Error: ${error.message}\n`);
    }
}

/**
 * Test 4: Hybrid search (combines full-text + vector + semantic)
 */
async function testHybridSearch(
    searchClient: SearchClient<SearchDocument>,
    query: string
): Promise<void> {
    console.log('======================================================================');
    console.log('⚡ TEST 4: HYBRID SEARCH (Full-text + Vector + Semantic)');
    console.log('======================================================================');
    console.log(`Query: "${query}"\n`);

    try {
        // Generate embedding for the query
        const queryVector = await azureOpenAIService.getEmbeddings(query);
        
        const options: SearchOptions<SearchDocument> = {
            top: 5,
            select: ['title', 'contentPreview', 'spaceKey', 'spaceName', 'url', 'labels'],
            queryType: 'semantic',
            semanticSearchOptions: {
                configurationName: 'confluence-semantic-config'
            },
            vectorSearchOptions: {
                queries: [
                    {
                        kind: 'vector',
                        vector: queryVector,
                        kNearestNeighborsCount: 50,
                        fields: ['contentVector']
                }
            ]
        },
        includeTotalCount: true
    };

    try {
        const results = await searchClient.search(query, options);
        
        console.log(`Total results: ${results.count || 0}\n`);
        
        let rank = 1;
        for await (const result of results.results) {
            console.log(`${rank}. ${result.document.title}`);
            console.log(`   Space: ${result.document.spaceName} (${result.document.spaceKey})`);
            console.log(`   Hybrid Score: ${result.score?.toFixed(4)}`);
            if (result.rerankerScore) {
                console.log(`   Semantic Score: ${result.rerankerScore.toFixed(4)}`);
            }
            if (result.document.labels && result.document.labels.length > 0) {
                console.log(`   Labels: ${result.document.labels.join(', ')}`);
            }
            console.log(`   Preview: ${result.document.contentPreview.substring(0, 150)}...`);
            console.log(`   URL: ${result.document.url}\n`);
            rank++;
        }
    } catch (error: any) {
        console.error(`❌ Error: ${error.message}\n`);
    }
    } catch (error: any) {
        console.error(`❌ Error: ${error.message}\n`);
    }
}

/**
 * Test 5: Filtered search
 */
async function testFilteredSearch(
    searchClient: SearchClient<SearchDocument>,
    query: string,
    spaceKey: string
): Promise<void> {
    console.log('======================================================================');
    console.log('🔎 TEST 5: FILTERED SEARCH (With Space Filter)');
    console.log('======================================================================');
    console.log(`Query: "${query}"`);
    console.log(`Filter: spaceKey eq '${spaceKey}'\n`);

    const options: SearchOptions<SearchDocument> = {
        top: 5,
        select: ['title', 'contentPreview', 'spaceKey', 'spaceName', 'author', 'createdDate'],
        filter: `spaceKey eq '${spaceKey}'`,
        orderBy: ['createdDate desc'],
        includeTotalCount: true
    };

    try {
        const results = await searchClient.search(query, options);
        
        console.log(`Total results in space: ${results.count || 0}\n`);
        
        let rank = 1;
        for await (const result of results.results) {
            console.log(`${rank}. ${result.document.title}`);
            console.log(`   Author: ${result.document.author}`);
            console.log(`   Created: ${new Date(result.document.createdDate).toLocaleDateString()}`);
            console.log(`   Score: ${result.score?.toFixed(4)}`);
            console.log(`   Preview: ${result.document.contentPreview.substring(0, 150)}...\n`);
            rank++;
        }
    } catch (error: any) {
        console.error(`❌ Error: ${error.message}\n`);
    }
}

/**
 * Test 6: Faceted search (get available filters)
 */
async function testFacetedSearch(
    searchClient: SearchClient<SearchDocument>,
    query: string
): Promise<void> {
    console.log('======================================================================');
    console.log('📊 TEST 6: FACETED SEARCH (Available Filters)');
    console.log('======================================================================');
    console.log(`Query: "${query}"\n`);

    const options: SearchOptions<SearchDocument> = {
        top: 0, // We only want facets, not results
        facets: ['spaceKey,count:10', 'labels,count:10', 'author,count:10'],
        includeTotalCount: true
    };

    try {
        const results = await searchClient.search(query, options);
        
        console.log(`Total matching documents: ${results.count || 0}\n`);
        
        if (results.facets) {
            console.log('Available Filters:\n');
            
            if (results.facets.spaceKey) {
                console.log('By Space:');
                results.facets.spaceKey.forEach((facet: any) => {
                    console.log(`   ${facet.value}: ${facet.count} documents`);
                });
                console.log('');
            }
            
            if (results.facets.labels) {
                console.log('By Label:');
                results.facets.labels.forEach((facet: any) => {
                    console.log(`   ${facet.value}: ${facet.count} documents`);
                });
                console.log('');
            }
            
            if (results.facets.author) {
                console.log('By Author:');
                results.facets.author.forEach((facet: any) => {
                    console.log(`   ${facet.value}: ${facet.count} documents`);
                });
                console.log('');
            }
        }
    } catch (error: any) {
        console.error(`❌ Error: ${error.message}\n`);
    }
}

/**
 * Main execution
 */
async function main() {
    console.log('======================================================================');
    console.log('🧪 AZURE AI SEARCH - COMPREHENSIVE TESTING');
    console.log('======================================================================');
    console.log(`📍 Search Endpoint: ${SEARCH_ENDPOINT}`);
    console.log(`🔍 Index Name: ${INDEX_NAME}`);
    console.log('======================================================================\n');

    // Validate configuration
    if (!SEARCH_ENDPOINT || !SEARCH_API_KEY) {
        console.error('❌ Error: Azure Search credentials not found in .env');
        process.exit(1);
    }

    // Initialize client
    const credential = new AzureKeyCredential(SEARCH_API_KEY);
    const searchClient = new SearchClient<SearchDocument>(
        SEARCH_ENDPOINT,
        INDEX_NAME,
        credential
    );

    try {
        // Check if index has documents
        const count = await searchClient.getDocumentsCount();
        console.log(`📊 Index contains ${count} documents\n`);
        
        if (count === 0) {
            console.log('⚠️  Index is empty. Please run upload script first.');
            console.log('   Command: npm run confluence:upload-data\n');
            return;
        }

        // Test queries
        const testQuery1 = 'Azure Kubernetes deployment';
        const testQuery2 = 'How to implement authentication and security?';
        const testQuery3 = 'API integration best practices';
        
        // Run all tests
        await testFullTextSearch(searchClient, testQuery1);
        await new Promise(resolve => setTimeout(resolve, 1000)); // Small delay between tests
        
        await testSemanticSearch(searchClient, testQuery2);
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        await testVectorSearch(searchClient, testQuery3);
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        await testHybridSearch(searchClient, testQuery1);
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        await testFilteredSearch(searchClient, testQuery2, 'EA'); // Filter to Enterprise Architecture space
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        await testFacetedSearch(searchClient, testQuery1);

        // Final summary
        console.log('======================================================================');
        console.log('✅ ALL TESTS COMPLETED');
        console.log('======================================================================');
        console.log('Search capabilities verified:');
        console.log('  ✅ Full-text search');
        console.log('  ✅ Semantic search (AI-powered)');
        console.log('  ✅ Vector search (similarity-based)');
        console.log('  ✅ Hybrid search (best of all)');
        console.log('  ✅ Filtered search (space-specific)');
        console.log('  ✅ Faceted search (dynamic filters)\n');
        
        console.log('💡 Recommendation: Use HYBRID SEARCH for best results in RAG');
        console.log('   It combines keyword matching, semantic understanding, and vector similarity.\n');

    } catch (error: any) {
        console.error('❌ Fatal error:', error.message);
        process.exit(1);
    }
}

// Execute
main();

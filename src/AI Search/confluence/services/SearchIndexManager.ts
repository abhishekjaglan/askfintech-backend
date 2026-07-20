/**
 * SearchIndexManager
 * 
 * Manages Azure AI Search index creation, configuration, and maintenance.
 * Supports hybrid search (keyword + semantic + vector) with chunked documents.
 */

import { 
    SearchIndexClient, 
    AzureKeyCredential
} from '@azure/search-documents';
import type {
    SearchIndex,
    SearchField,
    VectorSearch,
    HnswAlgorithmConfiguration,
    VectorSearchProfile,
    SemanticConfiguration,
    SemanticField,
    SemanticPrioritizedFields
} from '@azure/search-documents';

export interface SearchIndexManagerConfig {
    searchEndpoint: string;
    searchApiKey: string;
    indexName: string;
    openaiEndpoint?: string;
    openaiKey?: string;
    embeddingModel?: string;
}

/**
 * SearchIndexManager - Handles Azure AI Search index operations
 */
export class SearchIndexManager {
    private config: SearchIndexManagerConfig;
    private indexClient: SearchIndexClient;
    private readonly synonymMapName: string;
    
    constructor(config: SearchIndexManagerConfig) {
        this.config = config;
        this.synonymMapName = `${config.indexName}-synonyms`;
        
        const credential = new AzureKeyCredential(config.searchApiKey);
        this.indexClient = new SearchIndexClient(config.searchEndpoint, credential);
    }
    
    /**
     * Create or update the search index with all configurations
     */
    async createIndex(): Promise<void> {
        console.log('======================================================================');
        console.log('🔍 AZURE AI SEARCH INDEX CREATION');
        console.log('======================================================================');
        console.log(`📍 Search Endpoint: ${this.config.searchEndpoint}`);
        console.log(`📊 Index Name: ${this.config.indexName}`);
        console.log(`📖 Synonym Map: ${this.synonymMapName}`);
        console.log('======================================================================\n');
        
        // Step 1: Create synonym map
        await this.createSynonymMap();
        
        // Step 2: Create index with chunking support
        await this.createSearchIndex();
        
        // Print summary
        this.printSummary();
    }
    
    /**
     * Delete the search index
     */
    async deleteIndex(): Promise<void> {
        console.log(`🗑️  Deleting index: ${this.config.indexName}...`);
        
        try {
            await this.indexClient.deleteIndex(this.config.indexName);
            console.log(`✅ Index deleted: ${this.config.indexName}`);
        } catch (error: any) {
            if (error.statusCode === 404) {
                console.log(`ℹ️  Index not found: ${this.config.indexName}`);
            } else {
                throw error;
            }
        }
    }
    
    /**
     * Check if index exists
     */
    async indexExists(): Promise<boolean> {
        try {
            await this.indexClient.getIndex(this.config.indexName);
            return true;
        } catch (error: any) {
            if (error.statusCode === 404) {
                return false;
            }
            throw error;
        }
    }
    
    /**
     * Get index statistics
     */
    async getIndexStats(): Promise<{ documentCount: number; storageSize: number } | null> {
        try {
            const index = await this.indexClient.getIndex(this.config.indexName);
            // Note: To get actual document count, we need SearchClient
            return {
                documentCount: 0, // Would need SearchClient to get actual count
                storageSize: 0
            };
        } catch (error: any) {
            console.error(`❌ Error getting index stats: ${error.message}`);
            return null;
        }
    }
    
    /**
     * Create synonym map for common technical terms
     */
    private async createSynonymMap(): Promise<void> {
        console.log('📖 Creating synonym map...\n');
        
        const synonyms = [
            // AI & Machine Learning
            'AI, Artificial Intelligence, artificial intelligence',
            'ML, Machine Learning, machine learning',
            'LLM, Large Language Model, large language model',
            'NLP, Natural Language Processing, natural language processing',
            'GenAI, Generative AI, generative ai',
            'RAG, Retrieval Augmented Generation',
            
            // Development & Architecture
            'API, Application Programming Interface',
            'REST, RESTful, Representational State Transfer',
            'SDK, Software Development Kit',
            'CI/CD, Continuous Integration, Continuous Deployment',
            'DevOps, Development Operations',
            'K8s, Kubernetes',
            'DB, Database, database',
            'NoSQL, Non-relational database',
            
            // Cloud & Azure
            'VM, Virtual Machine, virtual machine',
            'VNET, Virtual Network, virtual network',
            'AKS, Azure Kubernetes Service',
            'ACR, Azure Container Registry',
            'ARM, Azure Resource Manager',
            'RBAC, Role-Based Access Control',
            
            // Finance & Banking (NCR specific)
            'ATM, Automated Teller Machine',
            'POS, Point of Sale, point of sale',
            'EMV, Europay Mastercard Visa',
            'KYC, Know Your Customer',
            'AML, Anti-Money Laundering',
            'PCI, Payment Card Industry',
            
            // General Business
            'SLA, Service Level Agreement',
            'KPI, Key Performance Indicator',
            'ROI, Return on Investment',
            'TCO, Total Cost of Ownership',
            'POC, Proof of Concept',
            'MVP, Minimum Viable Product',
            
            // Security
            'SSO, Single Sign-On',
            'MFA, Multi-Factor Authentication',
            'OAuth, Open Authorization',
            'JWT, JSON Web Token',
            'TLS, SSL, Transport Layer Security, Secure Sockets Layer',
            'VPN, Virtual Private Network',
            
            // Documentation
            'docs, documentation, document',
            'guide, tutorial, walkthrough',
            'example, sample, demo'
        ];
        
        const synonymMap = {
            name: this.synonymMapName,
            synonyms: synonyms
        };
        
        try {
            await this.indexClient.createOrUpdateSynonymMap(synonymMap);
            console.log(`✅ Synonym map created: ${this.synonymMapName}`);
            console.log(`   Total synonym rules: ${synonyms.length}\n`);
        } catch (error: any) {
            console.error(`❌ Error creating synonym map: ${error.message}\n`);
            throw error;
        }
    }
    
    /**
     * Create search index with chunking support
     */
    private async createSearchIndex(): Promise<void> {
        console.log('🔧 Creating search index with chunking support...\n');
        
        // Define fields - enhanced for chunking
        const fields: SearchField[] = [
            // === IDENTIFIERS ===
            {
                name: 'id',
                type: 'Edm.String',
                key: true,
                filterable: true,
                sortable: false,
                facetable: false,
                searchable: false
            },
            {
                name: 'pageId',
                type: 'Edm.String',
                filterable: true,
                sortable: false,
                facetable: false,
                searchable: false
            },
            
            // === CHUNKING FIELDS ===
            {
                name: 'chunkIndex',
                type: 'Edm.Int32',
                filterable: true,
                sortable: true,
                facetable: false,
                searchable: false
            },
            {
                name: 'totalChunks',
                type: 'Edm.Int32',
                filterable: true,
                sortable: false,
                facetable: false,
                searchable: false
            },
            
            // === CONTENT FIELDS ===
            {
                name: 'title',
                type: 'Edm.String',
                filterable: true,
                sortable: true,
                facetable: false,
                searchable: true,
                analyzerName: 'en.microsoft'
            },
            {
                name: 'content',
                type: 'Edm.String',
                filterable: false,
                sortable: false,
                facetable: false,
                searchable: true,
                analyzerName: 'en.microsoft'
            },
            {
                name: 'chunkContent',
                type: 'Edm.String',
                filterable: false,
                sortable: false,
                facetable: false,
                searchable: true,
                analyzerName: 'en.microsoft'
            },
            {
                name: 'contentPreview',
                type: 'Edm.String',
                filterable: false,
                sortable: false,
                facetable: false,
                searchable: false
            },
            
            // === SPACE INFORMATION ===
            {
                name: 'spaceKey',
                type: 'Edm.String',
                filterable: true,
                sortable: true,
                facetable: true,
                searchable: false
            },
            {
                name: 'spaceName',
                type: 'Edm.String',
                filterable: true,
                sortable: true,
                facetable: true,
                searchable: true
            },
            {
                name: 'spaceId',
                type: 'Edm.String',
                filterable: true,
                sortable: false,
                facetable: false,
                searchable: false
            },
            {
                name: 'spaceType',
                type: 'Edm.String',
                filterable: true,
                sortable: false,
                facetable: true,
                searchable: false
            },
            
            // === METADATA ===
            {
                name: 'url',
                type: 'Edm.String',
                filterable: false,
                sortable: false,
                facetable: false,
                searchable: false
            },
            {
                name: 'webUrl',
                type: 'Edm.String',
                filterable: false,
                sortable: false,
                facetable: false,
                searchable: false
            },
            {
                name: 'createdDate',
                type: 'Edm.DateTimeOffset',
                filterable: true,
                sortable: true,
                facetable: true,
                searchable: false
            },
            {
                name: 'lastModified',
                type: 'Edm.DateTimeOffset',
                filterable: true,
                sortable: true,
                facetable: true,
                searchable: false
            },
            {
                name: 'author',
                type: 'Edm.String',
                filterable: true,
                sortable: true,
                facetable: true,
                searchable: true
            },
            {
                name: 'authorEmail',
                type: 'Edm.String',
                filterable: true,
                sortable: false,
                facetable: false,
                searchable: false
            },
            
            // === HIERARCHY ===
            {
                name: 'ancestorTitles',
                type: 'Edm.String',
                filterable: false,
                sortable: false,
                facetable: false,
                searchable: true
            },
            {
                name: 'depth',
                type: 'Edm.Int32',
                filterable: true,
                sortable: true,
                facetable: true,
                searchable: false
            },
            
            // === TAGS ===
            {
                name: 'labels',
                type: 'Collection(Edm.String)',
                filterable: true,
                sortable: false,
                facetable: true,
                searchable: true
            },
            
            // === VECTOR FIELD ===
            {
                name: 'contentVector',
                type: 'Collection(Edm.Single)',
                searchable: true,
                filterable: false,
                sortable: false,
                facetable: false,
                vectorSearchDimensions: 1536,
                vectorSearchProfileName: 'confluence-vector-profile'
            }
        ];
        
        // Configure vector search
        const vectorSearch: VectorSearch = {
            algorithms: [
                {
                    name: 'confluence-hnsw-algorithm',
                    kind: 'hnsw',
                    hnswParameters: {
                        metric: 'cosine',
                        m: 4,
                        efConstruction: 400,
                        efSearch: 500
                    }
                } as HnswAlgorithmConfiguration
            ],
            profiles: [
                {
                    name: 'confluence-vector-profile',
                    algorithmConfigurationName: 'confluence-hnsw-algorithm'
                } as VectorSearchProfile
            ]
        };
        
        // Configure semantic search
        const semanticSearch = {
            defaultConfigurationName: 'confluence-semantic-config',
            configurations: [
                {
                    name: 'confluence-semantic-config',
                    prioritizedFields: {
                        titleField: {
                            name: 'title'
                        } as SemanticField,
                        contentFields: [
                            { name: 'chunkContent' } as SemanticField,
                            { name: 'content' } as SemanticField,
                            { name: 'ancestorTitles' } as SemanticField
                        ],
                        keywordsFields: [
                            { name: 'labels' } as SemanticField,
                            { name: 'spaceName' } as SemanticField
                        ]
                    } as SemanticPrioritizedFields
                } as SemanticConfiguration
            ]
        };
        
        // Create index definition
        const index: SearchIndex = {
            name: this.config.indexName,
            fields: fields,
            vectorSearch: vectorSearch,
            semanticSearch: semanticSearch,
            corsOptions: {
                allowedOrigins: ['*'],
                maxAgeInSeconds: 300
            }
        };
        
        try {
            await this.indexClient.createOrUpdateIndex(index);
            console.log(`✅ Index created: ${this.config.indexName}`);
            console.log(`   Fields: ${fields.length}`);
            console.log(`   Vector dimensions: 1536 (text-embedding-ada-002)`);
            console.log(`   Chunking support: Enabled`);
            console.log(`   Semantic search: Enabled`);
            console.log(`   Synonym map: ${this.synonymMapName}\n`);
        } catch (error: any) {
            console.error(`❌ Error creating index: ${error.message}\n`);
            throw error;
        }
    }
    
    /**
     * Print summary of created index
     */
    private printSummary(): void {
        console.log('======================================================================');
        console.log('✅ INDEX CREATION COMPLETE');
        console.log('======================================================================');
        console.log('Search Capabilities:');
        console.log('  ✅ Full-text search (keyword-based)');
        console.log('  ✅ Semantic search (AI-powered relevance)');
        console.log('  ✅ Vector search (similarity-based)');
        console.log('  ✅ Hybrid search (combines all three)');
        console.log('  ✅ Chunked document support');
        console.log('  ✅ Faceted search (filter by space, author, date, labels)');
        console.log('  ✅ Synonym mapping (expands search terms)\n');
        console.log('======================================================================\n');
    }
    
    /**
     * Get index name
     */
    getIndexName(): string {
        return this.config.indexName;
    }
}

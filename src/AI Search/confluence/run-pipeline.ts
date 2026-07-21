/**
 * Run Pipeline - CLI Entry Point
 * 
 * Command-line interface for running the Confluence indexing pipeline.
 * 
 * Usage:
 *   npm run confluence:pipeline              # Run full pipeline
 *   npm run confluence:pipeline -- --skip-extraction    # Skip extraction, use existing data
 *   npm run confluence:pipeline -- --skip-index         # Skip index creation
 *   npm run confluence:pipeline -- --recreate-index     # Delete and recreate index
 *   npm run confluence:pipeline -- --extract-only       # Only run extraction
 *   npm run confluence:pipeline -- --upload-only        # Only run upload
 */

import * as dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { 
    ConfluenceIndexingOrchestrator, 
    createOrchestratorFromEnv 
} from './ConfluenceIndexingOrchestrator.js';

// Disable TLS certificate validation for corporate proxies
// process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// Load environment variables
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.join(__dirname, '../../../.env') });

/**
 * Parse command-line arguments
 */
function parseArgs(): {
    skipExtraction: boolean;
    skipIndexCreation: boolean;
    recreateIndex: boolean;
    extractOnly: boolean;
    uploadOnly: boolean;
    indexOnly: boolean;
    help: boolean;
} {
    const args = process.argv.slice(2);
    
    return {
        skipExtraction: args.includes('--skip-extraction') || args.includes('-se'),
        skipIndexCreation: args.includes('--skip-index') || args.includes('-si'),
        recreateIndex: args.includes('--recreate-index') || args.includes('-ri'),
        extractOnly: args.includes('--extract-only') || args.includes('-eo'),
        uploadOnly: args.includes('--upload-only') || args.includes('-uo'),
        indexOnly: args.includes('--index-only') || args.includes('-io'),
        help: args.includes('--help') || args.includes('-h')
    };
}

/**
 * Print usage information
 */
function printUsage(): void {
    console.log(`
╔══════════════════════════════════════════════════════════════════╗
║          CONFLUENCE INDEXING PIPELINE - HELP                      ║
╚══════════════════════════════════════════════════════════════════╝

USAGE:
  npm run confluence:pipeline [options]

OPTIONS:
  --help, -h              Show this help message

  FULL PIPELINE OPTIONS:
  --skip-extraction, -se  Skip extraction, use existing blob data
  --skip-index, -si       Skip index creation, use existing index
  --recreate-index, -ri   Delete and recreate the search index

  SINGLE STAGE OPTIONS:
  --extract-only, -eo     Run only the extraction stage
  --index-only, -io       Run only the index creation stage
  --upload-only, -uo      Run only the upload stage (uses existing blob data)

EXAMPLES:
  # Run full pipeline (extract, create index, upload)
  npm run confluence:pipeline

  # Re-index existing data (skip extraction)
  npm run confluence:pipeline -- --skip-extraction

  # Fresh start (recreate index)
  npm run confluence:pipeline -- --recreate-index

  # Only extract documents to blob storage
  npm run confluence:pipeline -- --extract-only

  # Only upload existing data to search
  npm run confluence:pipeline -- --upload-only

ENVIRONMENT VARIABLES:
  CONFLUENCE_PIPELINE_BASE_URL     Confluence v1 API base URL (e.g., https://instance.atlassian.net/wiki)
  CONFLUENCE_BASE_URL              Fallback if CONFLUENCE_PIPELINE_BASE_URL not set
  CONFLUENCE_EMAIL                 Confluence user email
  CONFLUENCE_API_TOKEN             Confluence API token
  AZURE_BLOB_STORAGE_CONNECTION_STRING  Azure Storage connection string
  CONFLUENCE_CONTAINER_NAME        Blob container name (default: rag-confluence)
  AZURE_SEARCH_ENDPOINT            Azure AI Search endpoint
  AZURE_SEARCH_API_KEY             Azure AI Search API key
  CONFLUENCE_INDEX_NAME            Search index name (default: confluence-rag-index)
  AZURE_OPENAI_ENDPOINT            Azure OpenAI endpoint
  AZURE_OPENAI_KEY                 Azure OpenAI API key
  AZURE_OPENAI_EMBEDDING_MODEL     Embedding model (default: text-embedding-ada-002)
`);
}

/**
 * Main execution
 */
async function main(): Promise<void> {
    const args = parseArgs();
    
    // Show help if requested
    if (args.help) {
        printUsage();
        process.exit(0);
    }
    
    console.log('\n');
    console.log('╔══════════════════════════════════════════════════════════════════╗');
    console.log('║          CONFLUENCE INDEXING PIPELINE                             ║');
    console.log('╚══════════════════════════════════════════════════════════════════╝\n');
    
    try {
        // Create orchestrator from environment
        const orchestrator = createOrchestratorFromEnv();
        
        // Determine what to run
        if (args.extractOnly) {
            console.log('📋 Mode: EXTRACTION ONLY\n');
            const documents = await orchestrator.runExtraction();
            console.log(`\n✅ Extraction complete: ${documents.length} documents\n`);
            
        } else if (args.indexOnly) {
            console.log('📋 Mode: INDEX CREATION ONLY\n');
            await orchestrator.runIndexCreation(args.recreateIndex);
            console.log('\n✅ Index creation complete\n');
            
        } else if (args.uploadOnly) {
            console.log('📋 Mode: UPLOAD ONLY\n');
            await orchestrator.runUpload();
            console.log('\n✅ Upload complete\n');
            
        } else {
            // Run full pipeline
            console.log('📋 Mode: FULL PIPELINE\n');
            
            if (args.skipExtraction) console.log('   ⏭️  Skipping extraction (using existing blob data)');
            if (args.skipIndexCreation) console.log('   ⏭️  Skipping index creation (using existing index)');
            if (args.recreateIndex) console.log('   🔄 Recreating index (deleting existing)');
            console.log('');
            
            const result = await orchestrator.run({
                skipExtraction: args.skipExtraction,
                skipIndexCreation: args.skipIndexCreation,
                recreateIndex: args.recreateIndex
            });
            
            // Exit with appropriate code
            if (!result.success) {
                process.exit(1);
            }
        }
        
    } catch (error: any) {
        console.error(`\n❌ Fatal error: ${error.message}\n`);
        
        if (error.message.includes('Missing required configuration')) {
            console.log('Please ensure all required environment variables are set.');
            console.log('Run with --help for more information.\n');
        }
        
        process.exit(1);
    }
}

// Execute
main();

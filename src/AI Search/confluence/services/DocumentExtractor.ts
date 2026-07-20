/**
 * DocumentExtractor
 * 
 * Extracts pages from Confluence spaces and prepares them for indexing.
 * Handles content extraction, HTML cleaning, and metadata collection.
 */

import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { ConfluenceClient } from '../utils/confluenceClient.js';
import type { 
    ConfluencePageContent, 
    PageDocument, 
    TargetSpace 
} from '../types.js';

export interface DocumentExtractorConfig {
    // Confluence settings
    confluenceBaseUrl: string;
    confluenceEmail: string;
    confluenceApiToken: string;
    
    // Azure Storage settings
    azureStorageConnectionString: string;
    containerName: string;
    
    // Processing settings
    maxRetries?: number;
    retryDelay?: number;
}

export interface ExtractionResult {
    success: boolean;
    documents: PageDocument[];
    stats: {
        totalPages: number;
        extractedPages: number;
        failedPages: number;
        bySpace: Array<{
            spaceName: string;
            spaceKey: string;
            totalPages: number;
            extractedPages: number;
            errors: number;
        }>;
    };
    errors: Array<{
        spaceKey: string;
        pageId?: string;
        message: string;
    }>;
    durationMs: number;
}

/**
 * DocumentExtractor - Handles Confluence content extraction
 */
export class DocumentExtractor {
    private config: DocumentExtractorConfig;
    private confluenceClient: ConfluenceClient;
    private containerClient: ContainerClient | null = null;
    private initialized: boolean = false;
    
    // Hardcoded target spaces as requested
    private readonly TARGET_SPACES: TargetSpace[] = [
        { key: '~712020058d27bbe809426096aa5af2d0deb47a', name: 'GL PFA Team' },
        { key: 'NCRSecureSDLC', name: 'NCR Secure SDLC' },
        { key: 'CLOUDPLATFORMSERVICES', name: 'Cloud Platform Services' },
        { key: 'GAssist', name: 'GAssist' },
        { key: 'EA', name: 'Enterprise Architecture' },
        { key: 'CTDEA', name: 'CTD Enterprise Architecture' }
    ];
    
    constructor(config: DocumentExtractorConfig) {
        this.config = config;
        
        this.confluenceClient = new ConfluenceClient({
            baseUrl: config.confluenceBaseUrl,
            email: config.confluenceEmail,
            apiToken: config.confluenceApiToken,
            maxRetries: config.maxRetries || 3,
            retryDelay: config.retryDelay || 1000
        });
    }
    
    /**
     * Initialize Azure Blob Storage connection
     */
    async initialize(): Promise<void> {
        if (this.initialized) return;
        
        console.log('☁️  Initializing Azure Blob Storage...\n');
        
        const blobServiceClient = BlobServiceClient.fromConnectionString(
            this.config.azureStorageConnectionString
        );
        
        this.containerClient = blobServiceClient.getContainerClient(this.config.containerName);
        
        // Create container if it doesn't exist
        const containerExists = await this.containerClient.exists();
        if (!containerExists) {
            console.log(`📦 Creating container: ${this.config.containerName}...`);
            await this.containerClient.create({
                metadata: {
                    purpose: 'Confluence RAG Documentation',
                    createdAt: new Date().toISOString()
                }
            });
            console.log('✅ Container created\n');
        } else {
            console.log(`✅ Container exists: ${this.config.containerName}\n`);
        }
        
        this.initialized = true;
    }
    
    /**
     * Get configured target spaces
     */
    getTargetSpaces(): TargetSpace[] {
        return [...this.TARGET_SPACES];
    }
    
    /**
     * Extract all pages from target spaces
     */
    async extractAll(
        onProgress?: (space: string, current: number, total: number) => void
    ): Promise<ExtractionResult> {
        await this.initialize();
        
        const startTime = Date.now();
        const allDocuments: PageDocument[] = [];
        const errors: Array<{ spaceKey: string; pageId?: string; message: string }> = [];
        const spaceStats: ExtractionResult['stats']['bySpace'] = [];
        
        console.log('======================================================================');
        console.log('🚀 CONFLUENCE DOCUMENT EXTRACTION');
        console.log('======================================================================');
        console.log(`📍 Source: ${this.config.confluenceBaseUrl}`);
        console.log(`☁️  Target: Azure Blob Storage - Container: ${this.config.containerName}`);
        console.log(`📊 Spaces: ${this.TARGET_SPACES.length} target spaces`);
        console.log('======================================================================\n');
        
        for (const space of this.TARGET_SPACES) {
            const spaceResult = await this.extractSpace(space, onProgress);
            
            allDocuments.push(...spaceResult.documents);
            errors.push(...spaceResult.errors);
            
            spaceStats.push({
                spaceName: space.name,
                spaceKey: space.key,
                totalPages: spaceResult.totalPages,
                extractedPages: spaceResult.documents.length,
                errors: spaceResult.errors.length
            });
        }
        
        const durationMs = Date.now() - startTime;
        
        // Print summary
        this.printExtractionSummary(allDocuments, errors, spaceStats, durationMs);
        
        return {
            success: errors.length === 0,
            documents: allDocuments,
            stats: {
                totalPages: spaceStats.reduce((sum, s) => sum + s.totalPages, 0),
                extractedPages: allDocuments.length,
                failedPages: errors.length,
                bySpace: spaceStats
            },
            errors,
            durationMs
        };
    }
    
    /**
     * Extract pages from a single space
     */
    async extractSpace(
        space: TargetSpace,
        onProgress?: (space: string, current: number, total: number) => void
    ): Promise<{
        documents: PageDocument[];
        totalPages: number;
        errors: Array<{ spaceKey: string; pageId?: string; message: string }>;
    }> {
        console.log('----------------------------------------------------------------------');
        console.log(`📁 Processing Space: ${space.name}`);
        console.log(`   Key: ${space.key}`);
        console.log('----------------------------------------------------------------------\n');
        
        const documents: PageDocument[] = [];
        const errors: Array<{ spaceKey: string; pageId?: string; message: string }> = [];
        
        try {
            // Step 1: Get all pages in space
            console.log('📥 Step 1: Fetching pages from space...');
            const pages = await this.confluenceClient.getSpacePages(space.key);
            console.log(`✅ Found ${pages.length} pages\n`);
            
            // Step 2: Extract content from each page
            console.log('📤 Step 2: Extracting content...\n');
            
            for (let i = 0; i < pages.length; i++) {
                const page = pages[i];
                
                if (!page) {
                    console.error(`   ❌ Undefined page at index ${i}`);
                    errors.push({ spaceKey: space.key, message: `Undefined page at index ${i}` });
                    continue;
                }
                
                try {
                    // Get full page content
                    const pageContent = await this.confluenceClient.getPageContent(page.id);
                    
                    if (!pageContent) {
                        console.error(`   ❌ Failed to fetch content for: ${page.title}`);
                        errors.push({ 
                            spaceKey: space.key, 
                            pageId: page.id, 
                            message: `Failed to fetch content for page: ${page.title}` 
                        });
                        continue;
                    }
                    
                    // Create document
                    const document = this.createPageDocument(pageContent, space.key, space.name);
                    documents.push(document);
                    
                    // Upload to blob storage
                    if (this.containerClient) {
                        await this.uploadToBlob(document);
                    }
                    
                    // Progress indicator
                    if ((i + 1) % 10 === 0 || i === pages.length - 1) {
                        console.log(`   Progress: ${i + 1}/${pages.length} pages extracted...`);
                    }
                    
                    if (onProgress) {
                        onProgress(space.name, i + 1, pages.length);
                    }
                    
                } catch (error: any) {
                    console.error(`   ❌ Error processing page ${page.id}: ${error.message}`);
                    errors.push({ 
                        spaceKey: space.key, 
                        pageId: page.id, 
                        message: error.message 
                    });
                }
            }
            
            console.log(`\n✅ Space completed: ${documents.length}/${pages.length} pages extracted\n`);
            
            return { documents, totalPages: pages.length, errors };
            
        } catch (error: any) {
            console.error(`❌ Error processing space ${space.key}: ${error.message}\n`);
            errors.push({ spaceKey: space.key, message: error.message });
            return { documents, totalPages: 0, errors };
        }
    }
    
    /**
     * Extract single page by ID
     */
    async extractPage(pageId: string, spaceKey: string, spaceName: string): Promise<PageDocument | null> {
        try {
            const pageContent = await this.confluenceClient.getPageContent(pageId);
            
            if (!pageContent) {
                return null;
            }
            
            return this.createPageDocument(pageContent, spaceKey, spaceName);
            
        } catch (error: any) {
            console.error(`❌ Error extracting page ${pageId}: ${error.message}`);
            return null;
        }
    }
    
    /**
     * Create PageDocument from Confluence page content
     */
    private createPageDocument(
        pageContent: ConfluencePageContent,
        spaceKey: string,
        spaceName: string
    ): PageDocument {
        const rawHtml = pageContent.body?.storage?.value || '';
        const cleanContent = this.cleanHtmlContent(rawHtml);
        
        const ancestors = (pageContent.ancestors || []).map(a => ({
            id: a.id,
            title: a.title
        }));
        
        const ancestorTitles = ancestors.map(a => a.title).join(' > ');
        
        const labels = (pageContent.metadata?.labels?.results || [])
            .map(label => label.name);
        
        const webUrl = pageContent._links?.webui
            ? `${this.config.confluenceBaseUrl}${pageContent._links.webui}`
            : `${this.config.confluenceBaseUrl}/pages/${pageContent.id}`;
        
        const blobPath = `${spaceKey}/${pageContent.id}.json`;
        
        return {
            id: `confluence_${spaceKey}_${pageContent.id}`,
            pageId: String(pageContent.id),
            
            title: pageContent.title,
            content: cleanContent,
            contentPreview: cleanContent.substring(0, 500),
            
            spaceKey: spaceKey,
            spaceName: spaceName,
            spaceId: String(pageContent.space?.id || ''),
            spaceType: pageContent.space?.type || '',
            
            url: webUrl,
            webUrl: webUrl,
            createdDate: pageContent.history?.createdDate || new Date().toISOString(),
            lastModified: pageContent.version?.when || new Date().toISOString(),
            author: pageContent.version?.by?.displayName || 'Unknown',
            authorEmail: pageContent.version?.by?.email || null,
            
            ancestors: ancestors,
            ancestorTitles: ancestorTitles,
            depth: ancestors.length,
            
            labels: labels,
            
            blobPath: blobPath,
            extractedAt: new Date().toISOString(),
            version: pageContent.version?.number || 1
        };
    }
    
    /**
     * Clean HTML content to plain text with proper table handling
     * Preserves table structure as markdown-style tables for better context
     */
    private cleanHtmlContent(html: string): string {
        let content = html;
        
        // Step 1: Process tables before stripping HTML
        content = this.processHtmlTables(content);
        
        // Step 2: Process lists to preserve structure
        content = this.processHtmlLists(content);
        
        // Step 3: Process headings
        content = content
            .replace(/<h1[^>]*>(.*?)<\/h1>/gi, '\n# $1\n')
            .replace(/<h2[^>]*>(.*?)<\/h2>/gi, '\n## $1\n')
            .replace(/<h3[^>]*>(.*?)<\/h3>/gi, '\n### $1\n')
            .replace(/<h4[^>]*>(.*?)<\/h4>/gi, '\n#### $1\n')
            .replace(/<h5[^>]*>(.*?)<\/h5>/gi, '\n##### $1\n')
            .replace(/<h6[^>]*>(.*?)<\/h6>/gi, '\n###### $1\n');
        
        // Step 4: Process paragraphs and line breaks
        content = content
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/p>/gi, '\n\n')
            .replace(/<p[^>]*>/gi, '')
            .replace(/<\/div>/gi, '\n')
            .replace(/<div[^>]*>/gi, '');
        
        // Step 5: Process links - keep text and URL
        content = content.replace(/<a[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi, '$2 ($1)');
        
        // Step 6: Process bold and italic
        content = content
            .replace(/<strong[^>]*>(.*?)<\/strong>/gi, '**$1**')
            .replace(/<b[^>]*>(.*?)<\/b>/gi, '**$1**')
            .replace(/<em[^>]*>(.*?)<\/em>/gi, '*$1*')
            .replace(/<i[^>]*>(.*?)<\/i>/gi, '*$1*');
        
        // Step 7: Process code blocks
        content = content
            .replace(/<pre[^>]*><code[^>]*>(.*?)<\/code><\/pre>/gis, '\n```\n$1\n```\n')
            .replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`');
        
        // Step 8: Remove remaining HTML tags
        content = content.replace(/<[^>]+>/g, '');
        
        // Step 9: Decode HTML entities
        content = this.decodeHtmlEntities(content);
        
        // Step 10: Clean up whitespace while preserving intentional line breaks
        content = content
            .replace(/\n{3,}/g, '\n\n')        // Max 2 consecutive newlines
            .replace(/[ \t]+/g, ' ')           // Normalize horizontal whitespace
            .replace(/^\s+|\s+$/gm, '')        // Trim each line
            .trim();
        
        return content;
    }
    
    /**
     * Process HTML tables and convert to markdown-style format
     * Preserves table structure, headers, and cell relationships
     */
    private processHtmlTables(html: string): string {
        let content = html;
        
        // Find all tables
        const tableRegex = /<table[^>]*>([\s\S]*?)<\/table>/gi;
        
        content = content.replace(tableRegex, (match, tableContent) => {
            return this.convertTableToMarkdown(tableContent);
        });
        
        return content;
    }
    
    /**
     * Convert a single HTML table to markdown format
     */
    private convertTableToMarkdown(tableHtml: string): string {
        const rows: string[][] = [];
        let hasHeader = false;
        
        // Extract rows
        const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
        let rowMatch;
        
        while ((rowMatch = rowRegex.exec(tableHtml)) !== null) {
            const rowContent = rowMatch[1] ?? '';
            const cells: string[] = [];
            
            // Check for header cells (th) or data cells (td)
            const cellRegex = /<(th|td)[^>]*>([\s\S]*?)<\/\1>/gi;
            let cellMatch;
            let isHeaderRow = false;
            
            while ((cellMatch = cellRegex.exec(rowContent)) !== null) {
                const cellType = (cellMatch[1] ?? 'td').toLowerCase();
                let cellText = cellMatch[2] ?? '';
                
                // Clean cell content (remove nested HTML, keep text)
                cellText = cellText
                    .replace(/<br\s*\/?>/gi, ' ')
                    .replace(/<[^>]+>/g, '')
                    .replace(/\s+/g, ' ')
                    .trim();
                
                // Decode entities in cell
                cellText = this.decodeHtmlEntities(cellText);
                
                cells.push(cellText);
                
                if (cellType === 'th') {
                    isHeaderRow = true;
                }
            }
            
            if (cells.length > 0) {
                rows.push(cells);
                if (isHeaderRow && rows.length === 1) {
                    hasHeader = true;
                }
            }
        }
        
        if (rows.length === 0) {
            return '';
        }
        
        // Build markdown table
        const lines: string[] = ['\n'];
        
        // Normalize column count
        const maxCols = Math.max(...rows.map(r => r.length));
        
        rows.forEach((row, index) => {
            // Pad row to max columns
            while (row.length < maxCols) {
                row.push('');
            }
            
            // Create table row
            const rowStr = '| ' + row.join(' | ') + ' |';
            lines.push(rowStr);
            
            // Add separator after header row
            if (index === 0) {
                const separator = '| ' + row.map(() => '---').join(' | ') + ' |';
                lines.push(separator);
            }
        });
        
        lines.push('\n');
        
        // Also create a text-based representation for better embedding
        const textRepresentation = this.createTableTextRepresentation(rows, hasHeader);
        
        return lines.join('\n') + '\n' + textRepresentation;
    }
    
    /**
     * Create a text-based representation of table data for better semantic understanding
     * This helps embeddings capture the relationships between table headers and values
     */
    private createTableTextRepresentation(rows: string[][], hasHeader: boolean): string {
        if (rows.length === 0) return '';
        
        const lines: string[] = ['[Table Content Summary]'];
        
        if (hasHeader && rows.length > 1) {
            const headers = rows[0] ?? [];
            const dataRows = rows.slice(1);
            
            // Create structured text: "Header1: Value1, Header2: Value2" for each row
            dataRows.forEach((dataRow, rowIndex) => {
                const pairs: string[] = [];
                headers.forEach((header, colIndex) => {
                    const value = dataRow[colIndex] || '';
                    if (header && value) {
                        pairs.push(`${header}: ${value}`);
                    }
                });
                if (pairs.length > 0) {
                    lines.push(`Row ${rowIndex + 1}: ${pairs.join('; ')}`);
                }
            });
        } else {
            // No header - just describe the table structure
            rows.forEach((row, rowIndex) => {
                const nonEmpty = row.filter(cell => cell.trim());
                if (nonEmpty.length > 0) {
                    lines.push(`Row ${rowIndex + 1}: ${nonEmpty.join(', ')}`);
                }
            });
        }
        
        lines.push('[End Table]');
        return lines.join('\n');
    }
    
    /**
     * Process HTML lists (ul, ol) to preserve structure
     */
    private processHtmlLists(html: string): string {
        let content = html;
        
        // Process unordered lists
        content = content.replace(/<ul[^>]*>([\s\S]*?)<\/ul>/gi, (match, listContent) => {
            return this.convertListToText(listContent, false);
        });
        
        // Process ordered lists
        content = content.replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (match, listContent) => {
            return this.convertListToText(listContent, true);
        });
        
        return content;
    }
    
    /**
     * Convert HTML list to text format
     */
    private convertListToText(listHtml: string, ordered: boolean): string {
        const items: string[] = [];
        const itemRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
        let itemMatch;
        let index = 1;
        
        while ((itemMatch = itemRegex.exec(listHtml)) !== null) {
            let itemText = (itemMatch[1] ?? '')
                .replace(/<[^>]+>/g, '')
                .replace(/\s+/g, ' ')
                .trim();
            
            itemText = this.decodeHtmlEntities(itemText);
            
            if (itemText) {
                const prefix = ordered ? `${index}. ` : '- ';
                items.push(prefix + itemText);
                index++;
            }
        }
        
        return '\n' + items.join('\n') + '\n';
    }
    
    /**
     * Decode common HTML entities
     */
    private decodeHtmlEntities(text: string): string {
        return text
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&#x27;/g, "'")
            .replace(/&#x2F;/g, '/')
            .replace(/&apos;/g, "'")
            .replace(/&ndash;/g, '–')
            .replace(/&mdash;/g, '—')
            .replace(/&hellip;/g, '...')
            .replace(/&bull;/g, '•')
            .replace(/&copy;/g, '©')
            .replace(/&reg;/g, '®')
            .replace(/&trade;/g, '™')
            .replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(parseInt(dec, 10)))
            .replace(/&#x([0-9a-fA-F]+);/g, (match, hex) => String.fromCharCode(parseInt(hex, 16)));
    }
    
    /**
     * Upload document to Azure Blob Storage
     */
    private async uploadToBlob(document: PageDocument): Promise<void> {
        if (!this.containerClient) {
            throw new Error('Container client not initialized');
        }
        
        const blockBlobClient = this.containerClient.getBlockBlobClient(document.blobPath);
        const content = JSON.stringify(document, null, 2);
        
        await blockBlobClient.upload(content, content.length, {
            blobHTTPHeaders: {
                blobContentType: 'application/json'
            },
            metadata: {
                spaceKey: document.spaceKey,
                pageId: document.pageId,
                extractedAt: document.extractedAt
            }
        });
    }
    
    /**
     * Read existing documents from blob storage
     */
    async readDocumentsFromBlob(): Promise<PageDocument[]> {
        await this.initialize();
        
        if (!this.containerClient) {
            throw new Error('Container client not initialized');
        }
        
        console.log('📥 Reading documents from Azure Blob Storage...\n');
        
        const documents: PageDocument[] = [];
        
        for await (const blob of this.containerClient.listBlobsFlat()) {
            try {
                // Skip virtual directory markers (blobs without .json extension)
                if (!blob.name.endsWith('.json')) {
                    continue;
                }
                
                const blobClient = this.containerClient.getBlobClient(blob.name);
                const downloadResponse = await blobClient.download();
                const content = await this.streamToString(downloadResponse.readableStreamBody!);
                
                if (!content || content.trim().length === 0) {
                    console.log(`   ⚠️  Skipping empty blob: ${blob.name}`);
                    continue;
                }
                
                const doc = JSON.parse(content);
                
                if (!doc.id || !doc.pageId || !doc.title) {
                    console.error(`   ❌ Missing required fields in blob ${blob.name}`);
                    continue;
                }
                
                documents.push(doc);
                
            } catch (error: any) {
                console.error(`   ❌ Error processing blob ${blob.name}: ${error.message}`);
            }
        }
        
        console.log(`✅ Total documents loaded: ${documents.length}\n`);
        return documents;
    }
    
    /**
     * Helper to convert stream to string
     */
    private async streamToString(readableStream: NodeJS.ReadableStream): Promise<string> {
        return new Promise((resolve, reject) => {
            const chunks: Buffer[] = [];
            readableStream.on('data', (data) => {
                chunks.push(Buffer.from(data));
            });
            readableStream.on('end', () => {
                resolve(Buffer.concat(chunks).toString('utf8'));
            });
            readableStream.on('error', reject);
        });
    }
    
    /**
     * Print extraction summary
     */
    private printExtractionSummary(
        documents: PageDocument[],
        errors: Array<{ spaceKey: string; pageId?: string; message: string }>,
        spaceStats: ExtractionResult['stats']['bySpace'],
        durationMs: number
    ): void {
        console.log('\n======================================================================');
        console.log('📊 EXTRACTION SUMMARY');
        console.log('======================================================================');
        console.log(`✅ Total Pages Extracted: ${documents.length}`);
        console.log(`❌ Total Errors: ${errors.length}`);
        console.log(`⏱️  Duration: ${Math.round(durationMs / 1000)}s`);
        console.log('======================================================================\n');
        
        console.log('📋 Per-Space Statistics:');
        console.log('----------------------------------------------------------------------');
        
        for (const stat of spaceStats) {
            const successRate = stat.totalPages > 0
                ? ((stat.extractedPages / stat.totalPages) * 100).toFixed(1)
                : '0.0';
            console.log(`${stat.spaceName}:`);
            console.log(`   Pages: ${stat.extractedPages}/${stat.totalPages} (${successRate}% success)`);
            if (stat.errors > 0) {
                console.log(`   Errors: ${stat.errors}`);
            }
        }
        
        console.log('======================================================================\n');
    }
}

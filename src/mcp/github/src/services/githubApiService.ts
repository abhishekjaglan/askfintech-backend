import { config } from '../utils/config.js';

export class GitHubApiService {
  private baseUrl: string;
  private headers: Record<string, string>;
  private org: string;
  private token: string;

  constructor(baseUrl: string = config.GITHUB_BASE_URL, token: string = config.GITHUB_TOKEN, org: string = config.GITHUB_ORG) {
    this.baseUrl = baseUrl;
    this.org = org;
    this.token = token;
    
    if (!token || token.length < 10) {
      console.error('[GitHubApiService] Invalid or missing GitHub token');
      throw new Error('GitHub token is required and must be valid');
    }
    
    this.headers = {
      'Authorization': `Bearer ${this.token}`,
      'Accept': 'application/vnd.github.v3+json',
      'User-Agent': 'JIRA-MCP-GitHub-Integration'
    };
  }

  private async fetchJson(endpoint: string): Promise<any> {
    const url = `${this.baseUrl}${endpoint}`;
    console.log(`[GitHubApiService] Fetching: ${url}`);
    
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: this.headers
      });

      if (!response.ok) {
        console.error(`[GitHubApiService] Error ${response.status}: ${response.statusText}`);
        return null;
      }

      const data = await response.json();
      console.log(`[GitHubApiService] Success: received data`);
      return data;
    } catch (error) {
      console.error(`[GitHubApiService] Error fetching ${url}:`, error);
      return null;
    }
  }

  // Test method to verify authentication works
  async testAuthentication(): Promise<boolean> {
    try {
      console.log('[GitHubApiService] Testing authentication...');
      const user = await this.fetchJson('/user');
      if (user && user.login) {
        console.log(`[GitHubApiService] Authentication successful. User: ${user.login}`);
        return true;
      } else {
        console.error('[GitHubApiService] Authentication failed - no user data returned');
        return false;
      }
    } catch (error) {
      console.error('[GitHubApiService] Authentication test failed:', error);
      return false;
    }
  }

  /**
   * Parse repository name to extract owner and repo
   * Handles formats:
   * - "https://github.com/owner/repo" -> { owner: "owner", repo: "repo" }
   * - "owner/repo" -> { owner: "owner", repo: "repo" }
   * - "repo" -> { owner: this.org, repo: "repo" }
   */
  private parseRepositoryName(repositoryName: string): { owner: string; repo: string } {
    // Strip full GitHub URL prefix if present
    const githubUrlPattern = /^https?:\/\/github\.com\//i;
    const cleaned = repositoryName.replace(githubUrlPattern, '').replace(/\/$/, '');

    if (cleaned.includes('/')) {
      const [owner, ...repoParts] = cleaned.split('/').filter(p => p.trim());
      const repo = repoParts.join('/');
      return { owner: owner || this.org, repo };
    }
    return { owner: this.org, repo: cleaned };
  }
  
  async getRepositoryMetadata(repositoryName: string): Promise<any> {
    try {
      const { owner, repo } = this.parseRepositoryName(repositoryName);
      console.log(`[GitHubApiService] Fetching repository metadata for: ${owner}/${repo}`);
      
      // Construct the endpoint for the specific repository
      const endpoint = `/repos/${owner}/${repo}`;
      const repoData = await this.fetchJson(endpoint);
      
      if (!repoData) {
        console.error(`[GitHubApiService] Repository not found: ${repositoryName}`);
        return null;
      }

      console.log(`[GitHubApiService] Successfully retrieved metadata for repository: ${repositoryName}`);
      return repoData;
    } catch (error) {
      console.error(`[GitHubApiService] Error fetching repository metadata for ${repositoryName}:`, error);
      return null;
    }
  }

        /**
     * NEW: Main orchestrator for chunked repository analysis
     * Returns file chunks 
     */
    async getRepositoryChunks(
        repositoryName: string,
        branch: string = 'main',
        maxTokensPerChunk: number = 108000, // Adjusted: 128K context - 20K reserve = 108K available
        excludePatterns: string[] = ['node_modules', '.git', 'dist', 'build', '.next', 'coverage', 'vendor', 'target']
    ): Promise<any> {
        try {
            console.log(`[GitHubApiService] Starting chunked repository analysis for: ${repositoryName}`);
            
            // Step 1: Fetch repository code
            const repoCode = await this.getRepositoryCode(repositoryName, branch);
            if (!repoCode?.files) {
                return { 
                    error: `Repository code not found for: ${repositoryName}`,
                    repository: repositoryName,
                    branch: branch
                };
            }

            // Step 2: Filter relevant files (no internal analysis)
            const relevantFiles = this.filterRelevantFiles(repoCode.files, excludePatterns);
            console.log(`[GitHubApiService] Filtered to ${relevantFiles.length} relevant files from ${repoCode.totalFiles} total`);

            // Step 3: Create intelligent chunks for LLM processing
            const chunks = this.createLLMOptimizedChunks(relevantFiles, maxTokensPerChunk);
            
            // Step 4: Basic repository metadata (no heavy analysis)
            const technologies = this.detectTechnologies(relevantFiles);
            const basicStructure = this.analyzeBasicStructure(relevantFiles);

            return {
                repository: repositoryName,
                branch: branch,
                timestamp: new Date().toISOString(),
                summary: {
                    totalFilesInRepo: repoCode.totalFiles,
                    relevantFiles: relevantFiles.length,
                    totalChunks: chunks.length,
                    technologies: technologies,
                    basicStructure: basicStructure
                },
                chunks: chunks.map((chunk, index) => ({
                    chunkIndex: index,
                    chunkId: `${repositoryName}-chunk-${index}`,
                    fileCount: chunk.length,
                    estimatedTokens: chunk.reduce((sum, file) => sum + (file.estimatedTokens || 0), 0),
                    files: chunk.map(file => ({
                        path: file.path,
                        content: file.content,
                        size: file.size,
                        extension: this.getFileExtension(file.path),
                        priority: file.priority,
                        estimatedTokens: file.estimatedTokens
                    }))
                }))
            };

        } catch (error) {
            console.error(`[GitHubApiService] Error in chunked repository analysis:`, error);
            throw error;
        }
    }

    async getRepositoryCode(repositoryName: string, branch: string = 'main'): Promise<any> {
        try {
        const { owner, repo } = this.parseRepositoryName(repositoryName);
        console.log(`[GitHubApiService] Fetching all code for repository: ${owner}/${repo} on branch: ${branch}`);
        
        // First, get the repository tree recursively
        const treeEndpoint = `/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`;
        const treeData = await this.fetchJson(treeEndpoint);
        
        if (!treeData || !treeData.tree) {
            console.error(`[GitHubApiService] Repository tree not found for: ${owner}/${repo}`);
            return null;
        }

        const files: any[] = [];
        const filesToFetch = treeData.tree.filter((item: any) => item.type === 'blob');
        
        console.log(`[GitHubApiService] Found ${filesToFetch.length} files to fetch`);

        // Fetch content for each file
        for (const file of filesToFetch) {
            try {
            console.log(`[GitHubApiService] Fetching content for: ${file.path}`);
            
            // Get file content using the blob SHA
            const contentEndpoint = `/repos/${owner}/${repo}/git/blobs/${file.sha}`;
            const contentData = await this.fetchJson(contentEndpoint);
            
            if (contentData && contentData.content) {
                // Decode base64 content
                const decodedContent = Buffer.from(contentData.content, 'base64').toString('utf-8');
                
                files.push({
                path: file.path,
                sha: file.sha,
                size: file.size,
                url: file.url,
                content: decodedContent,
                encoding: contentData.encoding
                });
            } else {
                console.warn(`[GitHubApiService] Could not fetch content for: ${file.path}`);
                files.push({
                path: file.path,
                sha: file.sha,
                size: file.size,
                url: file.url,
                content: null,
                error: 'Could not fetch content'
                });
            }
            } catch (fileError) {
            console.error(`[GitHubApiService] Error fetching content for ${file.path}:`, fileError);
            files.push({
                path: file.path,
                sha: file.sha,
                size: file.size,
                url: file.url,
                content: null,
                error: fileError instanceof Error ? fileError.message : 'Unknown error'
            });
            }
        }

        const result = {
            repository: repositoryName,
            branch: branch,
            totalFiles: files.length,
            files: files,
            tree: treeData.tree
        };

        console.log(`[GitHubApiService] Successfully retrieved code for repository: ${repositoryName} (${files.length} files)`);
        return result;
        } catch (error) {
        console.error(`[GitHubApiService] Error fetching repository code for ${repositoryName}:`, error);
        return null;
        }
    }

    detectTechnologies(files: any[]): string[] {
        const technologies = new Set<string>();
        
        files.forEach(file => {
            const path = file.path.toLowerCase();
            const ext = this.getFileExtension(path);
            
            // Detect by file extension
            const techMap: Record<string, string> = {
                '.js': 'JavaScript',
                '.ts': 'TypeScript',
                '.py': 'Python',
                '.java': 'Java',
                '.cs': 'C#',
                '.go': 'Go',
                '.rb': 'Ruby',
                '.php': 'PHP',
                '.cpp': 'C++',
                '.c': 'C'
            };
            
            if (techMap[ext]) {
                technologies.add(techMap[ext]);
            }
            
            // Detect by filename
            if (path.includes('package.json')) technologies.add('Node.js');
            if (path.includes('requirements.txt')) technologies.add('Python');
            if (path.includes('dockerfile')) technologies.add('Docker');
            if (path.includes('docker-compose')) technologies.add('Docker Compose');
            if (path.includes('.env')) technologies.add('Environment Variables');
        });
        
        return Array.from(technologies);
    }

    // Helper methods for file analysis
    getFileExtension(path: string): string {
        const parts = path.split('.');
        return parts.length > 1 ? '.' + parts[parts.length - 1] : '';
    }

    /**
     * Estimates token count for content (rough approximation: 1 token ≈ 4 characters)
     * @param content String content to estimate
     * @returns Estimated token count
     */
    private estimateTokenCount(content: string): number {
        // Conservative estimate: 1 token = 3.5 characters (including overhead)
        return Math.ceil(content.length / 3.5);
    }

  /**
   * Filter files relevant for SDLC analysis
   */
    private filterRelevantFiles(files: any[], excludePatterns: string[]): any[] {
        return files.filter(file => {
            if (!file.content) return false;
            
            const path = file.path.toLowerCase();
            
            // Exclude patterns
            for (const pattern of excludePatterns) {
                if (path.includes(pattern.toLowerCase())) {
                    return false;
                }
            }
            
            // Include relevant file types for SDLC analysis
            const relevantExtensions = [
                '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.cs', '.go', '.rb', '.php', 
                '.cpp', '.c', '.h', '.json', '.yml', '.yaml', '.xml', '.sql', '.md', 
                '.txt', '.env', '.config', '.toml', '.ini', '.sh', '.bat', '.ps1', '.Dockerfile'
            ];
            
            return relevantExtensions.some(ext => path.endsWith(ext)) || 
                    path.includes('dockerfile') || 
                    path.includes('makefile') ||
                    path.includes('readme') ||
                    path.includes('license') ||
                    path.includes('package.json') ||
                    path.includes('docker-compose') ||
                    path.includes('requirements.txt');
        });
    }

  /**
   * Create chunks optimized for LLM analysis
   */
    private createLLMOptimizedChunks(files: any[], maxTokensPerChunk: number): any[][] {
        const chunks: any[][] = [];
        const reserveTokens = 20000; // Reserve for system prompt (2K) + user query (1K) + LLM response (16K) + buffer (1K)
        const effectiveMaxTokens = maxTokensPerChunk - reserveTokens;
        
        console.log(`[GitHubApiService] Creating LLM-optimized chunks with ${effectiveMaxTokens} effective tokens`);
        
        // Sort by priority and group related files
        const prioritizedFiles = this.prioritizeForLLMAnalysis(files);
        
        let currentChunk: any[] = [];
        let currentChunkTokens = 0;

        for (const file of prioritizedFiles) {
            const fileTokens = this.estimateTokenCount(file.content) + 200; // Metadata overhead
            const priority = this.calculateFilePriority(file.path);
            
            // Skip oversized files
            if (fileTokens > effectiveMaxTokens) {
                console.warn(`[GitHubApiService] Skipping oversized file: ${file.path} (${fileTokens} tokens)`);
                continue;
            }
            
            // Start new chunk if this would exceed limit
            if (currentChunkTokens + fileTokens > effectiveMaxTokens && currentChunk.length > 0) {
                console.log(`[GitHubApiService] LLM chunk ${chunks.length + 1} completed: ${currentChunk.length} files, ~${currentChunkTokens} tokens`);
                chunks.push([...currentChunk]);
                currentChunk = [];
                currentChunkTokens = 0;
            }
            
            // Add file to current chunk
            currentChunk.push({
                ...file,
                estimatedTokens: fileTokens,
                priority: priority
            });
            currentChunkTokens += fileTokens;
        }
        
        // Add final chunk
        if (currentChunk.length > 0) {
            console.log(`[GitHubApiService] Final LLM chunk ${chunks.length + 1}: ${currentChunk.length} files, ~${currentChunkTokens} tokens`);
            chunks.push(currentChunk);
        }
        
        console.log(`[GitHubApiService] Created ${chunks.length} LLM-optimized chunks`);
        return chunks;
    }

    /**
     * Prioritize files for LLM analysis
     */
    private prioritizeForLLMAnalysis(files: any[]): any[] {
        return [...files].sort((a, b) => {
            const aPriority = this.calculateFilePriority(a.path);
            const bPriority = this.calculateFilePriority(b.path);
            
            if (aPriority !== bPriority) {
                return bPriority - aPriority; // Higher priority first
            }
            
            // Same priority, prefer smaller files
            const aTokens = this.estimateTokenCount(a.content || '');
            const bTokens = this.estimateTokenCount(b.content || '');
            return aTokens - bTokens;
        });
    }

    /**
     * Calculate file priority for LLM analysis
     */
    private calculateFilePriority(path: string): number {
        const lowerPath = path.toLowerCase();
        
        // Critical configuration files (highest priority)
        if (lowerPath.includes('package.json')) return 100;
        if (lowerPath.includes('dockerfile')) return 95;
        if (lowerPath.includes('docker-compose')) return 90;
        if (lowerPath.includes('tsconfig.json')) return 85;
        if (lowerPath.includes('.env') && !lowerPath.includes('example')) return 80;
        
        // Main application files
        if (lowerPath.includes('index.') || lowerPath.includes('main.')) return 75;
        if (lowerPath.includes('app.')) return 70;
        if (lowerPath.includes('server.')) return 65;
        if (lowerPath.includes('config.')) return 60;
        
        // Source code files
        if (lowerPath.endsWith('.ts') || lowerPath.endsWith('.tsx')) return 50;
        if (lowerPath.endsWith('.js') || lowerPath.endsWith('.jsx')) return 45;
        if (lowerPath.endsWith('.py')) return 45;
        if (lowerPath.endsWith('.java')) return 45;
        
        // Documentation and other files
        if (lowerPath.includes('readme')) return 25;
        if (lowerPath.endsWith('.md')) return 20;
        if (lowerPath.endsWith('.json')) return 15;
        
        return 10;
    }

    /**
     * Basic structure analysis (lightweight, no heavy processing)
     */
    private analyzeBasicStructure(files: any[]): any {
        const structure = {
            hasTests: false,
            hasDocumentation: false,
            hasConfigFiles: false,
            hasSecurityFiles: false,
            hasCICD: false,
            directories: new Set<string>()
        };
        
        files.forEach(file => {
            const path = file.path.toLowerCase();
            
            if (path.includes('test') || path.includes('spec')) structure.hasTests = true;
            if (path.includes('readme') || path.includes('doc')) structure.hasDocumentation = true;
            if (path.includes('config') || path.includes('.env')) structure.hasConfigFiles = true;
            if (path.includes('security') || path.includes('auth')) structure.hasSecurityFiles = true;
            if (path.includes('.github') || path.includes('ci') || path.includes('pipeline')) structure.hasCICD = true;
            
            const dir = path.split('/')[0];
            structure.directories.add(dir);
        });
        
        return {
            ...structure,
            directories: Array.from(structure.directories)
        };
    }
}

export const githubApiService = new GitHubApiService();
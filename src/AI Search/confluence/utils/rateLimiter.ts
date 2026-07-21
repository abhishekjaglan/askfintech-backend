/**
 * Rate Limiter Utility
 * Enforces 10 requests per second limit for Confluence API
 */

export class RateLimiter {
    private queue: Array<() => Promise<any>> = [];
    private processing = false;
    private requestsThisSecond = 0;
    private lastResetTime = Date.now();
    private readonly maxRequestsPerSecond: number;
    private readonly resetInterval = 1000; // 1 second

    constructor(maxRequestsPerSecond: number = 10) {
        this.maxRequestsPerSecond = maxRequestsPerSecond;
    }

    /**
     * Execute a function with rate limiting
     */
    async execute<T>(fn: () => Promise<T>): Promise<T> {
        return new Promise((resolve, reject) => {
            this.queue.push(async () => {
                try {
                    const result = await fn();
                    resolve(result);
                } catch (error) {
                    reject(error);
                }
            });

            if (!this.processing) {
                this.processQueue();
            }
        });
    }

    private async processQueue(): Promise<void> {
        this.processing = true;

        while (this.queue.length > 0) {
            const now = Date.now();
            
            // Reset counter if a second has passed
            if (now - this.lastResetTime >= this.resetInterval) {
                this.requestsThisSecond = 0;
                this.lastResetTime = now;
            }

            // If we've hit the limit, wait until the next second
            if (this.requestsThisSecond >= this.maxRequestsPerSecond) {
                const waitTime = this.resetInterval - (now - this.lastResetTime);
                await this.sleep(waitTime);
                this.requestsThisSecond = 0;
                this.lastResetTime = Date.now();
            }

            // Execute next request
            const fn = this.queue.shift();
            if (fn) {
                this.requestsThisSecond++;
                await fn();
            }
        }

        this.processing = false;
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Get current queue size
     */
    getQueueSize(): number {
        return this.queue.length;
    }

    /**
     * Get requests processed this second
     */
    getCurrentRate(): number {
        return this.requestsThisSecond;
    }
}

/**
 * Progress Tracker Utility
 * Tracks and logs progress during long-running operations
 */

import * as fs from 'fs';
import * as path from 'path';

export interface ProgressState {
    startTime: string;
    lastUpdateTime: string;
    completedItems: number;
    totalItems: number;
    failedItems: number;
    currentItem?: string;
    errors: Array<{
        item?: string;
        error: string;
        timestamp: string;
    }>;
}

export class ProgressTracker {
    private state: ProgressState;
    private saveInterval: number;
    private lastSaveTime: number = 0;
    private progressFilePath: string;

    constructor(
        totalItems: number,
        progressFilePath: string,
        saveInterval: number = 10000 // Save every 10 seconds
    ) {
        this.progressFilePath = progressFilePath;
        this.saveInterval = saveInterval;

        // Try to load existing progress
        if (fs.existsSync(progressFilePath)) {
            console.log('📂 Loading existing progress...');
            const data = fs.readFileSync(progressFilePath, 'utf-8');
            this.state = JSON.parse(data);
            console.log(`✅ Resumed: ${this.state.completedItems}/${this.state.totalItems} items completed`);
        } else {
            // Initialize new progress
            this.state = {
                startTime: new Date().toISOString(),
                lastUpdateTime: new Date().toISOString(),
                completedItems: 0,
                totalItems,
                failedItems: 0,
                errors: []
            };
        }
    }

    /**
     * Update progress for completed item
     */
    updateProgress(currentItem?: string): void {
        this.state.completedItems++;
        if (currentItem !== undefined) {
            this.state.currentItem = currentItem;
        }
        this.state.lastUpdateTime = new Date().toISOString();

        // Log progress every 10 items
        if (this.state.completedItems % 10 === 0) {
            this.logProgress();
        }

        // Save periodically
        const now = Date.now();
        if (now - this.lastSaveTime >= this.saveInterval) {
            this.save();
            this.lastSaveTime = now;
        }
    }

    /**
     * Record a failed item
     */
    recordError(error: string, item?: string): void {
        this.state.failedItems++;
        const errorEntry: { item?: string; error: string; timestamp: string } = {
            error,
            timestamp: new Date().toISOString()
        };
        if (item !== undefined) {
            errorEntry.item = item;
        }
        this.state.errors.push(errorEntry);
        console.error(`❌ Error processing ${item || 'item'}: ${error}`);
    }

    /**
     * Log current progress
     */
    logProgress(): void {
        const percentage = ((this.state.completedItems / this.state.totalItems) * 100).toFixed(1);
        const elapsed = this.getElapsedTime();
        const eta = this.getETA();
        
        console.log(`📊 Progress: ${this.state.completedItems}/${this.state.totalItems} (${percentage}%) | Elapsed: ${elapsed} | ETA: ${eta}`);
        
        if (this.state.currentItem) {
            console.log(`   Current: ${this.state.currentItem}`);
        }
    }

    /**
     * Save progress to file
     */
    save(): void {
        const dir = path.dirname(this.progressFilePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(this.progressFilePath, JSON.stringify(this.state, null, 2));
    }

    /**
     * Get completed item count
     */
    getCompletedCount(): number {
        return this.state.completedItems;
    }

    /**
     * Check if item should be skipped (already processed)
     */
    isCompleted(itemIndex: number): boolean {
        return itemIndex < this.state.completedItems;
    }

    /**
     * Get current state
     */
    getState(): ProgressState {
        return { ...this.state };
    }

    /**
     * Calculate elapsed time
     */
    private getElapsedTime(): string {
        const start = new Date(this.state.startTime).getTime();
        const now = Date.now();
        const elapsed = now - start;
        return this.formatDuration(elapsed);
    }

    /**
     * Calculate ETA
     */
    private getETA(): string {
        if (this.state.completedItems === 0) return 'Calculating...';
        
        const start = new Date(this.state.startTime).getTime();
        const now = Date.now();
        const elapsed = now - start;
        const avgTimePerItem = elapsed / this.state.completedItems;
        const remainingItems = this.state.totalItems - this.state.completedItems;
        const remainingTime = avgTimePerItem * remainingItems;
        
        return this.formatDuration(remainingTime);
    }

    /**
     * Format duration in human-readable format
     */
    private formatDuration(ms: number): string {
        const seconds = Math.floor(ms / 1000);
        const minutes = Math.floor(seconds / 60);
        const hours = Math.floor(minutes / 60);
        
        if (hours > 0) {
            return `${hours}h ${minutes % 60}m`;
        } else if (minutes > 0) {
            return `${minutes}m ${seconds % 60}s`;
        } else {
            return `${seconds}s`;
        }
    }

    /**
     * Print final summary
     */
    printSummary(): void {
        console.log('\n' + '='.repeat(60));
        console.log('📋 EXTRACTION SUMMARY');
        console.log('='.repeat(60));
        console.log(`✅ Completed: ${this.state.completedItems}/${this.state.totalItems}`);
        console.log(`❌ Failed: ${this.state.failedItems}`);
        console.log(`⏱️  Total Time: ${this.getElapsedTime()}`);
        
        if (this.state.errors.length > 0) {
            console.log(`\n⚠️  Errors (${this.state.errors.length}):`);
            this.state.errors.slice(0, 10).forEach(err => {
                console.log(`   - ${err.item || 'Unknown'}: ${err.error}`);
            });
            if (this.state.errors.length > 10) {
                console.log(`   ... and ${this.state.errors.length - 10} more`);
            }
        }
        console.log('='.repeat(60) + '\n');
    }
}

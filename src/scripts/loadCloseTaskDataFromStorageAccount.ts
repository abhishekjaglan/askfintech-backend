/**
 * Data Loader Script for Close Tasks from Azure Storage
 * Downloads CSV from Azure Blob Storage and loads into PostgreSQL close_tasks table
 * 
 * Configuration:
 *   Container: month-end-close-task
 *   Blob: close-task-data.csv
 * 
 * Usage: 
 *   npm run postgres:load-data
 */

import { configDotenv } from 'dotenv';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { parse } from 'csv-parse/sync';
import pg from 'pg';
import { BlobServiceClient } from '@azure/storage-blob';
import { config } from '../shared/utils/config.js';
import { logger } from '../shared/utils/logger.js';

// Load environment variables
configDotenv();

const { Pool } = pg;

interface CloseTaskRow {
    CLOSE_DAY: string;
    NAME: string;
    PARENT: string;
    SCHEDULED_COMPLETION_TIME: string;
    'END_DATE__DEVIATION_': string;
    ACTUAL_COMPLETION_TIME: string;
    ASSIGNEE: string;
    MODULE: string;
    STATUS: string;
}

// Hardcoded configuration
const CONTAINER_NAME = 'month-end-close-task';
const BLOB_NAME = 'close-task-data.csv';
const LOCAL_FILE_NAME = 'close-task-data.csv';

/**
 * Parse timestamp from CSV format
 * Format: "2026-01-09 T: 23:59:00" -> "2026-01-09 23:59:00"
 */
function parseTimestamp(value: string): string | null {
    if (!value || value.trim() === '') return null;
    
    // Remove "T: " and clean up
    const cleaned = value.replace(' T: ', ' ').trim();
    
    // Validate it's a proper timestamp
    const date = new Date(cleaned);
    if (isNaN(date.getTime())) {
        logger.warn(`Invalid timestamp: ${value}`);
        return null;
    }
    
    return cleaned;
}

/**
 * Clean string value
 */
function cleanString(value: string): string | null {
    if (!value || value.trim() === '') return null;
    return value.trim();
}

/**
 * Download CSV file from Azure Blob Storage
 */
async function downloadFromAzure(): Promise<string> {
    logger.info('☁️  Connecting to Azure Blob Storage...');
    
    const connectionString = config.azure_blob_storage_connection_string_source;
    if (!connectionString) {
        throw new Error('AZURE_BLOB_STORAGE_CONNECTION_STRING_SOURCE is not configured');
    }
    
    // Create BlobServiceClient
    const blobServiceClient = BlobServiceClient.fromConnectionString(connectionString);
    const containerClient = blobServiceClient.getContainerClient(CONTAINER_NAME);
    const blobClient = containerClient.getBlobClient(BLOB_NAME);
    
    // Check if blob exists
    const exists = await blobClient.exists();
    if (!exists) {
        throw new Error(`Blob not found: ${CONTAINER_NAME}/${BLOB_NAME}`);
    }
    
    // Clean up any existing CSV files in tmp directory
    const tmpDir = os.tmpdir();
    const localFilePath = path.join(tmpDir, LOCAL_FILE_NAME);
    
    if (fs.existsSync(localFilePath)) {
        logger.info(`🧹 Removing existing file: ${localFilePath}`);
        fs.unlinkSync(localFilePath);
    }
    
    // Download to temporary file
    logger.info(`📥 Downloading ${BLOB_NAME} from ${CONTAINER_NAME}...`);
    await blobClient.downloadToFile(localFilePath);
    
    // Get blob properties to show size
    const properties = await blobClient.getProperties();
    const sizeKB = ((properties.contentLength || 0) / 1024).toFixed(2);
    logger.info(`✅ Downloaded ${sizeKB} KB to ${localFilePath}`);
    
    return localFilePath;
}

/**
 * Load data from CSV into PostgreSQL
 */
async function loadDataFromCSV(csvPath: string, truncate: boolean = true): Promise<void> {
    logger.info('📂 Reading CSV data...');
    
    // Read and parse CSV
    const csvContent = fs.readFileSync(csvPath, 'utf-8');
    const records: CloseTaskRow[] = parse(csvContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true
    });
    
    logger.info(`📊 Found ${records.length} records in CSV`);
    
    // Connect to PostgreSQL - Use write user for data loading
    const pool = new Pool({
        host: config.postgres_host,
        port: config.postgres_port,
        database: config.postgres_db,
        user: config.postgres_write_user,
        password: config.postgres_write_password,
        ssl: config.postgres_ssl ? { rejectUnauthorized: true } : undefined,
    });
    
    const client = await pool.connect();
    
    try {
        logger.info('🔗 Connected to PostgreSQL');
        
        // Clear existing data if truncate is true (outside transaction)
        if (truncate) {
            logger.info('🧹 Clearing existing data...');
            try {
                // Combined command: Clear table AND reset ID sequence
                await client.query('TRUNCATE TABLE close_tasks RESTART IDENTITY');
                logger.info('✅ Table truncated and sequence reset');
            } catch (error: any) {
                logger.warn(`⚠️  TRUNCATE failed (${error.code}): ${error.message}`);
                logger.info('🔄 Falling back to DELETE...');
                await client.query('DELETE FROM close_tasks');
                
                // Try a standalone sequence reset if truncate's RESTART IDENTITY failed
                try {
                    await client.query('ALTER SEQUENCE close_tasks_id_seq RESTART WITH 1');
                    logger.info('✅ Sequence reset via ALTER');
                } catch (seqError) {
                    logger.warn('⚠️  Could not reset sequence (continuing)');
                }
            }
        }
        
        // Start transaction for inserts
        await client.query('BEGIN');
        
        // Prepare insert statement
        const insertQuery = `
            INSERT INTO close_tasks (
                close_day, name, parent, scheduled_completion_time,
                end_date_deviation, actual_completion_time, assignee, module, status
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        `;
        
        // Insert each record
        let successCount = 0;
        let errorCount = 0;
        
        for (const record of records) {
            try {
                const closeDayValue = cleanString(record.CLOSE_DAY);
                const values = [
                    closeDayValue === 'NULL' ? null : closeDayValue,
                    cleanString(record.NAME),
                    cleanString(record.PARENT),
                    parseTimestamp(record.SCHEDULED_COMPLETION_TIME),
                    cleanString(record['END_DATE__DEVIATION_']),
                    parseTimestamp(record.ACTUAL_COMPLETION_TIME),
                    cleanString(record.ASSIGNEE),
                    cleanString(record.MODULE),
                    cleanString(record.STATUS)
                ];
                
                await client.query(insertQuery, values);
                successCount++;
            } catch (error: any) {
                // Log first few errors with full details
                if (errorCount < 3) {
                    logger.error(`Error inserting record "${record.NAME}":`);
                    logger.error(`  Message: ${error.message}`);
                    logger.error(`  Code: ${error.code}`);
                }
                errorCount++;
            }
        }
        
        // Commit transaction
        await client.query('COMMIT');
        
        logger.info(`\n✅ Data loading complete!`);
        logger.info(`   Successful: ${successCount}`);
        logger.info(`   Errors: ${errorCount}`);
        
        // Show sample data
        const sampleResult = await client.query(
            'SELECT close_day, name, assignee, status FROM close_tasks LIMIT 5'
        );
        console.log('\n📋 Sample data:');
        console.table(sampleResult.rows);
        
        // Show statistics
        const statsResult = await client.query(`
            SELECT 
                COUNT(*) as total_tasks,
                COUNT(DISTINCT assignee) as unique_assignees,
                COUNT(DISTINCT module) as unique_modules,
                COUNT(*) FILTER (WHERE status = 'Closed') as closed_tasks,
                COUNT(*) FILTER (WHERE end_date_deviation IS NOT NULL AND end_date_deviation != '') as late_tasks
            FROM close_tasks
        `);
        console.log('\n📊 Statistics:');
        console.table(statsResult.rows);
        
    } catch (error: any) {
        await client.query('ROLLBACK');
        logger.error('❌ Error loading data:', error.message);
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

/**
 * Main execution
 */
async function main(): Promise<void> {
    let localFilePath: string | null = null;
    
    try {
        logger.info(`📋 Configuration:`);
        logger.info(`   Container: ${CONTAINER_NAME}`);
        logger.info(`   Blob: ${BLOB_NAME}`);
        
        // Step 1: Download from Azure
        localFilePath = await downloadFromAzure();
        
        // Step 2: Load into PostgreSQL
        await loadDataFromCSV(localFilePath, true);
        
        logger.info('\n🎉 Data load complete!');
        
    } catch (error: any) {
        logger.error('❌ Fatal error:', error.message);
        throw error;
    } finally {
        // Cleanup: Remove temporary file
        if (localFilePath && fs.existsSync(localFilePath)) {
            fs.unlinkSync(localFilePath);
            logger.info(`🧹 Cleaned up temporary file: ${localFilePath}`);
        }
    }
}

// Run the script
main()
    .then(() => {
        logger.info('✨ Script completed successfully');
        process.exit(0);
    })
    .catch((error) => {
        logger.error('Script failed:', error);
        process.exit(1);
    });
/**
 * Data Loader Script for Close Tasks
 * Loads CSV data into PostgreSQL close_tasks table
 * 
 * Usage: npx ts-node src/scripts/loadCloseTaskData.ts <path-to-csv>
 */

import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse/sync';
import pg from 'pg';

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
        console.warn(`Invalid timestamp: ${value}`);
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

async function loadData(csvPath: string): Promise<void> {
    console.log('📂 Loading CSV data from:', csvPath);
    
    // Read and parse CSV
    const csvContent = fs.readFileSync(csvPath, 'utf-8');
    const records: CloseTaskRow[] = parse(csvContent, {
        columns: true,
        skip_empty_lines: true,
        trim: true
    });
    
    console.log(`📊 Found ${records.length} records in CSV`);
    
    // Connect to PostgreSQL
    const pool = new Pool({
        host: process.env.POSTGRES_LOCAL_HOST || 'localhost',
        port: parseInt(process.env.POSTGRES_PORT || '5432'),
        database: process.env.POSTGRES_LOCAL_DB || 'rag_analytics',
        user: process.env.POSTGRES_LOCAL_USER || 'rag_user',
        password: process.env.POSTGRES_LOCAL_PASSWORD || 'rag_password123',
    });
    
    const client = await pool.connect();
    
    try {
        console.log('🔗 Connected to PostgreSQL');
        
        // Start transaction
        await client.query('BEGIN');
        
        // Clear existing data (optional - comment out to append)
        console.log('🧹 Clearing existing data...');
        await client.query('TRUNCATE TABLE close_tasks RESTART IDENTITY');
        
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
                console.error(`Error inserting record "${record.NAME}":`, error.message);
                errorCount++;
            }
        }
        
        // Commit transaction
        await client.query('COMMIT');
        
        console.log(`\n✅ Data loading complete!`);
        console.log(`   Successful: ${successCount}`);
        console.log(`   Errors: ${errorCount}`);
        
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
        console.error('❌ Error loading data:', error.message);
        throw error;
    } finally {
        client.release();
        await pool.end();
    }
}

// Main execution
const csvPath = process.argv[2];

if (!csvPath) {
    console.error('Usage: npx ts-node src/scripts/loadCloseTaskData.ts <path-to-csv>');
    console.error('Example: npx ts-node src/scripts/loadCloseTaskData.ts "../close-task-data.csv"');
    process.exit(1);
}

const absolutePath = path.isAbsolute(csvPath) ? csvPath : path.resolve(process.cwd(), csvPath);

if (!fs.existsSync(absolutePath)) {
    console.error(`File not found: ${absolutePath}`);
    process.exit(1);
}

loadData(absolutePath)
    .then(() => {
        console.log('\n🎉 Done!');
        process.exit(0);
    })
    .catch((error) => {
        console.error('Fatal error:', error);
        process.exit(1);
    });

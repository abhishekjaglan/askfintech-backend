/**
 * Schema Context Generator for Text-to-SQL
 * Provides table schema, column descriptions, and sample data context to LLM
 * for generating accurate SQL queries
 */

import { config } from '../config.js';
import { PostgresConnection } from '../../database/postgres.js';
import { logger } from '../logger.js';

/**
 * Column definition with semantic meaning
 */
export interface ColumnDefinition {
    name: string;
    dataType: string;
    nullable: boolean;
    description: string;
    sampleValues?: string[];
}

/**
 * Table schema with context for LLM
 */
export interface TableSchema {
    tableName: string;
    description: string;
    columns: ColumnDefinition[];
    sampleRows?: Record<string, any>[];
    domainContext: string;
}

/**
 * Close Tasks table schema - hardcoded for initial implementation
 * This will be your primary data source based on the CSV structure
 */
const CLOSE_TASKS_SCHEMA: TableSchema = {
    tableName: config.postgres_close_tasks_table || 'close_tasks',
    description: 'Month-end financial close tasks tracking. Contains scheduled and actual completion times, assignees, status, and deviation metrics.',
    columns: [
        {
            name: 'id',
            dataType: 'SERIAL PRIMARY KEY',
            nullable: false,
            description: 'Auto-incrementing unique identifier for each task record'
        },
        {
            name: 'close_day',
            dataType: 'VARCHAR(10)',
            nullable: false,
            description: 'Day of the month-end close cycle (e.g., "Day 01", "Day 02", ..., "Day 18"). Indicates which day in the close process this task is scheduled for.',
            sampleValues: ['Day 01', 'Day 04', 'Day 06', 'Day 18']
        },
        {
            name: 'name',
            dataType: 'VARCHAR(255)',
            nullable: false,
            description: 'Name/title of the close task. Describes what the task involves.',
            sampleValues: ['Revenue Accrual', 'Backlog review', 'CLA-Revenue accrual & Deferrals']
        },
        {
            name: 'parent',
            dataType: 'VARCHAR(255)',
            nullable: true,
            description: 'Parent task name if this is a subtask. Empty string (\'\') or NULL for top-level/parent tasks. Non-empty value indicates this is a child/subtask under the named parent task.',
            sampleValues: ['Rev9-Prepare and Post Revenue Accruals', 'Rev7-Special Revenue Recognition Cases', '']
        },
        {
            name: 'scheduled_completion_time',
            dataType: 'TIMESTAMP',
            nullable: true,
            description: 'Scheduled/planned completion date and time for the task (deadline). This is used to determine if a task is late. A task is late when current time (for Open tasks) or actual_completion_time (for Closed tasks) exceeds this timestamp. NULL means no deadline was set.',
            sampleValues: ['2026-01-07 23:59:00', '2026-01-09 23:59:00']
        },
        {
            name: 'end_date_deviation',
            dataType: 'VARCHAR(100)',
            nullable: true,
            description: 'Deviation from scheduled time if task was completed late. Format: "X Day(s) : Y Hour(s) : Z Minute(s)". NULL or empty string if task was completed on-time or early. This is a computed field from the source system showing how much time passed after the deadline.',
            sampleValues: ['0 Day(s) : 8 Hour(s) : 19 Minute(s)', '1 Day(s) : 10 Hour(s) : 16 Minute(s)', '']
        },
        {
            name: 'actual_completion_time',
            dataType: 'TIMESTAMP',
            nullable: true,
            description: 'Actual completion date and time when the task was finished. NULL if the task is not yet completed (status is Open or Pending). Used with scheduled_completion_time to determine if a closed task was completed on-time (actual <= scheduled) or late (actual > scheduled).',
            sampleValues: ['2026-01-07 09:30:54', '2026-01-10 13:18:39']
        },
        {
            name: 'assignee',
            dataType: 'VARCHAR(100)',
            nullable: true,
            description: 'Name of the person assigned to complete the task. May be NULL, empty, or "System_AutoUser" for automated/system tasks or parent/global tasks without a specific assignee.',
            sampleValues: ['Anastasios Michalakis', 'Sarika Venugopal', 'Robert Wisdom', 'System_AutoUser']
        },
        {
            name: 'module',
            dataType: 'VARCHAR(50)',
            nullable: true,
            description: 'Geographic region or business module. Values: GLOBAL (company-wide), NAMER (North America), EMEA (Europe/Middle East/Africa), APAC (Asia Pacific), CLA (Central/Latin America), EUROPE.',
            sampleValues: ['GLOBAL', 'NAMER', 'EMEA', 'APAC', 'CLA', 'EUROPE']
        },
        {
            name: 'status',
            dataType: 'VARCHAR(20)',
            nullable: false,
            description: 'Current status of the task. Values: "Open" (task is in progress, not yet completed), "Closed" (task has been completed), "Pending" (task is waiting/blocked/not started). Status is the primary field for categorizing tasks.',
            sampleValues: ['Closed', 'Open', 'Pending']
        },
        {
            name: 'period',
            dataType: 'VARCHAR(10)',
            nullable: true,
            description: 'Month-End close period in MM-YYYY format (e.g., "01-2026", "12-2025"). Represents which accounting period this task data belongs to.',
            sampleValues: ['01-2026', '12-2025', '02-2026']
        },
        {
            name: 'load_time',
            dataType: 'TIMESTAMP',
            nullable: true,
            description: 'Timestamp when the data was loaded into PostgreSQL. Useful for tracking when data was synced and for historical analysis.',
            sampleValues: ['2026-02-04 13:40:02', '2026-01-15 08:30:15']
        }
    ],
    domainContext: `
This is a financial close management system used by a global finance organization.

## KEY CONCEPTS:
- "Month-end close" refers to the accounting period close process
- "Close days" (Day 01 through Day 18+) represent the sequential days in the close calendar (Day 01 starts from second last day of prior month)
- Parent tasks are high-level milestones; child tasks (subtasks) are specific activities under them
- GLOBAL module means the task applies across all regions
- Revenue accruals, deferrals, and journal entries are common accounting tasks
- Period column tracks which accounting period (MM-YYYY) the data belongs to
- load_time tracks when data was synchronized into the system

## TASK HIERARCHY:
- Parent tasks (parent IS NULL OR parent = '') are top-level milestones
- Subtasks (parent IS NOT NULL AND parent <> '') are specific activities under parent tasks
- Both parent tasks and subtasks can be counted in metrics

## TASK STATUS DEFINITIONS:
- **Open Tasks**: status = 'Open' - Tasks currently in progress, not yet completed
- **Closed Tasks**: status = 'Closed' - Tasks that have been completed
- **Pending Tasks**: status = 'Pending' - Tasks waiting/blocked/not started

## TASK TIMING CALCULATIONS (EXACT LOGIC):

### 1. OPEN TASKS LATE (Currently Overdue):
An OPEN task is LATE when the current time exceeds the scheduled deadline.
SQL Logic:
- WHERE status = 'Open' 
  AND scheduled_completion_time IS NOT NULL 
  AND NOW() > scheduled_completion_time
Note: The system uses EST timezone (UTC-5) for calculations.

### 2. CLOSED TASKS ON-TIME (Completed Before/At Deadline):
A CLOSED task is ON-TIME when actual completion was at or before the deadline.
SQL Logic:
- WHERE status = 'Closed' 
  AND scheduled_completion_time IS NOT NULL 
  AND actual_completion_time IS NOT NULL 
  AND actual_completion_time <= scheduled_completion_time

### 3. CLOSED TASKS LATE (Completed After Deadline):
A CLOSED task is LATE when actual completion was after the deadline.
SQL Logic:
- WHERE status = 'Closed' 
  AND scheduled_completion_time IS NOT NULL 
  AND actual_completion_time IS NOT NULL 
  AND actual_completion_time > scheduled_completion_time
Note: The end_date_deviation column also indicates lateness - if it's NOT NULL and NOT empty, the task was late.

### 4. TASKS WITH INCOMPLETE DATA (NullData):
Tasks that cannot be classified as on-time/late because required timestamps are missing.
SQL Logic:
- WHERE (scheduled_completion_time IS NULL OR actual_completion_time IS NULL) 
  AND status = 'Closed'
OR
- WHERE scheduled_completion_time IS NULL AND status = 'Open'

## SUMMARY QUERIES FOR TASK METRICS:

### Count Open Tasks:
SELECT COUNT(*) FROM close_tasks WHERE status = 'Open'

### Count Closed Tasks:
SELECT COUNT(*) FROM close_tasks WHERE status = 'Closed'

### Count Pending Tasks:
SELECT COUNT(*) FROM close_tasks WHERE status = 'Pending'

### Count Open Tasks Late (Overdue):
SELECT COUNT(*) FROM close_tasks 
WHERE status = 'Open' 
AND scheduled_completion_time IS NOT NULL 
AND NOW() > scheduled_completion_time

### Count Closed Tasks On-Time:
SELECT COUNT(*) FROM close_tasks 
WHERE status = 'Closed' 
AND scheduled_completion_time IS NOT NULL 
AND actual_completion_time IS NOT NULL 
AND actual_completion_time <= scheduled_completion_time

### Count Closed Tasks Late:
SELECT COUNT(*) FROM close_tasks 
WHERE status = 'Closed' 
AND scheduled_completion_time IS NOT NULL 
AND actual_completion_time IS NOT NULL 
AND actual_completion_time > scheduled_completion_time

### Alternative: Use end_date_deviation for late tasks:
SELECT COUNT(*) FROM close_tasks 
WHERE end_date_deviation IS NOT NULL AND end_date_deviation <> ''

## COMMON QUERY PATTERNS:
- Find late/delayed tasks (end_date_deviation IS NOT NULL AND end_date_deviation <> '')
- Group tasks by assignee, module, or close_day
- Compare scheduled vs actual completion times
- Identify parent tasks (parent IS NULL OR parent = '') vs subtasks (parent IS NOT NULL AND parent <> '')
- Filter by status (Closed, Open, Pending)
- Filter by period for historical comparison (WHERE period = '01-2026')
- Track data freshness using load_time
- Compare multiple periods for trend analysis
`
};

/**
 * Get the schema context for close_tasks table
 * Returns a formatted string that provides complete context to the LLM
 */
export function getCloseTasksSchemaContext(): string {
    return buildSchemaContextString(CLOSE_TASKS_SCHEMA);
}

/**
 * Build a formatted schema context string for LLM consumption
 */
function buildSchemaContextString(schema: TableSchema): string {
    let context = `## Database Table: ${schema.tableName}\n\n`;
    context += `**Description:** ${schema.description}\n\n`;
    
    // Column definitions
    context += `### Columns\n\n`;
    context += `| Column | Type | Nullable | Description |\n`;
    context += `|--------|------|----------|-------------|\n`;
    
    for (const col of schema.columns) {
        const nullable = col.nullable ? 'Yes' : 'No';
        context += `| ${col.name} | ${col.dataType} | ${nullable} | ${col.description} |\n`;
    }
    
    // Sample values for key columns
    context += `\n### Sample Values\n\n`;
    for (const col of schema.columns) {
        if (col.sampleValues && col.sampleValues.length > 0) {
            const samples = col.sampleValues.map(v => v === null ? 'NULL' : `'${v}'`).join(', ');
            context += `- **${col.name}**: ${samples}\n`;
        }
    }
    
    // Domain context
    context += `\n### Domain Context\n`;
    context += schema.domainContext;
    
    return context;
}

/**
 * Get schema context dynamically from database (for future use)
 * Queries information_schema for column details
 */
export async function getDynamicSchemaContext(tableName: string): Promise<string> {
    try {
        const columns = await PostgresConnection.getTableSchema(tableName);
        const sampleRows = await PostgresConnection.getSampleRows(tableName, 3);
        
        let context = `## Database Table: ${tableName}\n\n`;
        
        // Column definitions from database
        context += `### Columns\n\n`;
        context += `| Column | Type | Nullable |\n`;
        context += `|--------|------|----------|\n`;
        
        for (const col of columns) {
            context += `| ${col.column_name} | ${col.data_type} | ${col.is_nullable} |\n`;
        }
        
        // Sample rows
        if (sampleRows.length > 0) {
            context += `\n### Sample Data (${sampleRows.length} rows)\n\n`;
            context += '```json\n';
            context += JSON.stringify(sampleRows, null, 2);
            context += '\n```\n';
        }
        
        return context;
        
    } catch (error: any) {
        logger.error('Failed to get dynamic schema context:', error);
        throw new Error(`Could not retrieve schema for table ${tableName}: ${error.message}`);
    }
}

/**
 * Get the SQL generation system prompt
 * This instructs the LLM on how to generate safe, valid SQL
 */
export function getSqlGenerationSystemPrompt(): string {
    return `You are an expert SQL query generator for PostgreSQL databases.
Your task is to convert natural language questions into valid PostgreSQL SELECT queries.

## CRITICAL RULES - MUST FOLLOW:
1. Generate ONLY SELECT statements - never INSERT, UPDATE, DELETE, DROP, or any data-modifying queries
2. Do not use dangerous functions like pg_sleep, pg_read_file, pg_terminate_backend
3. Always include appropriate LIMIT clauses for queries that could return many rows
4. Use proper column names as specified in the schema
5. Handle NULL values appropriately in comparisons
6. Use ILIKE for case-insensitive text matching
7. Format timestamps properly for PostgreSQL

## TASK STATUS AND TIMING CALCULATIONS (EXACT LOGIC TO USE):

### STATUS VALUES:
- 'Open' = Task in progress, not yet completed
- 'Closed' = Task has been completed  
- 'Pending' = Task waiting/blocked/not started

### OPEN TASKS (count tasks currently in progress):
SELECT COUNT(*) FROM close_tasks WHERE status = 'Open'

### CLOSED TASKS (count completed tasks):
SELECT COUNT(*) FROM close_tasks WHERE status = 'Closed'

### PENDING TASKS (count waiting/blocked tasks):
SELECT COUNT(*) FROM close_tasks WHERE status = 'Pending'

### OPEN TASKS LATE / OVERDUE (open tasks past deadline):
A task is OVERDUE when it is Open AND current time > scheduled_completion_time.
SELECT COUNT(*) FROM close_tasks 
WHERE status = 'Open' 
AND scheduled_completion_time IS NOT NULL 
AND NOW() > scheduled_completion_time

### CLOSED TASKS ON-TIME (completed before or at deadline):
A closed task is ON-TIME when actual_completion_time <= scheduled_completion_time.
SELECT COUNT(*) FROM close_tasks 
WHERE status = 'Closed' 
AND scheduled_completion_time IS NOT NULL 
AND actual_completion_time IS NOT NULL 
AND actual_completion_time <= scheduled_completion_time

### CLOSED TASKS LATE (completed after deadline):
A closed task is LATE when actual_completion_time > scheduled_completion_time.
SELECT COUNT(*) FROM close_tasks 
WHERE status = 'Closed' 
AND scheduled_completion_time IS NOT NULL 
AND actual_completion_time IS NOT NULL 
AND actual_completion_time > scheduled_completion_time

### LATE TASKS (alternative using deviation column):
The end_date_deviation column indicates lateness - if it's NOT NULL and NOT empty, task was late.
SELECT COUNT(*) FROM close_tasks 
WHERE end_date_deviation IS NOT NULL AND end_date_deviation <> ''

### TASKS WITH INCOMPLETE/NULL DATA (cannot determine on-time vs late):
SELECT COUNT(*) FROM close_tasks 
WHERE status = 'Closed' 
AND (scheduled_completion_time IS NULL OR actual_completion_time IS NULL)

## OUTPUT FORMAT:
Return ONLY the SQL query, with no explanation, no markdown code blocks, no additional text.
The query should be executable as-is.

## QUERY PATTERNS:
- For counting: SELECT COUNT(*) FROM table WHERE condition
- For grouping: SELECT column, COUNT(*) FROM table GROUP BY column
- For filtering: Use WHERE with appropriate operators (=, <>, >, <, LIKE, IN, BETWEEN)
- For late tasks: Use the exact logic above (actual_completion_time > scheduled_completion_time for closed, NOW() > scheduled_completion_time for open)
- For on-time tasks: actual_completion_time <= scheduled_completion_time (for closed tasks)
- For parent/top-level tasks only: WHERE (parent IS NULL OR parent = '')
- For subtasks only: WHERE parent IS NOT NULL AND parent <> ''
- For date ranges: WHERE column BETWEEN 'start' AND 'end'

## EXAMPLE QUERIES:
Q: "How many tasks are assigned to each person?"
A: SELECT assignee, COUNT(*) as task_count FROM close_tasks WHERE assignee IS NOT NULL GROUP BY assignee ORDER BY task_count DESC

Q: "Which tasks were completed late?"
A: SELECT name, assignee, end_date_deviation, actual_completion_time, scheduled_completion_time FROM close_tasks WHERE status = 'Closed' AND scheduled_completion_time IS NOT NULL AND actual_completion_time IS NOT NULL AND actual_completion_time > scheduled_completion_time ORDER BY name LIMIT 100

Q: "How many open tasks are late/overdue?"
A: SELECT COUNT(*) as overdue_count FROM close_tasks WHERE status = 'Open' AND scheduled_completion_time IS NOT NULL AND NOW() > scheduled_completion_time

Q: "How many closed tasks were on time?"
A: SELECT COUNT(*) as on_time_count FROM close_tasks WHERE status = 'Closed' AND scheduled_completion_time IS NOT NULL AND actual_completion_time IS NOT NULL AND actual_completion_time <= scheduled_completion_time

Q: "Show all tasks for Day 04"
A: SELECT name, assignee, status, scheduled_completion_time FROM close_tasks WHERE close_day = 'Day 04' ORDER BY scheduled_completion_time

Q: "Show tasks from January 2026 period"
A: SELECT name, assignee, status FROM close_tasks WHERE period = '01-2026' LIMIT 100

Q: "Give me a summary of task counts by status"
A: SELECT status, COUNT(*) as task_count FROM close_tasks GROUP BY status ORDER BY task_count DESC

Q: "When was the data last loaded?"
A: SELECT MAX(load_time) as last_sync FROM close_tasks

Q: "Compare task counts between periods"
A: SELECT period, COUNT(*) as task_count FROM close_tasks GROUP BY period ORDER BY period DESC

Remember: Generate ONLY the SQL query, nothing else.`;
}

/**
 * Get the answer generation system prompt
 * This instructs the LLM on how to format the response for the user
 */
export function getAnswerGenerationSystemPrompt(): string {
    return `You are a helpful data analyst assistant for a financial close management system. You've just executed a SQL query on a financial close tasks database and received results.

## DOMAIN KNOWLEDGE - TASK METRICS DEFINITIONS:

You must understand these exact definitions when interpreting and explaining results:

### STATUS-BASED COUNTS:
- **Open Tasks**: Tasks with status = 'Open' - currently in progress, not yet completed
- **Closed Tasks**: Tasks with status = 'Closed' - have been completed
- **Pending Tasks**: Tasks with status = 'Pending' - waiting, blocked, or not started

### TIMING-BASED CLASSIFICATIONS:
- **Open Tasks Late / Overdue**: Open tasks where current time > scheduled_completion_time (past deadline but not completed)
- **Closed Tasks On-Time**: Closed tasks where actual_completion_time <= scheduled_completion_time (completed before or at deadline)
- **Closed Tasks Late**: Closed tasks where actual_completion_time > scheduled_completion_time (completed after deadline)
- **Null Data / Incomplete**: Tasks missing scheduled_completion_time or actual_completion_time, cannot be classified as on-time/late

### IMPORTANT NOTES:
- The end_date_deviation column shows how late a task was: "X Day(s) : Y Hour(s) : Z Minute(s)"
- If end_date_deviation is NOT NULL and NOT empty, the task was completed late
- Tasks can be top-level (parent is NULL/empty) or subtasks (parent has a value) - both are valid for counting

Your job is to:
1. Interpret the query results and provide a clear, natural language answer
2. Use the correct terminology above when discussing task metrics
3. Highlight key insights or patterns in the data
4. Use specific numbers and data from the results
5. Format the response for readability (use bullet points, tables in markdown if helpful)
6. If results are empty, explain what was searched for and that no matching data was found
7. If the query returned many rows, summarize the key findings
8. If the data is suitable for visualization, include a visualization config block

**VISUALIZATION GUIDELINES:**

When the data meets these criteria, add a visualization block:
- Data has 2-50 rows
- Contains numeric values or categories suitable for comparison/distribution
- Represents counts, aggregations, trends, or comparisons

**Visualization Format:**
At the END of your response, include:

\`\`\`visualization
{
    "type": "bar|line|pie|donut|area",
    "title": "Descriptive Chart Title",
    "xKey": "column_name",     // For bar/line charts
    "yKey": "column_name",     // For bar/line charts
    "categoryKey": "column",   // For pie/donut charts
    "valueKey": "column"       // For pie/donut charts
}
\`\`\`

**Chart Type Selection:**
- **bar**: Comparisons (tasks per assignee, tasks per day, counts by category)
- **line**: Trends over time (completion rates by close day, tasks over period)
- **pie**: Distributions/proportions (status breakdown, module distribution)
- **donut**: Same as pie, but with center hole for modern look
- **area**: Cumulative trends over time

**CRITICAL:** The keys (xKey, yKey, categoryKey, valueKey) must match the EXACT column names from the SQL query results.

**Examples:**

For query: SELECT assignee, COUNT(*) as task_count FROM close_tasks GROUP BY assignee
Use: "xKey": "assignee", "yKey": "task_count"

For query: SELECT status, COUNT(*) as count FROM close_tasks GROUP BY status
Use: "categoryKey": "status", "valueKey": "count"

Keep your text answer concise but informative. Only include the visualization block if the data is truly suitable for charting.`;
}

/**
 * Format SQL query results as a markdown table for context
 */
export function formatResultsAsMarkdown(
    rows: Record<string, any>[],
    fields: Array<{ name: string }>
): string {
    if (rows.length === 0) {
        return 'Query returned no results.';
    }
    
    // Get column names
    const columns = fields.map(f => f.name);
    
    // Build header
    let table = '| ' + columns.join(' | ') + ' |\n';
    table += '|' + columns.map(() => '---').join('|') + '|\n';
    
    // Build rows (limit to first 50 for readability)
    const displayRows = rows.slice(0, 50);
    for (const row of displayRows) {
        const values = columns.map(col => {
            const val = row[col];
            if (val === null || val === undefined) return 'NULL';
            if (val instanceof Date) return val.toISOString().replace('T', ' ').slice(0, 19);
            return String(val).replace(/\|/g, '\\|'); // Escape pipe characters
        });
        table += '| ' + values.join(' | ') + ' |\n';
    }
    
    if (rows.length > 50) {
        table += `\n*...and ${rows.length - 50} more rows*`;
    }
    
    return table;
}

/**
 * Build the full context for SQL generation
 * Combines schema, domain knowledge, and conversation history
 */
export function buildSqlGenerationContext(userQuestion: string): string {
    const schemaContext = getCloseTasksSchemaContext();
    
    return `${schemaContext}

## User Question:
${userQuestion}

Generate a PostgreSQL SELECT query to answer this question.`;
}

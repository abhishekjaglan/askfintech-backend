import pg from 'pg';
import { config } from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
config({ path: path.resolve(__dirname, '../.env.test'), override: true });

export async function seedPostgres(): Promise<void> {
  const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT || '5433'),
    user: process.env.POSTGRES_USER || 'rag_user',
    password: process.env.POSTGRES_PASSWORD || 'rag_test_password',
    database: process.env.POSTGRES_DB || 'rag_analytics_test',
  });

  try {
    // =========================================================================
    // Step 1: Create schemas (only the tables needed for E2E tests)
    // We create schemas inline instead of mounting init scripts because:
    // - Init scripts reference hardcoded DB names (rag_analytics vs rag_analytics_test)
    // - Init scripts try to create roles (rag_readonly) which may fail
    // - This approach is self-contained and predictable
    // =========================================================================

    // RBAC: permissions catalog
    await pool.query(`
      CREATE TABLE IF NOT EXISTS permissions (
        id SERIAL PRIMARY KEY,
        permission_string TEXT GENERATED ALWAYS AS (module || ':' || feature) STORED,
        module TEXT NOT NULL,
        feature TEXT NOT NULL,
        description TEXT,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(module, feature)
      )
    `);
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_permissions_string ON permissions(permission_string)
    `);

    // RBAC: audit trail
    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_permissions_audit (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        permission_string TEXT NOT NULL,
        action TEXT NOT NULL CHECK (action IN ('granted', 'revoked')),
        performed_by TEXT NOT NULL,
        performed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_audit_user_id ON user_permissions_audit(user_id)
    `);

    // RBAC: access requests
    await pool.query(`
      CREATE TABLE IF NOT EXISTS access_requests (
        id SERIAL PRIMARY KEY,
        requester_id TEXT NOT NULL,
        requester_email TEXT NOT NULL,
        requester_name TEXT,
        permission_string TEXT NOT NULL,
        reason TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        reviewed_by TEXT,
        review_note TEXT,
        reviewed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Data load status
    await pool.query(`
      CREATE TABLE IF NOT EXISTS data_load_status (
        id SERIAL PRIMARY KEY,
        job_name VARCHAR(100) NOT NULL,
        status VARCHAR(20) NOT NULL CHECK (status IN ('running', 'success', 'failed')),
        started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        completed_at TIMESTAMP WITH TIME ZONE,
        error_message TEXT,
        rows_affected INTEGER,
        records_loaded INTEGER,
        details JSONB DEFAULT '{}',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_dls_job_name ON data_load_status(job_name)
    `);

    // Cron schedules
    await pool.query(`
      CREATE TABLE IF NOT EXISTS cron_schedules (
        job_name TEXT PRIMARY KEY,
        cron_expression TEXT,
        timezone TEXT NOT NULL DEFAULT 'America/New_York',
        is_enabled BOOLEAN NOT NULL DEFAULT true,
        description TEXT,
        job_type TEXT NOT NULL DEFAULT 'recurring',
        next_run_at TIMESTAMP WITH TIME ZONE,
        metadata JSONB,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
      )
    `);

    // MJE table (simplified for test data)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS manual_journal_entries (
        id SERIAL PRIMARY KEY,
        period VARCHAR(10),
        company_code VARCHAR(20),
        account VARCHAR(50),
        description TEXT,
        amount_usd NUMERIC(15,2),
        poster_id VARCHAR(50),
        poster_name VARCHAR(100),
        entry_date VARCHAR(20),
        entry_type VARCHAR(50),
        region VARCHAR(50),
        department VARCHAR(100),
        load_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Jira intake submissions (matches app's jiraIntakeRepository)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS jira_intake_submissions (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        user_email TEXT NOT NULL,
        user_name TEXT,
        jira_issue_id TEXT,
        jira_issue_key TEXT,
        summary TEXT NOT NULL,
        improvement_type TEXT,
        component_id TEXT,
        component_name TEXT,
        priority_id TEXT,
        priority_name TEXT,
        tshirt_size TEXT,
        need_by_date DATE,
        risk_dependency TEXT,
        has_attachment BOOLEAN DEFAULT false,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    console.log('  ✅ PostgreSQL schemas created');

    // =========================================================================
    // Step 2: Seed test data
    // =========================================================================

    // Seed permission catalog
    await pool.query(`
      INSERT INTO permissions (module, feature, description)
      VALUES
        ('rag', 'confluence', 'RAG Confluence document search'),
        ('text_to_sql', 'close_tasks', 'Month-End Close task queries'),
        ('text_to_sql', 'manual_journal_entries', 'MJE SQL queries'),
        ('text_to_sql', 'catm_manual_journal_entries', 'CATM MJE SQL queries'),
        ('dashboard', 'mje', 'MJE Analytics Dashboard'),
        ('dashboard', 'atr', 'ATR Analytics Dashboard'),
        ('mcp', 'tools', 'MCP tool execution'),
        ('admin', 'assign_roles', 'Assign/revoke user permissions'),
        ('admin', 'approve_requests', 'Approve/reject access requests'),
        ('jira_intake', 'submit', 'Submit Jira intake requests')
      ON CONFLICT (module, feature) DO NOTHING
    `);
    console.log('  ✅ Permission catalog seeded');

    // Seed sample MJE data
    await pool.query(`
      INSERT INTO manual_journal_entries (
        period, company_code, account, description, amount_usd,
        poster_id, poster_name, entry_date, entry_type, region, department
      )
      SELECT
        '2026-04',
        'NCR' || (i % 5 + 1)::text,
        (10000 + i * 100)::text,
        'E2E Test Entry ' || i,
        (random() * 100000)::numeric(15,2),
        'E2E_USER_' || (i % 3 + 1),
        'Test User ' || (i % 3 + 1),
        '2026-04-' || LPAD((i % 28 + 1)::text, 2, '0'),
        CASE WHEN i % 3 = 0 THEN 'Standard' WHEN i % 3 = 1 THEN 'Recurring' ELSE 'Topside' END,
        CASE WHEN i % 4 = 0 THEN 'Americas' WHEN i % 4 = 1 THEN 'EMEA' WHEN i % 4 = 2 THEN 'APJ' ELSE 'Global' END,
        CASE WHEN i % 3 = 0 THEN 'Finance' WHEN i % 3 = 1 THEN 'Accounting' ELSE 'Treasury' END
      FROM generate_series(1, 50) AS i
    `);
    console.log('  ✅ Sample MJE data seeded (50 rows)');

    // Seed sample data_load_status
    await pool.query(`
      INSERT INTO data_load_status (job_name, status, records_loaded, started_at, completed_at, error_message)
      VALUES
        ('MJE_INCREMENTAL', 'success', 1500, NOW() - interval '2 hours', NOW() - interval '1 hour 55 minutes', NULL),
        ('MJE_INCREMENTAL', 'failed', 0, NOW() - interval '1 day', NOW() - interval '23 hours 55 minutes', 'Connection timeout to Azure Blob'),
        ('ATR_DATA_LOAD', 'success', 3200, NOW() - interval '12 hours', NOW() - interval '11 hours 50 minutes', NULL),
        ('CLOSE_TASK_SYNC', 'success', 45, NOW() - interval '30 minutes', NOW() - interval '29 minutes', NULL)
    `);
    console.log('  ✅ Sample data_load_status seeded');

    // Seed sample cron_schedules
    await pool.query(`
      INSERT INTO cron_schedules (job_name, cron_expression, is_enabled, description)
      VALUES
        ('CLOSE_TASK_SYNC', '*/10 * * * *', true, 'Sync close task data every 10 minutes'),
        ('MJE_INCREMENTAL', '0 */3 * * *', true, 'MJE incremental load every 3 hours ET'),
        ('ATR_DATA_LOAD', '0 */3 * * *', true, 'ATR data load every 3 hours ET')
      ON CONFLICT (job_name) DO NOTHING
    `);
    console.log('  ✅ Sample cron_schedules seeded');

  } finally {
    await pool.end();
  }
}

if (process.argv[1] && process.argv[1].includes('seed-postgres')) {
  seedPostgres()
    .then(() => process.exit(0))
    .catch((err) => { console.error(err); process.exit(1); });
}

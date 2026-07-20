-- PostgreSQL initialization script for Text-to-SQL
-- Creates the close_tasks table for month-end close task data

-- Create the close_tasks table
CREATE TABLE IF NOT EXISTS close_tasks (
    id SERIAL PRIMARY KEY,
    close_day VARCHAR(10),
    name VARCHAR(255) NOT NULL,
    parent VARCHAR(255),
    scheduled_completion_time TIMESTAMP,
    end_date_deviation VARCHAR(100),
    actual_completion_time TIMESTAMP,
    assignee VARCHAR(100),
    module VARCHAR(50),
    status VARCHAR(20) NOT NULL DEFAULT 'Open',
    period VARCHAR(10),
    load_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Create indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_close_tasks_close_day ON close_tasks(close_day);
CREATE INDEX IF NOT EXISTS idx_close_tasks_assignee ON close_tasks(assignee);
CREATE INDEX IF NOT EXISTS idx_close_tasks_module ON close_tasks(module);
CREATE INDEX IF NOT EXISTS idx_close_tasks_status ON close_tasks(status);
CREATE INDEX IF NOT EXISTS idx_close_tasks_parent ON close_tasks(parent);

-- Create a read-only user for the application (security best practice)
-- Note: In production, use a more secure password from environment variables
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'rag_readonly') THEN
        CREATE ROLE rag_readonly WITH LOGIN PASSWORD 'rag_readonly_pass';
    END IF;
END
$$;

-- Grant read-only permissions
GRANT CONNECT ON DATABASE rag_analytics TO rag_readonly;
GRANT USAGE ON SCHEMA public TO rag_readonly;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO rag_readonly;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO rag_readonly;

-- Set statement timeout for the read-only user (prevent long-running queries)
ALTER ROLE rag_readonly SET statement_timeout = '30s';

-- Add comments for documentation
COMMENT ON TABLE close_tasks IS 'Month-end financial close tasks with scheduling and completion tracking';
COMMENT ON COLUMN close_tasks.close_day IS 'Day of month-end close cycle (Day 01 through Day 18+)(Day 01 starts from second last day of prior month and then so on)';
COMMENT ON COLUMN close_tasks.name IS 'Task name/title describing the activity';
COMMENT ON COLUMN close_tasks.parent IS 'Parent task name for hierarchical grouping (NULL for top-level tasks)';
COMMENT ON COLUMN close_tasks.scheduled_completion_time IS 'Planned completion timestamp';
COMMENT ON COLUMN close_tasks.end_date_deviation IS 'Delay duration in format "X Day(s) : Y Hour(s) : Z Minute(s)" (NULL if on-time)';
COMMENT ON COLUMN close_tasks.actual_completion_time IS 'Actual completion timestamp (NULL if not completed)';
COMMENT ON COLUMN close_tasks.assignee IS 'Person responsible for completing the task';
COMMENT ON COLUMN close_tasks.module IS 'Geographic region/business module (GLOBAL, NAMER, EMEA, APAC, CLA, EUROPE)';
COMMENT ON COLUMN close_tasks.status IS 'Task status (Closed, Open, Pending)';
COMMENT ON COLUMN close_tasks.period IS 'Month-End close period in MM-YYYY format';
COMMENT ON COLUMN close_tasks.load_time IS 'Timestamp when the data was loaded into PostgreSQL';

-- Log successful initialization
DO $$
BEGIN
    RAISE NOTICE 'close_tasks table initialized successfully';
END
$$;

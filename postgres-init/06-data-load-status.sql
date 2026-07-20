-- Data Load Status Schema
-- Tracks the status of automated data load jobs for monitoring and dashboard display

-- Drop table if exists (for clean recreation during development)
DROP TABLE IF EXISTS data_load_status CASCADE;

-- Create data load status table
CREATE TABLE data_load_status (
    id SERIAL PRIMARY KEY,
    job_name VARCHAR(100) NOT NULL,
    status VARCHAR(20) NOT NULL CHECK (status IN ('running', 'success', 'failed')),
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP WITH TIME ZONE,
    error_message TEXT,
    rows_affected INTEGER,
    details JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Index for fast lookups by job name and status
CREATE INDEX idx_dls_job_name ON data_load_status(job_name);
CREATE INDEX idx_dls_job_status ON data_load_status(job_name, status);
CREATE INDEX idx_dls_started_at ON data_load_status(started_at DESC);

-- Index for getting the latest status per job
CREATE INDEX idx_dls_latest_per_job ON data_load_status(job_name, id DESC);

-- Comments
COMMENT ON TABLE data_load_status IS 'Tracks status of automated data load jobs (MJE, Close Tasks, etc.)';
COMMENT ON COLUMN data_load_status.job_name IS 'Name of the data load job (e.g., MJE_INCREMENTAL, CLOSE_TASK_SYNC)';
COMMENT ON COLUMN data_load_status.status IS 'Current status: running, success, or failed';
COMMENT ON COLUMN data_load_status.started_at IS 'When the job started';
COMMENT ON COLUMN data_load_status.completed_at IS 'When the job completed (success or failure)';
COMMENT ON COLUMN data_load_status.error_message IS 'Error message if status is failed';
COMMENT ON COLUMN data_load_status.rows_affected IS 'Number of rows processed/inserted/updated';
COMMENT ON COLUMN data_load_status.details IS 'Additional JSON details (source file, period, etc.)';

-- Grant permissions
GRANT ALL PRIVILEGES ON data_load_status TO rag_user;
GRANT SELECT ON data_load_status TO rag_readonly;
GRANT USAGE, SELECT ON SEQUENCE data_load_status_id_seq TO rag_user;

-- Confirmation
SELECT 'data_load_status table created successfully' AS status;

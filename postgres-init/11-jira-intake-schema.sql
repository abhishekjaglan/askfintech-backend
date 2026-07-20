-- PostgreSQL schema for Jira Intake activity tracking
-- Tracks every Story submitted via the Jira Intake Form
-- Run as: psql -h 127.0.0.1 -U rag_user -d rag_analytics -f 11-jira-intake-schema.sql

CREATE TABLE IF NOT EXISTS jira_intake_submissions (
    id SERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_email TEXT NOT NULL,
    user_name TEXT NOT NULL,
    jira_issue_id TEXT NOT NULL,
    jira_issue_key TEXT NOT NULL,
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
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_jira_intake_user_id ON jira_intake_submissions(user_id);
CREATE INDEX IF NOT EXISTS idx_jira_intake_user_email ON jira_intake_submissions(user_email);
CREATE INDEX IF NOT EXISTS idx_jira_intake_issue_key ON jira_intake_submissions(jira_issue_key);
CREATE INDEX IF NOT EXISTS idx_jira_intake_created_at ON jira_intake_submissions(created_at DESC);

-- Grants
GRANT SELECT, INSERT ON jira_intake_submissions TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE jira_intake_submissions_id_seq TO rag_user;
GRANT SELECT ON jira_intake_submissions TO rag_readonly;

COMMENT ON TABLE jira_intake_submissions IS 'Audit trail for Jira intake form submissions — tracks who requested what and which Story was created';

\echo 'Jira intake schema created successfully'

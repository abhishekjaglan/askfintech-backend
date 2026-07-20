-- Migration: Add access_requests table and admin:approve_requests permission
-- Run as: psql -h 127.0.0.1 -U rag_user -d rag_analytics -f migrate-access-requests.sql

-- Seed the new permission
INSERT INTO permissions (module, feature, description) VALUES
    ('admin', 'approve_requests', 'Approve/reject access requests')
ON CONFLICT (module, feature) DO NOTHING;

-- Create access_requests table
CREATE TABLE IF NOT EXISTS access_requests (
    id SERIAL PRIMARY KEY,
    requester_id TEXT NOT NULL,
    requester_email TEXT NOT NULL,
    requester_name TEXT NOT NULL,
    permission_string TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    reason TEXT,
    reviewed_by TEXT,
    review_note TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_access_requests_pending_unique
    ON access_requests (requester_id, permission_string) WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_access_requests_status ON access_requests(status);
CREATE INDEX IF NOT EXISTS idx_access_requests_requester ON access_requests(requester_id);
CREATE INDEX IF NOT EXISTS idx_access_requests_created ON access_requests(created_at DESC);

GRANT SELECT, INSERT, UPDATE ON access_requests TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE access_requests_id_seq TO rag_user;
GRANT SELECT ON access_requests TO rag_readonly;

COMMENT ON TABLE access_requests IS 'Self-service access requests — users request permissions, admins approve/reject';

\echo 'Access requests migration completed successfully'

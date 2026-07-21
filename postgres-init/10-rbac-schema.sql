-- PostgreSQL schema for RBAC (Role-Based Access Control)
-- Creates the permissions catalog and audit trail tables
-- Run as: psql -h 127.0.0.1 -U rag_user -d rag_analytics -f 10-rbac-schema.sql

-- =============================================================================
-- Table 1: permissions — Feature catalog (reference table)
-- =============================================================================
CREATE TABLE IF NOT EXISTS permissions (
    id SERIAL PRIMARY KEY,
    module TEXT NOT NULL,
    feature TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(module, feature)
);

-- Seed all known permissions
INSERT INTO permissions (module, feature, description) VALUES
    ('rag',        'confluence',                  'RAG Confluence document search'),
    ('text_to_sql','close_tasks',                 'Month-End Close task queries'),
    ('text_to_sql','manual_journal_entries',       'MJE SQL queries'),
    ('text_to_sql','catm_manual_journal_entries',  'CATM MJE SQL queries'),
    ('dashboard',  'mje',                         'MJE & CATM Analytics Dashboard'),
    ('dashboard',  'atr',                         'ATR/ARCS Analytics Dashboard'),
    ('mcp',        'tools',                       'MCP tool execution'),
    ('admin',      'assign_roles',                'Assign/revoke user permissions'),
    ('admin',      'approve_requests',            'Approve/reject access requests'),
    ('jira_intake','submit',                      'Submit Jira intake requests')
ON CONFLICT (module, feature) DO NOTHING;

-- Index for quick lookups
CREATE INDEX IF NOT EXISTS idx_permissions_module ON permissions(module);
CREATE INDEX IF NOT EXISTS idx_permissions_active ON permissions(is_active);

-- =============================================================================
-- Table 2: user_permissions_audit — Audit trail (not source of truth)
-- Source of truth for live permissions is MongoDB User.permissions[]
-- =============================================================================
CREATE TABLE IF NOT EXISTS user_permissions_audit (
    id SERIAL PRIMARY KEY,
    user_id TEXT NOT NULL,
    permission_string TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('granted', 'revoked')),
    performed_by TEXT NOT NULL,
    performed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for audit queries
CREATE INDEX IF NOT EXISTS idx_audit_user_id ON user_permissions_audit(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_performed_by ON user_permissions_audit(performed_by);
CREATE INDEX IF NOT EXISTS idx_audit_performed_at ON user_permissions_audit(performed_at DESC);

-- Grant permissions to rag_user (read + write)
GRANT SELECT, INSERT, UPDATE, DELETE ON permissions TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE permissions_id_seq TO rag_user;
GRANT SELECT, INSERT ON user_permissions_audit TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE user_permissions_audit_id_seq TO rag_user;

-- Grant read-only access to rag_readonly
GRANT SELECT ON permissions TO rag_readonly;
GRANT SELECT ON user_permissions_audit TO rag_readonly;

-- Comments
COMMENT ON TABLE permissions IS 'Feature permission catalog — defines all available module:feature permission strings';
COMMENT ON TABLE user_permissions_audit IS 'Audit trail for permission grants/revokes — source of truth is MongoDB User.permissions[]';

-- =============================================================================
-- Table 3: access_requests — User self-service permission requests
-- =============================================================================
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


\echo 'RBAC schema created successfully'

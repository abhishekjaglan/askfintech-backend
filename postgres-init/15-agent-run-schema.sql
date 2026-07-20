-- Agent Run Schema — durable tracking for the DAG-based text-to-SQL planner/executor
-- One agent_runs row per user question that engages the DAG engine; one
-- agent_run_nodes row per planned DAG node (schema fetch, SQL query, synthesis).
-- agent_run_cache lets the executor skip re-fetching schema/domain-knowledge
-- already resolved earlier in the same conversation.
-- Run as: psql -h pgfs-fai-eus-dev.postgres.database.azure.com -U aft_user -d aft_db -f 15-agent-run-schema.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =============================================================================
-- Table 1: agent_runs
-- =============================================================================
CREATE TABLE IF NOT EXISTS agent_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- conversation_id / user_id are real UUID FKs into the Postgres-backed
    -- conversations/users tables (14-user-chat-schema.sql) — conversation and
    -- user persistence fully migrated off MongoDB, matching the messages table's
    -- own conversation_id/user_id FK pattern.
    conversation_id UUID NOT NULL,
    user_id UUID NOT NULL,
    user_query TEXT NOT NULL,
    selected_datasets TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    status TEXT NOT NULL DEFAULT 'planning',
    reasoning TEXT,
    total_nodes INTEGER NOT NULL DEFAULT 0,
    completed_nodes INTEGER NOT NULL DEFAULT 0,
    failed_nodes INTEGER NOT NULL DEFAULT 0,
    processing_time_ms INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    CONSTRAINT agent_runs_status_chk CHECK (status IN ('planning', 'running', 'completed', 'failed')),
    CONSTRAINT agent_runs_processing_time_chk CHECK (processing_time_ms IS NULL OR processing_time_ms >= 0),
    CONSTRAINT agent_runs_conversation_fk
        FOREIGN KEY (conversation_id)
        REFERENCES conversations(id)
        ON DELETE CASCADE,
    CONSTRAINT agent_runs_user_fk
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_conversation ON agent_runs (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_agent_runs_status ON agent_runs (status);

-- =============================================================================
-- Table 2: agent_run_nodes — one row per DAG node within a run
-- =============================================================================
CREATE TABLE IF NOT EXISTS agent_run_nodes (
    run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    node_type TEXT NOT NULL,
    description TEXT,
    depends_on TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    status TEXT NOT NULL DEFAULT 'pending',
    attempt INTEGER NOT NULL DEFAULT 0,
    input JSONB,
    output JSONB,
    error TEXT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    PRIMARY KEY (run_id, node_id),
    CONSTRAINT agent_run_nodes_status_chk CHECK (status IN ('pending', 'ready', 'running', 'completed', 'failed', 'skipped')),
    CONSTRAINT agent_run_nodes_attempt_chk CHECK (attempt >= 0)
);

CREATE INDEX IF NOT EXISTS idx_agent_run_nodes_run ON agent_run_nodes (run_id);
CREATE INDEX IF NOT EXISTS idx_agent_run_nodes_status ON agent_run_nodes (run_id, status);

-- =============================================================================
-- Table 3: agent_run_cache — conversation-scoped reuse cache
-- =============================================================================
CREATE TABLE IF NOT EXISTS agent_run_cache (
    conversation_id UUID NOT NULL,
    cache_key TEXT NOT NULL,
    cache_value JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    PRIMARY KEY (conversation_id, cache_key),
    CONSTRAINT agent_run_cache_conversation_fk
        FOREIGN KEY (conversation_id)
        REFERENCES conversations(id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_agent_run_cache_expires ON agent_run_cache (expires_at);

-- Comments
COMMENT ON TABLE agent_runs IS 'One row per user question processed by the DAG-based text-to-SQL planner/executor';
COMMENT ON TABLE agent_run_nodes IS 'One row per planned DAG node (schema fetch, SQL query, synthesis, etc.) within a run';
COMMENT ON TABLE agent_run_cache IS 'Conversation-scoped cache of resolved schema/domain-knowledge, avoids re-fetching within the same conversation';
COMMENT ON COLUMN agent_runs.selected_datasets IS 'Dataset manifest keys selected by the user in the frontend picker, e.g. {mje_ncr,arcs}';
COMMENT ON COLUMN agent_run_nodes.depends_on IS 'Node IDs (within the same run) that must complete before this node becomes ready';
COMMENT ON COLUMN agent_run_cache.cache_key IS 'e.g. schema:manual_journal_entries or domain_knowledge:manual_journal_entries';

-- Grant permissions
GRANT ALL PRIVILEGES ON agent_runs TO aft_user;
GRANT SELECT ON agent_runs TO aft_readonly;
GRANT ALL PRIVILEGES ON agent_run_nodes TO aft_user;
GRANT SELECT ON agent_run_nodes TO aft_readonly;
GRANT ALL PRIVILEGES ON agent_run_cache TO aft_user;
GRANT SELECT ON agent_run_cache TO aft_readonly;

-- Confirmation
SELECT 'agent_runs / agent_run_nodes / agent_run_cache tables created successfully' AS status;

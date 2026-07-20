-- PostgreSQL schema for migrating MongoDB-backed user/chat data to Postgres
-- Creates users, conversations, and messages tables
-- Run as: psql -h <host> -U rag_user -d rag_analytics -f 14-user-chat-schema.sql

-- Ensure UUID generation is available
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Generic updated_at trigger helper
CREATE OR REPLACE FUNCTION set_updated_at_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =============================================================================
-- Table 1: users
-- =============================================================================
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    old_mongo_id TEXT UNIQUE,
    username TEXT NOT NULL,
    email TEXT NOT NULL,
    password TEXT NOT NULL,
    first_name TEXT,
    last_name TEXT,
    avatar TEXT,
    -- Deprecated in favor of permissions[], kept for backward compatibility with
    -- existing JWT payload / auth service logic migrated from MongoDB.
    role TEXT NOT NULL DEFAULT 'user',
    permissions TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_login TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT users_username_len_chk CHECK (char_length(username) BETWEEN 3 AND 20),
    CONSTRAINT users_email_like_chk CHECK (position('@' IN email) > 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower_unique
    ON users (LOWER(username));

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower_unique
    ON users (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_users_active
    ON users (is_active);

CREATE INDEX IF NOT EXISTS idx_users_last_login
    ON users (last_login DESC);

CREATE INDEX IF NOT EXISTS idx_users_permissions_gin
    ON users USING GIN (permissions);

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at_timestamp();

-- =============================================================================
-- Table 2: conversations
-- =============================================================================
CREATE TABLE IF NOT EXISTS conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    old_mongo_id TEXT UNIQUE,
    user_id UUID NOT NULL,
    title TEXT NOT NULL DEFAULT 'New Chat',
    is_active BOOLEAN NOT NULL DEFAULT true,
    message_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT conversations_message_count_chk CHECK (message_count >= 0),
    CONSTRAINT conversations_user_fk
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
    ON conversations (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_user_active_updated
    ON conversations (user_id, is_active, updated_at DESC);

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON conversations;
CREATE TRIGGER trg_conversations_updated_at
    BEFORE UPDATE ON conversations
    FOR EACH ROW
    EXECUTE FUNCTION set_updated_at_timestamp();

-- =============================================================================
-- Table 3: messages
-- =============================================================================
CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    old_mongo_id TEXT UNIQUE,
    conversation_id UUID NOT NULL,
    user_id UUID NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    sources JSONB NOT NULL DEFAULT '[]'::JSONB,
    "timestamp" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processing_time_ms INTEGER,
    tokens INTEGER,
    temperature NUMERIC(5,4),
    max_tokens INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT messages_role_chk CHECK (role IN ('user', 'assistant', 'system')),
    CONSTRAINT messages_processing_time_chk CHECK (processing_time_ms IS NULL OR processing_time_ms >= 0),
    CONSTRAINT messages_tokens_chk CHECK (tokens IS NULL OR tokens >= 0),
    CONSTRAINT messages_max_tokens_chk CHECK (max_tokens IS NULL OR max_tokens >= 0),
    CONSTRAINT messages_temperature_chk CHECK (temperature IS NULL OR (temperature >= 0 AND temperature <= 2)),
    CONSTRAINT messages_conversation_fk
        FOREIGN KEY (conversation_id)
        REFERENCES conversations(id)
        ON DELETE CASCADE,
    CONSTRAINT messages_user_fk
        FOREIGN KEY (user_id)
        REFERENCES users(id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_timestamp
    ON messages (conversation_id, "timestamp" DESC);

CREATE INDEX IF NOT EXISTS idx_messages_user_timestamp
    ON messages (user_id, "timestamp" DESC);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_role
    ON messages (conversation_id, role);

CREATE INDEX IF NOT EXISTS idx_messages_sources_gin
    ON messages USING GIN (sources);

-- =============================================================================
-- Grants
-- =============================================================================
GRANT SELECT, INSERT, UPDATE, DELETE ON users TO rag_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON conversations TO rag_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON messages TO rag_user;

GRANT SELECT ON users TO rag_readonly;
GRANT SELECT ON conversations TO rag_readonly;
GRANT SELECT ON messages TO rag_readonly;

-- Comments
COMMENT ON TABLE users IS 'Migrated from MongoDB Users collection. old_mongo_id retained for migration traceability.';
COMMENT ON TABLE conversations IS 'Migrated from MongoDB Conversation collection. old_mongo_id retained for migration traceability.';
COMMENT ON TABLE messages IS 'Migrated from MongoDB Message collection. old_mongo_id retained for migration traceability.';
COMMENT ON COLUMN messages.sources IS 'Array of source references from RAG pipeline.';
COMMENT ON COLUMN messages."timestamp" IS 'Original message timestamp from conversation flow.';

\echo 'User/chat schema created successfully'

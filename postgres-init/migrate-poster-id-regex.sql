-- ============================================================
-- Migration: Update poster_id regex to support lowercase letters
-- 
-- WHAT THIS DOES:
--   1. Drops the old poster_id generated column (uppercase-only regex)
--   2. Adds new poster_id column with case-insensitive regex [A-Za-z]{2}[0-9]{6}
--   3. Drops and recreates the expression index with updated regex
--   4. Runs ANALYZE to update query planner statistics
--
-- WHY:
--   QuickLook IDs can have lowercase letters (e.g., aj385007), not just
--   uppercase (e.g., AJ385007). The old regex [A-Z]{2}[0-9]{6} missed them.
--
-- HOW TO RUN ON THE VM:
--   docker exec -i rag-postgres psql -U rag_user -d rag_analytics \
--     < ~/fin-rag-be/backend/postgres-init/migrate-poster-id-regex.sql
--
-- Or interactively:
--   docker exec -it rag-postgres psql -U rag_user -d rag_analytics
--   \i /docker-entrypoint-initdb.d/migrate-poster-id-regex.sql
-- ============================================================

BEGIN;

-- Step 1: Drop the old generated column
-- (This also drops any indexes that depend on it)
ALTER TABLE manual_journal_entries DROP COLUMN IF EXISTS poster_id;

-- Step 2: Add the new generated column with case-insensitive regex
ALTER TABLE manual_journal_entries 
ADD COLUMN poster_id TEXT GENERATED ALWAYS AS (
    SUBSTRING(journal_entry_batch_name FROM '([A-Za-z]{2}[0-9]{6})')
) STORED;

-- Step 3: Recreate the index on the poster_id column
DROP INDEX IF EXISTS idx_mje_poster_id;
CREATE INDEX idx_mje_poster_id ON manual_journal_entries(poster_id);

-- Step 4: Drop and recreate the expression index with updated regex
DROP INDEX IF EXISTS idx_mje_batch_user_id;
CREATE INDEX idx_mje_batch_user_id ON manual_journal_entries (
    (SUBSTRING(journal_entry_batch_name FROM '([A-Za-z]{2}[0-9]{6})'))
);

COMMIT;

-- Step 5: Update query planner statistics
ANALYZE manual_journal_entries;

-- Step 6: Verify the change
SELECT 
    'Migration complete' AS status,
    COUNT(*) FILTER (WHERE poster_id IS NOT NULL) AS rows_with_poster_id,
    COUNT(*) FILTER (WHERE poster_id ~ '^[a-z]{2}[0-9]{6}$') AS lowercase_poster_ids,
    COUNT(*) FILTER (WHERE poster_id ~ '^[A-Z]{2}[0-9]{6}$') AS uppercase_poster_ids
FROM manual_journal_entries;

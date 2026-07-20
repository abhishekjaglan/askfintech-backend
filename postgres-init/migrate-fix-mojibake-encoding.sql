-- Migration: Fix mojibake (double-encoded UTF-8) in manual_journal_entries
-- 
-- Root cause: The MJE CSV from Fabric/Azure has UTF-8 bytes that were
-- interpreted as Latin-1 upstream, then re-encoded to UTF-8. Example:
--   Correct:  "számlák"  (UTF-8: c3 a1)
--   Mojibake: "szÃ¡mlÃ¡k" (UTF-8: c3 83 c2 a1 = double-encoded)
--
-- This breaks the JOIN to journal_audit_actions (which has correct UTF-8).
-- Fix: convert_to(text, 'LATIN1') reverses the double-encoding, then
--       convert_from(..., 'UTF8') gives us the correct string.
--
-- Affected columns: journal_entry_batch_name (93 distinct values),
--   journal_entry_header_name (65), journal_entry_line_description (668)
--   Only batch_name is used in JOINs, but we fix all three for consistency.
--
-- Safety: Only updates rows matching the [À-ÿ] pattern (mojibake indicators).
--         The convert_to/convert_from pair is validated to work for all 93 batch names.
--
-- Run: psql -h 127.0.0.1 -U rag_user -d rag_analytics -f migrate-fix-mojibake-encoding.sql

-- Step 1: Fix journal_entry_batch_name (critical: used in JOIN to journal_audit_actions)
UPDATE manual_journal_entries
SET journal_entry_batch_name = convert_from(convert_to(journal_entry_batch_name, 'LATIN1'), 'UTF8')
WHERE journal_entry_batch_name ~ '[À-ÿ]';

-- Step 2: Fix journal_entry_header_name (cosmetic: displayed in UI)
UPDATE manual_journal_entries
SET journal_entry_header_name = convert_from(convert_to(journal_entry_header_name, 'LATIN1'), 'UTF8')
WHERE journal_entry_header_name ~ '[À-ÿ]';

-- Step 3: Fix journal_entry_line_description (cosmetic: displayed in drilldown)
-- Some descriptions may have byte sequences outside Latin-1 range, so we use
-- a safe approach: only update rows where the conversion succeeds.
DO $$
DECLARE
    r RECORD;
    fixed INTEGER := 0;
    failed INTEGER := 0;
BEGIN
    FOR r IN
        SELECT id, journal_entry_line_description
        FROM manual_journal_entries
        WHERE journal_entry_line_description ~ '[À-ÿ]'
    LOOP
        BEGIN
            UPDATE manual_journal_entries
            SET journal_entry_line_description = convert_from(convert_to(r.journal_entry_line_description, 'LATIN1'), 'UTF8')
            WHERE id = r.id;
            fixed := fixed + 1;
        EXCEPTION WHEN OTHERS THEN
            failed := failed + 1;
        END;
    END LOOP;
    RAISE NOTICE 'line_description: % fixed, % failed (unconvertible)', fixed, failed;
END
$$;

-- Verify: check for remaining double-encoded mojibake patterns (Ã followed by specific chars)
DO $$
DECLARE
    remaining INTEGER;
BEGIN
    SELECT COUNT(DISTINCT journal_entry_batch_name)
    INTO remaining
    FROM manual_journal_entries
    WHERE journal_entry_batch_name ~ 'Ã[¡£¢¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿]';
    
    IF remaining = 0 THEN
        RAISE NOTICE 'SUCCESS: All mojibake batch names fixed (0 remaining)';
    ELSE
        RAISE WARNING 'PARTIAL: % mojibake batch names still remaining', remaining;
    END IF;
END
$$;

-- ============================================================
-- PostgreSQL schema for RevPro-GL Reconciliation table
-- Source: NCR_REVPRO_GL_RECON_MAIN_TBL_Export.csv
--         (Zuora RevPro -> Oracle GL reconciliation status export)
--
-- RC_ID is NOT a globally unique identifier in the source export (confirmed
-- directly against the file: e.g. RC_ID 10004 appears 7+ times with different
-- GROUP_ID/PERIOD_NAME/amounts each time). Per product decision, ingestion loads
-- every raw CSV row AS-IS — no grouping/summing/deduplication happens at load
-- time. The primary key is a synthetic `id` (BIGSERIAL), matching every other
-- table in this codebase (mje/catm/atr all use `id SERIAL/BIGSERIAL PRIMARY KEY`),
-- and rc_id is stored as a plain, non-unique, indexed column. Any "grouped by
-- rc_id" view (e.g. deduplicated record counts) is computed at query time in
-- RevProRepository (COUNT(DISTINCT rc_id)) — see the `groupBy` filter.
--
-- Loaded via: npm run revpro:load-local / npm run revpro:load-data
--             (backend/src/scripts/loadRevProData.ts)
-- ============================================================

CREATE TABLE IF NOT EXISTS revpro_gl_reconciliation (
    id                        BIGSERIAL PRIMARY KEY,
    rc_id                     BIGINT,                        -- source system record id — NOT unique, see note above
    group_id                  INTEGER,
    period_name               TEXT,                          -- e.g. '12-25' (MM-YY)

    -- Normalized YYYYMM derived from period_name. Source exports have used TWO
    -- different formats (confirmed against real data): numeric 'MM-YY' (e.g.
    -- '12-25' -> 202512) locally, and 3-letter month abbreviation 'Mon-YY' (e.g.
    -- 'Dec-25' -> 202512) in the file actually loaded in prod. Both are handled
    -- so this doesn't silently generate NULL depending on which export format
    -- shows up. Mirrors the GENERATED ALWAYS AS STORED convention used in
    -- 08-catm-schema.sql.
    period_year_month         INTEGER GENERATED ALWAYS AS (
        CASE
            WHEN period_name ~ '^\d{2}-\d{2}$'
            THEN (2000 + SPLIT_PART(period_name, '-', 2)::int) * 100 + SPLIT_PART(period_name, '-', 1)::int
            WHEN period_name ~ '^[A-Za-z]{3}-\d{2}$'
            THEN (2000 + SPLIT_PART(period_name, '-', 2)::int) * 100 + (
                CASE UPPER(SPLIT_PART(period_name, '-', 1))
                    WHEN 'JAN' THEN 1  WHEN 'FEB' THEN 2  WHEN 'MAR' THEN 3  WHEN 'APR' THEN 4
                    WHEN 'MAY' THEN 5  WHEN 'JUN' THEN 6  WHEN 'JUL' THEN 7  WHEN 'AUG' THEN 8
                    WHEN 'SEP' THEN 9  WHEN 'OCT' THEN 10 WHEN 'NOV' THEN 11 WHEN 'DEC' THEN 12
                END
            )
            ELSE NULL
        END
    ) STORED,

    ledger_id                 BIGINT,
    ledger_name               TEXT,                          -- e.g. 'ATMUS-PL-USD' — joins to ledger_region_map.ledger_code
    company                   TEXT,
    revpro_entered_currency   TEXT,
    revpro_ledger_currency    TEXT,
    revpro_entered_dr         NUMERIC(38,6),
    revpro_entered_cr         NUMERIC(38,6),
    revpro_accounted_dr       NUMERIC(38,6),
    revpro_accounted_cr       NUMERIC(38,6),

    status                    TEXT,                          -- e.g. NOT_IN_GL_AND_GL_INTF, EXISTS_IN_GL (not an enum — new values may appear)
    is_in_gl_interface        BOOLEAN,
    gl_interface_error        TEXT,
    is_in_gl_table            BOOLEAN,
    gl_table_error            TEXT,

    gl_entered_dr             NUMERIC(38,6),
    gl_entered_cr             NUMERIC(38,6),
    gl_accounted_dr           NUMERIC(38,6),
    gl_accounted_cr           NUMERIC(38,6),

    record_creation_date      TIMESTAMP,
    reprocessed_date          TIMESTAMP,
    reprocess_flag            TEXT,
    reprocess_cnt             INTEGER,

    balance_variance          NUMERIC(38,6),
    revpro_gl_bal_matched     BOOLEAN,
    entered_currency          TEXT,
    ledger_currency           TEXT,

    load_time                 TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Ensure rag_user owns table and sequence (matches 08-catm-schema.sql convention —
-- needed when this file is run as the postgres superuser, e.g. `sudo -u postgres psql ...`)
ALTER TABLE revpro_gl_reconciliation OWNER TO rag_user;
ALTER SEQUENCE revpro_gl_reconciliation_id_seq OWNER TO rag_user;

COMMENT ON TABLE revpro_gl_reconciliation IS 'RevPro (Zuora RevPro) to Oracle GL reconciliation status export — one row per raw CSV row, loaded as-is (RC_ID is not unique in the source and duplicates are preserved; use COUNT(DISTINCT rc_id) in analytics queries for a deduplicated view).';
COMMENT ON COLUMN revpro_gl_reconciliation.rc_id IS 'Source system record id — intentionally NOT unique/constrained; the same rc_id can legitimately repeat across rows (e.g. reprocessing cycles). Grouping is applied at query time via the groupBy filter, not at load time.';
COMMENT ON COLUMN revpro_gl_reconciliation.ledger_name IS 'Joins to ledger_region_map.ledger_code to derive region (see 09-ledger-region-map.sql).';
COMMENT ON COLUMN revpro_gl_reconciliation.period_year_month IS 'Normalized YYYYMM derived from period_name (MM-YY), e.g. "12-25" -> 202512.';
COMMENT ON COLUMN revpro_gl_reconciliation.ledger_currency IS 'Local ledger currency for amount columns — join to atr_fx_rates(period_year_month, from_currency) for USD conversion (no pre-converted USD column exists in the source export).';

-- Grant permissions (match pattern in 06-data-load-status.sql)
GRANT ALL PRIVILEGES ON revpro_gl_reconciliation TO rag_user;
GRANT SELECT ON revpro_gl_reconciliation TO rag_readonly;
GRANT USAGE, SELECT ON SEQUENCE revpro_gl_reconciliation_id_seq TO rag_user;

SELECT 'revpro_gl_reconciliation table created successfully' AS status;

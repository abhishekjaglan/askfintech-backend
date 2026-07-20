-- ============================================================
-- MJE Schema Migration — Run once on the VM to apply the full
-- 97-column schema that matches the Fabric GL source table.
--
-- WHAT THIS DOES:
--   1. Drops the existing manual_journal_entries table (+ indexes)
--   2. Recreates it with all 97 columns, correct types, indexes,
--      and permissions
--
-- WHY THIS IS SAFE:
--   The loadMJEData.ts script TRUNCATES and reloads all data from
--   Azure on every run, so there is no data to preserve.
--
-- HOW TO RUN ON THE VM:
--   Option A — via host path (fastest):
--     docker exec -i rag-postgres psql -U rag_user -d rag_analytics \
--       < ~/fin-rag-be/backend/postgres-init/migrate-mje-schema.sql
--
--   Option B — via mounted volume inside container:
--     docker exec rag-postgres psql -U rag_user -d rag_analytics \
--       -f /docker-entrypoint-initdb.d/migrate-mje-schema.sql
--
--   Option C — interactive psql:
--     docker exec -it rag-postgres psql -U rag_user -d rag_analytics
--     \i /docker-entrypoint-initdb.d/migrate-mje-schema.sql
-- ============================================================

-- Step 1: Drop everything cleanly
DROP TABLE IF EXISTS manual_journal_entries CASCADE;

-- Step 2: Recreate with full schema
CREATE TABLE manual_journal_entries (
    id SERIAL PRIMARY KEY,

    -- Period & Posting Dates
    accounting_year INTEGER,
    accounting_period_year_month INTEGER,
    general_ledger_posted_date TIMESTAMP,
    gl_posted_datetime_utc TIMESTAMP,
    gl_posted_date_utc DATE,

    -- Ledger
    ledger_identifier BIGINT,
    ledger_name TEXT,

    -- Segment Codes (Chart of Accounts)
    seven_segment_fml TEXT,
    company_code TEXT,
    department_code TEXT,
    natural_account_code TEXT,
    analysis_code TEXT,
    industry_code TEXT,
    geography_code TEXT,
    intercompany_code TEXT,
    business_segment_code TEXT,
    future2_code TEXT,

    -- Segment Names
    company_name TEXT,
    department_name TEXT,
    natural_account_name TEXT,
    analysis_name TEXT,
    industry_name TEXT,
    geography_name TEXT,
    intercompany_name TEXT,
    business_segment_name TEXT,
    future2_name TEXT,

    -- Voucher & Entry Identifiers
    titan_voucher_number TEXT,
    titan_voucher_number_onprem TEXT,
    journal_entry_id TEXT,
    journal_entry_header_identifier NUMERIC,

    -- GL Account Type
    general_ledger_account_type_code TEXT,
    general_ledger_account_type_name TEXT,

    -- Company / Country / Business / Geography Hierarchy
    company_level_1_code TEXT,
    company_level_1_name TEXT,
    country_code_level_1 TEXT,
    country_name_level_1 TEXT,
    business_level_2_code TEXT,
    business_level_2_name TEXT,
    geography_level_4_code TEXT,
    geography_level_4_name TEXT,

    -- Natural Account & Department Hierarchy
    natural_account_level_3_name TEXT,
    natural_account_level_4_name TEXT,
    natural_account_level_5_name TEXT,
    department_level_3_name TEXT,
    department_level_4_name TEXT,
    department_level_5_name TEXT,

    -- Journal Entry Details
    journal_entry_line_description TEXT,
    journal_entry_line_description_onprem TEXT,
    journal_entry_source_name TEXT,
    journal_entry_source_name_onprem TEXT,
    hfm_product_revenue_short_name TEXT,
    hfm_product_revenue_short_name_onprem TEXT,
    hfm_product_revenue_description TEXT,
    hfm_product_revenue_description_onprem TEXT,
    journal_entry_parsed_description TEXT,
    journal_entry_parsed_description_onprem TEXT,
    journal_entry_batch_name TEXT,
    journal_entry_batch_name_onprem TEXT,
    journal_entry_header_name TEXT,
    revenue_contract_identifier TEXT,
    journal_entry_header_name_onprem TEXT,
    journal_entry_line_number INTEGER,

    -- Creator Info
    journal_entry_created_by_first_name TEXT,
    journal_entry_created_by_last_name TEXT,
    journal_entry_created_by_quicklook_id TEXT,

    -- Supplier Info
    supplier_name TEXT,
    supplier_id TEXT,
    supplier_name_onprem TEXT,
    supplier_id_onprem TEXT,
    supplier_invoice_number TEXT,
    supplier_invoice_number_onprem TEXT,
    te_quicklook_id TEXT,
    supplier_invoice_description TEXT,
    purchase_order_number TEXT,
    purchase_order_number_onprem TEXT,
    supplier_payment_document_number TEXT,
    supplier_payment_document_number_onprem TEXT,
    invoice_line_distribution_description TEXT,
    account_number TEXT,
    account_number_onprem TEXT,
    account_name TEXT,
    account_name_onprem TEXT,

    -- Currency
    transaction_currency_code TEXT,
    ledger_currency_code TEXT,
    global_currency_code TEXT,

    -- Amounts (NUMERIC to match actual database — no precision/scale limit)
    journal_entry_debit_amount_functional NUMERIC,
    journal_entry_credit_amount_functional NUMERIC,
    journal_entry_debit_amount_usd NUMERIC,
    journal_entry_credit_amount_usd NUMERIC,
    journal_entry_debit_amount_entered NUMERIC,
    journal_entry_credit_amount_entered NUMERIC,
    journal_entry_net_amount_entered NUMERIC,
    journal_entry_net_amount_functional NUMERIC,
    journal_entry_net_amount_usd NUMERIC,

    -- Tags
    transaction_company_owner_name TEXT,
    transaction_business_tag_name TEXT,
    environment_tag_name TEXT,

    -- New column added by Fabric (detected 2026-03-24)
    quote_number TEXT,

    -- Metadata
    load_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    -- Pre-computed columns for performance (GENERATED ALWAYS AS STORED)
    -- poster_id: extracts QuicklookID (e.g., JJ350000 or jj350000) from journal_entry_batch_name
    poster_id TEXT GENERATED ALWAYS AS (SUBSTRING(journal_entry_batch_name FROM '([A-Za-z]{2}[0-9]{6})')) STORED,

    -- is_reversal: true if journal_entry_batch_name starts with 'Reverses' or 'reverses'
    is_reversal BOOLEAN GENERATED ALWAYS AS (
        LOWER(LEFT(journal_entry_batch_name, 8)) = 'reverses'
    ) STORED,

    -- ledger_type: classifies ledger_name into 4 categories for dashboard filtering
    -- Primary Ledger: contains '-PL-' (e.g., ATMUS-PL-USD)
    -- Secondary Ledger: contains '-SL-' (e.g., ATMUS-SL-USD)
    -- ATM Management Ledger: exact match
    -- ATM Consol Hybrid: exact match
    ledger_type TEXT GENERATED ALWAYS AS (
        CASE
            WHEN ledger_name = 'ATM Management Ledger' THEN 'ATM Management Ledger'
            WHEN ledger_name = 'ATM Consol Hybrid' THEN 'ATM Consol Hybrid'
            WHEN ledger_name LIKE '%-PL-%' OR ledger_name LIKE 'DNU %-PL-%' THEN 'Primary Ledger'
            WHEN ledger_name LIKE '%-SL-%' OR ledger_name LIKE 'DNU %-SL-%' THEN 'Secondary Ledger'
            ELSE 'Unknown'
        END
    ) STORED
);

-- Step 3: Indexes
CREATE INDEX idx_mje_accounting_period      ON manual_journal_entries(accounting_period_year_month);
CREATE INDEX idx_mje_company_code           ON manual_journal_entries(company_code);
CREATE INDEX idx_mje_company_name           ON manual_journal_entries(company_name);
CREATE INDEX idx_mje_department_code        ON manual_journal_entries(department_code);
CREATE INDEX idx_mje_natural_account_code   ON manual_journal_entries(natural_account_code);
CREATE INDEX idx_mje_gl_account_type_code   ON manual_journal_entries(general_ledger_account_type_code);
CREATE INDEX idx_mje_source_name            ON manual_journal_entries(journal_entry_source_name);
CREATE INDEX idx_mje_ledger_name            ON manual_journal_entries(ledger_name);
CREATE INDEX idx_mje_created_by             ON manual_journal_entries(journal_entry_created_by_quicklook_id);
CREATE INDEX idx_mje_gl_posted_date         ON manual_journal_entries(gl_posted_date_utc);
CREATE INDEX idx_mje_country_code           ON manual_journal_entries(country_code_level_1);
CREATE INDEX idx_mje_currency               ON manual_journal_entries(transaction_currency_code);
CREATE INDEX idx_mje_geography_level_4      ON manual_journal_entries(geography_level_4_name);
CREATE INDEX idx_mje_natural_account_level_4 ON manual_journal_entries(natural_account_level_4_name);
CREATE INDEX idx_mje_hfm_product            ON manual_journal_entries(hfm_product_revenue_short_name);
CREATE INDEX idx_mje_gl_account_type_name   ON manual_journal_entries(general_ledger_account_type_name);
CREATE INDEX idx_mje_batch_user_id          ON manual_journal_entries ((SUBSTRING(journal_entry_batch_name FROM '([A-Za-z]{2}[0-9]{6})')));
CREATE INDEX idx_mje_header_identifier      ON manual_journal_entries(journal_entry_header_identifier);
CREATE INDEX idx_mje_accounting_year        ON manual_journal_entries(accounting_year);
CREATE INDEX idx_mje_dept_level_3           ON manual_journal_entries(department_level_3_name);
CREATE INDEX idx_mje_dept_level_4           ON manual_journal_entries(department_level_4_name);
CREATE INDEX idx_mje_dept_level_5           ON manual_journal_entries(department_level_5_name);

-- Indexes for pre-computed stored columns (poster_id and ledger_type)
CREATE INDEX idx_mje_poster_id              ON manual_journal_entries(poster_id);
CREATE INDEX idx_mje_ledger_type            ON manual_journal_entries(ledger_type);

-- Composite indexes for common query patterns (WHERE + GROUP BY combinations)
CREATE INDEX idx_mje_period_region_entrytype ON manual_journal_entries(accounting_period_year_month, geography_level_4_name, general_ledger_account_type_name);
CREATE INDEX idx_mje_period_dept            ON manual_journal_entries(accounting_period_year_month, department_level_4_name);
CREATE INDEX idx_mje_period_account         ON manual_journal_entries(accounting_period_year_month, natural_account_level_4_name);
CREATE INDEX idx_mje_region_entrytype       ON manual_journal_entries(geography_level_4_name, general_ledger_account_type_name);
CREATE INDEX idx_mje_ledger_type_period     ON manual_journal_entries(ledger_type, accounting_period_year_month);

-- BRIN indexes for date columns (tiny index size, excellent for range scans on ordered data)
CREATE INDEX idx_mje_gl_posted_date_brin    ON manual_journal_entries USING BRIN(gl_posted_date_utc);
CREATE INDEX idx_mje_period_brin            ON manual_journal_entries USING BRIN(accounting_period_year_month);

-- Step 4: Permissions
GRANT ALL PRIVILEGES ON manual_journal_entries TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE manual_journal_entries_id_seq TO rag_user;
GRANT SELECT ON manual_journal_entries TO rag_readonly;

-- Step 5: Confirm
SELECT
    COUNT(*) AS column_count,
    'manual_journal_entries recreated successfully' AS status
FROM information_schema.columns
WHERE table_name = 'manual_journal_entries'
  AND table_schema = 'public';

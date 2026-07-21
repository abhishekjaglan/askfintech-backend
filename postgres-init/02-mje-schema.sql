-- PostgreSQL schema for Manual Journal Entries (MJE) table
-- Creates the manual_journal_entries table in the rag_analytics database
-- Run this as: sudo -u postgres psql -d rag_analytics < 02-mje-schema.sql
-- Or manually: psql -h 127.0.0.1 -U rag_user -d rag_analytics -f 02-mje-schema.sql

-- Create the manual_journal_entries table
-- NOTE: All string columns use TEXT to prevent "value too long" errors.
-- The loadMJEData.ts script auto-syncs this schema with the CSV at runtime,
-- so if Fabric adds columns they will be added automatically.
CREATE TABLE IF NOT EXISTS manual_journal_entries (
    id SERIAL PRIMARY KEY,

    -- Period & Posting Dates
    accounting_year INTEGER,
    accounting_period_year_month INTEGER,
    general_ledger_posted_date TIMESTAMP,          -- ISO: "2024-08-05T00:00:00"
    gl_posted_datetime_utc TIMESTAMP,              -- "2024 08 05 09:08:58"
    gl_posted_date_utc DATE,                       -- "2024 08 05"

    -- Ledger
    ledger_identifier BIGINT,                      -- e.g. 300000002673060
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
    titan_voucher_number_onprem TEXT,               -- OnPrem variant
    journal_entry_id TEXT,
    journal_entry_header_identifier NUMERIC,        -- e.g. 2477412.000000000000000

    -- GL Account Type
    general_ledger_account_type_code TEXT,
    general_ledger_account_type_name TEXT,

    -- Company/Country/Business/Geography Hierarchy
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
    journal_entry_line_description_onprem TEXT,     -- OnPrem variant
    journal_entry_source_name TEXT,
    journal_entry_source_name_onprem TEXT,          -- OnPrem variant
    hfm_product_revenue_short_name TEXT,
    hfm_product_revenue_short_name_onprem TEXT,     -- OnPrem variant
    hfm_product_revenue_description TEXT,
    hfm_product_revenue_description_onprem TEXT,    -- OnPrem variant
    journal_entry_parsed_description TEXT,
    journal_entry_parsed_description_onprem TEXT,   -- OnPrem variant
    journal_entry_batch_name TEXT,
    journal_entry_batch_name_onprem TEXT,           -- OnPrem variant
    journal_entry_header_name TEXT,
    revenue_contract_identifier TEXT,
    journal_entry_header_name_onprem TEXT,          -- OnPrem variant
    journal_entry_line_number INTEGER,

    -- Creator Info
    journal_entry_created_by_first_name TEXT,
    journal_entry_created_by_last_name TEXT,
    journal_entry_created_by_quicklook_id TEXT,

    -- Supplier Info
    supplier_name TEXT,
    supplier_id TEXT,
    supplier_name_onprem TEXT,                     -- OnPrem variant
    supplier_id_onprem TEXT,                       -- OnPrem variant
    supplier_invoice_number TEXT,
    supplier_invoice_number_onprem TEXT,            -- OnPrem variant
    te_quicklook_id TEXT,
    supplier_invoice_description TEXT,
    purchase_order_number TEXT,
    purchase_order_number_onprem TEXT,              -- OnPrem variant
    supplier_payment_document_number TEXT,
    supplier_payment_document_number_onprem TEXT,   -- OnPrem variant
    invoice_line_distribution_description TEXT,
    account_number TEXT,
    account_number_onprem TEXT,                     -- OnPrem variant
    account_name TEXT,
    account_name_onprem TEXT,                       -- OnPrem variant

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

    -- Journal Approval columns (added 2026-04-30)
    journal_approval_status_code TEXT,
    journal_approval_status_name TEXT,
    journal_approved_by TEXT,
    accrual_rev_status TEXT,

    -- Ledger-based region (populated from ledger_region_map via ledger_name = ledger_code)
    ledger_based_region TEXT,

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

-- Create indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_mje_accounting_period ON manual_journal_entries(accounting_period_year_month);
CREATE INDEX IF NOT EXISTS idx_mje_company_code ON manual_journal_entries(company_code);
CREATE INDEX IF NOT EXISTS idx_mje_company_name ON manual_journal_entries(company_name);
CREATE INDEX IF NOT EXISTS idx_mje_department_code ON manual_journal_entries(department_code);
CREATE INDEX IF NOT EXISTS idx_mje_natural_account_code ON manual_journal_entries(natural_account_code);
CREATE INDEX IF NOT EXISTS idx_mje_gl_account_type_code ON manual_journal_entries(general_ledger_account_type_code);
CREATE INDEX IF NOT EXISTS idx_mje_source_name ON manual_journal_entries(journal_entry_source_name);
CREATE INDEX IF NOT EXISTS idx_mje_ledger_name ON manual_journal_entries(ledger_name);
CREATE INDEX IF NOT EXISTS idx_mje_created_by ON manual_journal_entries(journal_entry_created_by_quicklook_id);
CREATE INDEX IF NOT EXISTS idx_mje_gl_posted_date ON manual_journal_entries(gl_posted_date_utc);
CREATE INDEX IF NOT EXISTS idx_mje_country_code ON manual_journal_entries(country_code_level_1);
CREATE INDEX IF NOT EXISTS idx_mje_currency ON manual_journal_entries(transaction_currency_code);

-- Analytics indexes for MJE dashboard queries
CREATE INDEX IF NOT EXISTS idx_mje_geography_level_4 ON manual_journal_entries(geography_level_4_name);
CREATE INDEX IF NOT EXISTS idx_mje_natural_account_level_4 ON manual_journal_entries(natural_account_level_4_name);
CREATE INDEX IF NOT EXISTS idx_mje_hfm_product ON manual_journal_entries(hfm_product_revenue_short_name);
CREATE INDEX IF NOT EXISTS idx_mje_gl_account_type_name ON manual_journal_entries(general_ledger_account_type_name);

-- Expression index for user ID extraction from journal_entry_batch_name
-- Extracts QuicklookID pattern: two letters (upper or lower) followed by six digits (e.g., JJ350000, aj385007)
CREATE INDEX IF NOT EXISTS idx_mje_batch_user_id ON manual_journal_entries ((SUBSTRING(journal_entry_batch_name FROM '([A-Za-z]{2}[0-9]{6})')));

-- Indexes for pre-computed stored columns (poster_id and ledger_type)
CREATE INDEX IF NOT EXISTS idx_mje_poster_id ON manual_journal_entries(poster_id);
CREATE INDEX IF NOT EXISTS idx_mje_ledger_type ON manual_journal_entries(ledger_type);

-- Composite indexes for common query patterns (WHERE + GROUP BY combinations)
-- These dramatically speed up dashboard queries on 9M+ rows
CREATE INDEX IF NOT EXISTS idx_mje_period_region_entrytype ON manual_journal_entries(accounting_period_year_month, geography_level_4_name, general_ledger_account_type_name);
CREATE INDEX IF NOT EXISTS idx_mje_period_dept ON manual_journal_entries(accounting_period_year_month, department_level_4_name);
CREATE INDEX IF NOT EXISTS idx_mje_period_account ON manual_journal_entries(accounting_period_year_month, natural_account_level_4_name);
CREATE INDEX IF NOT EXISTS idx_mje_region_entrytype ON manual_journal_entries(geography_level_4_name, general_ledger_account_type_name);
CREATE INDEX IF NOT EXISTS idx_mje_ledger_type_period ON manual_journal_entries(ledger_type, accounting_period_year_month);

-- BRIN indexes for date columns (tiny index size, excellent for range scans on ordered data)
CREATE INDEX IF NOT EXISTS idx_mje_gl_posted_date_brin ON manual_journal_entries USING BRIN(gl_posted_date_utc);
CREATE INDEX IF NOT EXISTS idx_mje_period_brin ON manual_journal_entries USING BRIN(accounting_period_year_month);

-- Grant permissions (matching close_tasks access pattern)
-- Write user (rag_user) - full access for data loading
GRANT ALL PRIVILEGES ON manual_journal_entries TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE manual_journal_entries_id_seq TO rag_user;

-- Read-only user (rag_readonly) - SELECT only for app runtime queries
GRANT SELECT ON manual_journal_entries TO rag_readonly;

-- Add table comment
COMMENT ON TABLE manual_journal_entries IS 'Manual Journal Entries (MJEs) for financial accounting. Contains GL postings with segment codes, amounts in multiple currencies, and entry metadata.';

-- Column comments
COMMENT ON COLUMN manual_journal_entries.accounting_year IS 'Fiscal/accounting year (e.g., 2026)';
COMMENT ON COLUMN manual_journal_entries.accounting_period_year_month IS 'Accounting period in YYYYMM format (e.g., 202601 = January 2026)';
COMMENT ON COLUMN manual_journal_entries.general_ledger_posted_date IS 'General ledger posted date/time component';
COMMENT ON COLUMN manual_journal_entries.gl_posted_datetime_utc IS 'Full timestamp when the entry was posted to the GL (UTC)';
COMMENT ON COLUMN manual_journal_entries.gl_posted_date_utc IS 'Date when the entry was posted to the GL (UTC)';
COMMENT ON COLUMN manual_journal_entries.ledger_identifier IS 'Unique numeric identifier for the ledger';
COMMENT ON COLUMN manual_journal_entries.ledger_name IS 'Ledger name (e.g., ATMUS-SL-USD, ATMTH-PL-THB)';
COMMENT ON COLUMN manual_journal_entries.seven_segment_fml IS 'Seven-segment chart of accounts code (FML format)';
COMMENT ON COLUMN manual_journal_entries.company_code IS 'Company/entity code (e.g., 510, 883)';
COMMENT ON COLUMN manual_journal_entries.department_code IS 'Department code within the organization';
COMMENT ON COLUMN manual_journal_entries.natural_account_code IS 'Natural account code in the chart of accounts';
COMMENT ON COLUMN manual_journal_entries.analysis_code IS 'Analysis segment code';
COMMENT ON COLUMN manual_journal_entries.industry_code IS 'Industry segment code';
COMMENT ON COLUMN manual_journal_entries.geography_code IS 'Geography segment code (e.g., GLO0001, THA0001)';
COMMENT ON COLUMN manual_journal_entries.intercompany_code IS 'Intercompany segment code';
COMMENT ON COLUMN manual_journal_entries.business_segment_code IS 'Business segment code';
COMMENT ON COLUMN manual_journal_entries.future2_code IS 'Future/reserved segment code';
COMMENT ON COLUMN manual_journal_entries.company_name IS 'Full company/entity name';
COMMENT ON COLUMN manual_journal_entries.department_name IS 'Full department name';
COMMENT ON COLUMN manual_journal_entries.natural_account_name IS 'Full natural account name describing the account type';
COMMENT ON COLUMN manual_journal_entries.general_ledger_account_type_code IS 'GL account type code: E=Expense, A=Asset, L=Liability, R=Revenue, O=Owners Equity';
COMMENT ON COLUMN manual_journal_entries.general_ledger_account_type_name IS 'GL account type name (Expense, Asset, Liability, Revenue, Owners Equity)';
COMMENT ON COLUMN manual_journal_entries.journal_entry_line_description IS 'Description of what this journal entry line represents';
COMMENT ON COLUMN manual_journal_entries.journal_entry_source_name IS 'Source system of the entry (e.g., Spreadsheet, Subledger)';
COMMENT ON COLUMN manual_journal_entries.journal_entry_line_number IS 'Line number within the journal entry';
COMMENT ON COLUMN manual_journal_entries.journal_entry_created_by_first_name IS 'First name of the person who created the entry';
COMMENT ON COLUMN manual_journal_entries.journal_entry_created_by_last_name IS 'Last name of the person who created the entry';
COMMENT ON COLUMN manual_journal_entries.journal_entry_created_by_quicklook_id IS 'QuicklookID of the creator';
COMMENT ON COLUMN manual_journal_entries.transaction_currency_code IS 'Currency of the original transaction (e.g., USD, EUR, THB)';
COMMENT ON COLUMN manual_journal_entries.ledger_currency_code IS 'Functional/reporting currency of the ledger';
COMMENT ON COLUMN manual_journal_entries.global_currency_code IS 'Global reporting currency (typically USD)';
COMMENT ON COLUMN manual_journal_entries.journal_entry_debit_amount_functional IS 'Debit amount in functional/reporting currency';
COMMENT ON COLUMN manual_journal_entries.journal_entry_credit_amount_functional IS 'Credit amount in functional/reporting currency';
COMMENT ON COLUMN manual_journal_entries.journal_entry_debit_amount_usd IS 'Debit amount converted to USD';
COMMENT ON COLUMN manual_journal_entries.journal_entry_credit_amount_usd IS 'Credit amount converted to USD';
COMMENT ON COLUMN manual_journal_entries.journal_entry_debit_amount_entered IS 'Debit amount in the original transaction currency';
COMMENT ON COLUMN manual_journal_entries.journal_entry_credit_amount_entered IS 'Credit amount in the original transaction currency';
COMMENT ON COLUMN manual_journal_entries.journal_entry_net_amount_entered IS 'Net amount (Debit - Credit) in transaction currency';
COMMENT ON COLUMN manual_journal_entries.journal_entry_net_amount_functional IS 'Net amount (Debit - Credit) in functional currency';
COMMENT ON COLUMN manual_journal_entries.journal_entry_net_amount_usd IS 'Net amount (Debit - Credit) in USD';
COMMENT ON COLUMN manual_journal_entries.load_time IS 'Timestamp when the data was loaded into PostgreSQL';

-- Log successful initialization
DO $$
BEGIN
    RAISE NOTICE 'manual_journal_entries table initialized successfully';
END
$$;

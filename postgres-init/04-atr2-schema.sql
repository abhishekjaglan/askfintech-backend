-- PostgreSQL schema for Account Reconciliations ATR2 table
-- Unified schema for both NCR and CATM data sources
-- Creates the account_reconciliations_atr2 table in the rag_analytics database
-- Run this as: sudo -u postgres psql -d rag_analytics < 04-atr2-schema.sql

-- NOTE: All string columns use TEXT to prevent "value too long" errors from source data.
-- NCR-only columns are nullable (NULL when source = 'CATM').
-- Financial amounts are parsed from strings like "7540563.61 INR" into separate numeric + currency columns.

CREATE TABLE IF NOT EXISTS account_reconciliations_atr2 (
    id SERIAL PRIMARY KEY,

    -- Metadata
    source TEXT NOT NULL,                              -- 'NCR' or 'CATM' — identifies which source file the row came from
    load_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,

    -- Period
    period TEXT,                                        -- Raw period value ("January 2026" for NCR, "Jan-2026" for CATM)
    period_year_month INTEGER,                         -- Normalized YYYYMM (e.g., 202601) for consistent filtering across sources

    -- Status
    status TEXT,                                        -- e.g., "Closed", "Open", "Pending"
    status_detailed TEXT,                              -- Detailed status (e.g., "Closed", "Closed - Late")

    -- Classification
    risk_rating TEXT,                                   -- Unified from KEY_NON_KEY (NCR) / RISK_RATING (CATM): "Key" or "Non-Key"

    -- Location & Organization (NCR-only fields — NULL for CATM rows)
    region TEXT,                                        -- e.g., "APAC", "EUROPE", "NAMER", "CLA", "MEA"
    region_controller TEXT,                            -- e.g., "Ajay Jhamb", "Audric Smith"
    department TEXT,                                    -- e.g., "GL", "Tax", "IRA", "FA", "AR", "AP", "Payroll"

    -- Organizational Unit (different meaning per source)
    -- NCR: entity name ("NCR Corporation", "Accenture", "EY")
    -- CATM: regional grouping ("EMEA", "Asia Pacific", "North America", "Corporate")
    organizational_unit TEXT,

    -- Ledger & Account Segments (NCR-only — NULL for CATM rows)
    ledger TEXT,                                        -- e.g., "ATMIN-PL-INR", "ATMGB-PL-GBP"
    company TEXT,                                       -- Company code, e.g., "867", "747", "GRP"
    account TEXT,                                       -- Account code, e.g., "100502", "200130", "ATMGB"
    analysis TEXT,                                      -- Analysis segment, e.g., "9999", "4051", "FARSRV"
    intercompany TEXT,                                  -- Intercompany code, e.g., "999", "896"

    -- Account Identity
    account_id TEXT,                                    -- NCR: "867-100502-9999-999", CATM: "1150-GRP CTUK DEF SALES COMMS-PRIMARY-0" (nullable: some source rows have empty account_id)
    name TEXT,                                          -- Account name / reconciliation name

    -- People
    preparer TEXT,                                      -- Preparer name
    reviewer_1 TEXT,                                    -- First reviewer name
    reviewer_2 TEXT,                                    -- Second reviewer name (may be NULL)

    -- Frequency
    preparer_frequency TEXT,                            -- e.g., "Monthly", "Quarterly A", "Quarterly B", "Quarterly C"

    -- Functional Currency (NCR-only — NULL for CATM)
    functional_currency TEXT,                           -- e.g., "INR", "GBP", "USD", "JPY"

    -- Source System Balances (parsed from strings at load time)
    -- NCR has two separate balance columns (functional & reporting); CATM has one combined balance
    -- For CATM: map SOURCE_SYSTEM_BALANCE -> functional fields; reporting fields remain NULL
    source_system_balance_functional DECIMAL(38,6),    -- Numeric amount in functional currency
    source_system_balance_functional_currency TEXT,     -- Currency code (e.g., "INR", "GBP")
    source_system_balance_reporting DECIMAL(38,6),     -- Numeric amount in reporting currency (NCR-only, NULL for CATM)
    source_system_balance_reporting_currency TEXT,      -- Reporting currency code (typically "USD" for NCR)

    -- Dates
    preparer_end_date DATE,                            -- Scheduled preparer deadline
    reviewer_1_end_date DATE,                          -- Scheduled reviewer 1 deadline
    reviewer_2_end_date DATE,                          -- Scheduled reviewer 2 deadline (may be NULL)
    preparer_end_date_actual DATE,                     -- Actual preparer completion date
    reviewer_1_end_date_actual DATE,                   -- Actual reviewer 1 completion date
    reviewer_2_end_date_actual DATE,                   -- Actual reviewer 2 completion date (may be NULL)

    -- Metrics
    days_overdue INTEGER,                              -- Number of days past deadline (0 = on time)
    rejections_count INTEGER,                          -- Number of times the reconciliation was rejected

    -- Adjustments to Source System
    adjustments_to_source_system DECIMAL(38,6),        -- Adjustment amount (parsed from string)
    adjustments_to_source_system_currency TEXT          -- Currency of adjustment (parsed from string, e.g., "USD")
);

-- ============================================================
-- INDEXES
-- ============================================================

-- Single-column indexes for common filter/group-by patterns
CREATE INDEX IF NOT EXISTS idx_atr2_period_year_month ON account_reconciliations_atr2(period_year_month);
CREATE INDEX IF NOT EXISTS idx_atr2_source ON account_reconciliations_atr2(source);
CREATE INDEX IF NOT EXISTS idx_atr2_risk_rating ON account_reconciliations_atr2(risk_rating);
CREATE INDEX IF NOT EXISTS idx_atr2_region ON account_reconciliations_atr2(region);
CREATE INDEX IF NOT EXISTS idx_atr2_organizational_unit ON account_reconciliations_atr2(organizational_unit);
CREATE INDEX IF NOT EXISTS idx_atr2_account_id ON account_reconciliations_atr2(account_id);
CREATE INDEX IF NOT EXISTS idx_atr2_status ON account_reconciliations_atr2(status);
CREATE INDEX IF NOT EXISTS idx_atr2_preparer ON account_reconciliations_atr2(preparer);
CREATE INDEX IF NOT EXISTS idx_atr2_department ON account_reconciliations_atr2(department);
CREATE INDEX IF NOT EXISTS idx_atr2_preparer_frequency ON account_reconciliations_atr2(preparer_frequency);
CREATE INDEX IF NOT EXISTS idx_atr2_company ON account_reconciliations_atr2(company);

-- Composite indexes for dashboard query patterns
CREATE INDEX IF NOT EXISTS idx_atr2_period_source ON account_reconciliations_atr2(period_year_month, source);
CREATE INDEX IF NOT EXISTS idx_atr2_period_region ON account_reconciliations_atr2(period_year_month, region);
CREATE INDEX IF NOT EXISTS idx_atr2_period_risk ON account_reconciliations_atr2(period_year_month, risk_rating);
CREATE INDEX IF NOT EXISTS idx_atr2_period_status ON account_reconciliations_atr2(period_year_month, status);
CREATE INDEX IF NOT EXISTS idx_atr2_period_department ON account_reconciliations_atr2(period_year_month, department);
CREATE INDEX IF NOT EXISTS idx_atr2_period_org_unit ON account_reconciliations_atr2(period_year_month, organizational_unit);
CREATE INDEX IF NOT EXISTS idx_atr2_source_risk ON account_reconciliations_atr2(source, risk_rating);

-- BRIN index for chronological range scans (tiny footprint for large datasets)
CREATE INDEX IF NOT EXISTS idx_atr2_period_brin ON account_reconciliations_atr2 USING BRIN(period_year_month);

-- ============================================================
-- PERMISSIONS
-- ============================================================

-- Write user (rag_user) — full access for data loading
GRANT ALL PRIVILEGES ON account_reconciliations_atr2 TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE account_reconciliations_atr2_id_seq TO rag_user;

-- Read-only user (rag_readonly) — SELECT only for app runtime queries
GRANT SELECT ON account_reconciliations_atr2 TO rag_readonly;

-- ============================================================
-- DOCUMENTATION
-- ============================================================

COMMENT ON TABLE account_reconciliations_atr2 IS 'ATR2 account reconciliation summaries. Unified data from NCR (Atleos primary ledger) and CATM (CardTronics) sources. One row per account per period. Used for reconciliation status tracking, overdue monitoring, and preparer/reviewer workflow dashboards.';

COMMENT ON COLUMN account_reconciliations_atr2.id IS 'Auto-incrementing primary key';
COMMENT ON COLUMN account_reconciliations_atr2.source IS 'Data source identifier: NCR (Atleos) or CATM (CardTronics)';
COMMENT ON COLUMN account_reconciliations_atr2.load_time IS 'Timestamp when the row was loaded into PostgreSQL';
COMMENT ON COLUMN account_reconciliations_atr2.period IS 'Raw period string from source ("January 2026" for NCR, "Jan-2026" for CATM)';
COMMENT ON COLUMN account_reconciliations_atr2.period_year_month IS 'Normalized period in YYYYMM format (e.g., 202601) for consistent cross-source filtering. Supports CurrentMonth / CATMCurrentMonth dashboard views.';
COMMENT ON COLUMN account_reconciliations_atr2.status IS 'Reconciliation status (Closed, Open, Pending)';
COMMENT ON COLUMN account_reconciliations_atr2.status_detailed IS 'Detailed reconciliation status';
COMMENT ON COLUMN account_reconciliations_atr2.risk_rating IS 'Risk classification: Key or Non-Key (unified from NCR KEY_NON_KEY and CATM RISK_RATING)';
COMMENT ON COLUMN account_reconciliations_atr2.region IS 'Geographic region (NCR-only): APAC, EUROPE, NAMER, CLA, MEA';
COMMENT ON COLUMN account_reconciliations_atr2.region_controller IS 'Regional controller name (NCR-only)';
COMMENT ON COLUMN account_reconciliations_atr2.department IS 'Department (NCR-only): GL, Tax, IRA, FA, AR, AP, Payroll';
COMMENT ON COLUMN account_reconciliations_atr2.organizational_unit IS 'NCR: entity name (NCR Corporation, Accenture, EY). CATM: regional grouping (EMEA, Asia Pacific, North America, Corporate)';
COMMENT ON COLUMN account_reconciliations_atr2.ledger IS 'Ledger code (NCR-only), e.g., ATMIN-PL-INR';
COMMENT ON COLUMN account_reconciliations_atr2.company IS 'Company code (NCR-only), e.g., 867, GRP';
COMMENT ON COLUMN account_reconciliations_atr2.account_id IS 'Unique account identifier. NCR: segment-based (867-100502-9999-999). CATM: name-based (1150-GRP CTUK DEF SALES COMMS-PRIMARY-0)';
COMMENT ON COLUMN account_reconciliations_atr2.name IS 'Account or reconciliation name';
COMMENT ON COLUMN account_reconciliations_atr2.preparer IS 'Person responsible for preparing the reconciliation';
COMMENT ON COLUMN account_reconciliations_atr2.reviewer_1 IS 'First reviewer';
COMMENT ON COLUMN account_reconciliations_atr2.reviewer_2 IS 'Second reviewer (may be NULL)';
COMMENT ON COLUMN account_reconciliations_atr2.preparer_frequency IS 'Reconciliation frequency: Monthly, Quarterly A/B/C';
COMMENT ON COLUMN account_reconciliations_atr2.functional_currency IS 'Functional currency code (NCR-only), e.g., INR, GBP, USD';
COMMENT ON COLUMN account_reconciliations_atr2.source_system_balance_functional IS 'Source system balance in functional currency (numeric)';
COMMENT ON COLUMN account_reconciliations_atr2.source_system_balance_reporting IS 'Source system balance in reporting currency (NCR-only, typically USD)';
COMMENT ON COLUMN account_reconciliations_atr2.days_overdue IS 'Number of days past the deadline (0 = on time)';
COMMENT ON COLUMN account_reconciliations_atr2.rejections_count IS 'Number of times the reconciliation was rejected';
COMMENT ON COLUMN account_reconciliations_atr2.adjustments_to_source_system IS 'Adjustment amount to source system (numeric)';

-- Log successful initialization
DO $$
BEGIN
    RAISE NOTICE 'account_reconciliations_atr2 table initialized successfully';
END
$$;

-- PostgreSQL schema for Reconciliation Details ATR4 table
-- Unified schema for both NCR and CATM data sources
-- Creates the reconciliation_details_atr4 table in the rag_analytics database
-- Run this as: sudo -u postgres psql -d rag_analytics < 05-atr4-schema.sql

-- NOTE: All string columns use TEXT to prevent "value too long" errors from source data.
-- NCR-only and CATM-only columns are nullable.
-- Financial amounts are parsed from strings (e.g., "4810.03 USD") into separate numeric + currency columns.
-- ATR4 is a line-item detail table: multiple rows per account (balance explanations + adjustments).

CREATE TABLE IF NOT EXISTS reconciliation_details_atr4 (
    id SERIAL PRIMARY KEY,

    -- Metadata
    source TEXT NOT NULL,                              -- 'NCR' or 'CATM' — identifies which source file the row came from
    load_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,

    -- Period
    period TEXT,                                        -- Raw period value ("January 2026" for NCR, "Jan-2026" for CATM)
    period_year_month INTEGER,                         -- Normalized YYYYMM (e.g., 202601) for consistent filtering

    -- Status
    status TEXT,                                        -- e.g., "Closed", "Open" (CATM has this as a separate column)
    status_detailed TEXT,                              -- Detailed status (e.g., "Closed", "Closed - Late")

    -- Classification
    risk_rating TEXT,                                   -- Unified from KEY_NON_KEY (NCR) / RISK_RATING (CATM): "Key" or "Non-Key"

    -- Location & Organization (NCR-only — NULL for CATM rows)
    region TEXT,                                        -- e.g., "APAC", "EUROPE", "NAMER", "CLA", "MEA"
    department TEXT,                                    -- e.g., "GL", "Tax", "AR", "AP", "Payroll", "FA"

    -- Organization
    organizational_unit TEXT,                           -- NCR: entity ("NCR Corporation", "Accenture", "EY"). CATM: region ("EMEA", "Asia Pacific")
    company TEXT,                                       -- Company code, e.g., "510", "1150", "All"

    -- Account Identity
    account_id TEXT,                                    -- NCR: "510-102006-9999-999", CATM: "1150-GRP CTUK DEF SALES COMMS-PRIMARY-0" (nullable: some source rows have empty account_id)
    name TEXT,                                          -- Account / reconciliation name
    account_type TEXT,                                 -- e.g., "Other Assets", "Cash & cash equivalents", "Accounts Receivable", "Accrued Expenses", "Multiple"

    -- Reconciliation Method (NCR-only — NULL for CATM)
    method TEXT,                                        -- e.g., "Account Analysis"

    -- People
    preparer TEXT,                                      -- Preparer name
    reviewer_1 TEXT,                                    -- First reviewer name
    reviewer_2 TEXT,                                    -- Second reviewer name (may be NULL)

    -- Rejections
    rejections_count INTEGER,                          -- Preparer rejection count
    reviewer_1_rejections_count INTEGER,               -- Reviewer 1 rejection count (NCR-only, NULL for CATM)
    reviewer_2_rejections_count INTEGER,               -- Reviewer 2 rejection count (NCR-only, NULL for CATM)

    -- Frequency
    preparer_frequency TEXT,                            -- e.g., "Monthly", "Quarterly A", "Quarterly B", "Quarterly C"

    -- Line Item Type
    type TEXT,                                          -- "Balance Explanation", "Adjustment to Source System", or "Adjustment to Subsystem"

    -- Source System Balances (parsed from strings at load time)
    -- NCR has two separate columns (functional & reporting); CATM has one combined
    -- For CATM: map SOURCE_SYSTEM_BALANCE -> functional fields; reporting fields remain NULL
    source_system_balance_functional DECIMAL(38,6),    -- Account-level balance in functional currency
    source_system_balance_functional_currency TEXT,     -- Currency code (e.g., "USD", "PHP", "CAD")
    source_system_balance_reporting DECIMAL(38,6),     -- Account-level balance in reporting currency (NCR-only)
    source_system_balance_reporting_currency TEXT,      -- Reporting currency code (typically "USD" for NCR)

    -- Line Item Amounts (parsed from strings at load time)
    -- NCR has functional + reporting; CATM has a single AMOUNT column
    -- For CATM: map AMOUNT -> amount_functional; amount_reporting remains NULL
    amount_functional DECIMAL(38,6),                   -- Line item amount in functional currency
    amount_reporting DECIMAL(38,6),                    -- Line item amount in reporting currency (NCR-only, NULL for CATM)

    -- Dates
    transaction_date DATE,                             -- Date of the underlying transaction
    close_date DATE,                                   -- Close/resolution date (may be NULL if open)
    period_close_date DATE,                            -- Period close date (NCR-only, e.g., 2026-02-09)
    period_end_date DATE,                              -- Period end date (NCR-only, e.g., 2026-01-31)

    -- Descriptions
    short_description TEXT,                            -- Brief description of the line item
    long_description TEXT,                             -- Detailed description/explanation

    -- Aging & Overdue
    age INTEGER,                                       -- Age in days of the reconciling item (0 = current period)
    days_overdue INTEGER,                              -- Days past deadline (NCR-only, NULL for CATM)

    -- Impact & Classification (NCR-only — NULL for CATM)
    impact TEXT,                                        -- e.g., "Balance Sheet", "Income Statement"
    reconciling_item_type TEXT,                        -- e.g., "Required Adjustment", "Timing Variance"

    -- CATM-specific
    unexplained_difference DECIMAL(38,6),             -- Unexplained difference amount (CATM-only, NULL for NCR)
    unexplained_difference_currency TEXT               -- Currency of unexplained difference (CATM-only)
);

-- ============================================================
-- INDEXES
-- ============================================================

-- Single-column indexes for common filter/group-by patterns
CREATE INDEX IF NOT EXISTS idx_atr4_period_year_month ON reconciliation_details_atr4(period_year_month);
CREATE INDEX IF NOT EXISTS idx_atr4_source ON reconciliation_details_atr4(source);
CREATE INDEX IF NOT EXISTS idx_atr4_risk_rating ON reconciliation_details_atr4(risk_rating);
CREATE INDEX IF NOT EXISTS idx_atr4_region ON reconciliation_details_atr4(region);
CREATE INDEX IF NOT EXISTS idx_atr4_account_id ON reconciliation_details_atr4(account_id);
CREATE INDEX IF NOT EXISTS idx_atr4_account_type ON reconciliation_details_atr4(account_type);
CREATE INDEX IF NOT EXISTS idx_atr4_type ON reconciliation_details_atr4(type);
CREATE INDEX IF NOT EXISTS idx_atr4_preparer ON reconciliation_details_atr4(preparer);
CREATE INDEX IF NOT EXISTS idx_atr4_company ON reconciliation_details_atr4(company);
CREATE INDEX IF NOT EXISTS idx_atr4_status ON reconciliation_details_atr4(status);
CREATE INDEX IF NOT EXISTS idx_atr4_department ON reconciliation_details_atr4(department);
CREATE INDEX IF NOT EXISTS idx_atr4_preparer_frequency ON reconciliation_details_atr4(preparer_frequency);
CREATE INDEX IF NOT EXISTS idx_atr4_impact ON reconciliation_details_atr4(impact);
CREATE INDEX IF NOT EXISTS idx_atr4_reconciling_item_type ON reconciliation_details_atr4(reconciling_item_type);

-- Composite indexes for dashboard query patterns
CREATE INDEX IF NOT EXISTS idx_atr4_period_source ON reconciliation_details_atr4(period_year_month, source);
CREATE INDEX IF NOT EXISTS idx_atr4_period_region ON reconciliation_details_atr4(period_year_month, region);
CREATE INDEX IF NOT EXISTS idx_atr4_period_type ON reconciliation_details_atr4(period_year_month, type);
CREATE INDEX IF NOT EXISTS idx_atr4_period_account_type ON reconciliation_details_atr4(period_year_month, account_type);
CREATE INDEX IF NOT EXISTS idx_atr4_period_risk ON reconciliation_details_atr4(period_year_month, risk_rating);
CREATE INDEX IF NOT EXISTS idx_atr4_period_status ON reconciliation_details_atr4(period_year_month, status);
CREATE INDEX IF NOT EXISTS idx_atr4_period_department ON reconciliation_details_atr4(period_year_month, department);
CREATE INDEX IF NOT EXISTS idx_atr4_period_impact ON reconciliation_details_atr4(period_year_month, impact);
CREATE INDEX IF NOT EXISTS idx_atr4_source_type ON reconciliation_details_atr4(source, type);
CREATE INDEX IF NOT EXISTS idx_atr4_account_id_type ON reconciliation_details_atr4(account_id, type);

-- BRIN indexes for chronological range scans (tiny footprint for large datasets)
CREATE INDEX IF NOT EXISTS idx_atr4_period_brin ON reconciliation_details_atr4 USING BRIN(period_year_month);
CREATE INDEX IF NOT EXISTS idx_atr4_transaction_date_brin ON reconciliation_details_atr4 USING BRIN(transaction_date);

-- ============================================================
-- PERMISSIONS
-- ============================================================

-- Write user (rag_user) — full access for data loading
GRANT ALL PRIVILEGES ON reconciliation_details_atr4 TO rag_user;
GRANT USAGE, SELECT ON SEQUENCE reconciliation_details_atr4_id_seq TO rag_user;

-- Read-only user (rag_readonly) — SELECT only for app runtime queries
GRANT SELECT ON reconciliation_details_atr4 TO rag_readonly;

-- ============================================================
-- DOCUMENTATION
-- ============================================================

COMMENT ON TABLE reconciliation_details_atr4 IS 'ATR4 reconciliation line-item details. Unified data from NCR (Atleos primary ledger) and CATM (CardTronics) sources. Multiple rows per account: balance explanations and source/subsystem adjustments. Used for detailed reconciliation analysis, aging reports, adjustment tracking, and drill-down dashboards.';

COMMENT ON COLUMN reconciliation_details_atr4.id IS 'Auto-incrementing primary key';
COMMENT ON COLUMN reconciliation_details_atr4.source IS 'Data source identifier: NCR (Atleos) or CATM (CardTronics)';
COMMENT ON COLUMN reconciliation_details_atr4.load_time IS 'Timestamp when the row was loaded into PostgreSQL';
COMMENT ON COLUMN reconciliation_details_atr4.period IS 'Raw period string from source ("January 2026" for NCR, "Jan-2026" for CATM)';
COMMENT ON COLUMN reconciliation_details_atr4.period_year_month IS 'Normalized period in YYYYMM format (e.g., 202601) for consistent cross-source filtering';
COMMENT ON COLUMN reconciliation_details_atr4.status IS 'Reconciliation status (Closed, Open, Pending)';
COMMENT ON COLUMN reconciliation_details_atr4.status_detailed IS 'Detailed reconciliation status';
COMMENT ON COLUMN reconciliation_details_atr4.risk_rating IS 'Risk classification: Key or Non-Key (unified from NCR KEY_NON_KEY and CATM RISK_RATING)';
COMMENT ON COLUMN reconciliation_details_atr4.region IS 'Geographic region (NCR-only): APAC, EUROPE, NAMER, CLA, MEA';
COMMENT ON COLUMN reconciliation_details_atr4.department IS 'Department (NCR-only): GL, Tax, AR, AP, Payroll, FA';
COMMENT ON COLUMN reconciliation_details_atr4.organizational_unit IS 'NCR: entity name (NCR Corporation, Accenture, EY). CATM: regional grouping (EMEA, Asia Pacific)';
COMMENT ON COLUMN reconciliation_details_atr4.company IS 'Company code: NCR (510, 895), CATM (1150, All)';
COMMENT ON COLUMN reconciliation_details_atr4.account_id IS 'Unique account identifier. NCR: segment-based (510-102006-9999-999). CATM: name-based (1150-GRP CTUK...)';
COMMENT ON COLUMN reconciliation_details_atr4.name IS 'Account or reconciliation name';
COMMENT ON COLUMN reconciliation_details_atr4.account_type IS 'Account classification: Other Assets, Cash & cash equivalents, Accounts Receivable, Accrued Expenses, Multiple, etc.';
COMMENT ON COLUMN reconciliation_details_atr4.method IS 'Reconciliation method (NCR-only): Account Analysis';
COMMENT ON COLUMN reconciliation_details_atr4.preparer IS 'Person responsible for preparing the reconciliation';
COMMENT ON COLUMN reconciliation_details_atr4.reviewer_1 IS 'First reviewer';
COMMENT ON COLUMN reconciliation_details_atr4.reviewer_2 IS 'Second reviewer (may be NULL)';
COMMENT ON COLUMN reconciliation_details_atr4.rejections_count IS 'Preparer rejection count';
COMMENT ON COLUMN reconciliation_details_atr4.reviewer_1_rejections_count IS 'Reviewer 1 rejection count (NCR-only)';
COMMENT ON COLUMN reconciliation_details_atr4.reviewer_2_rejections_count IS 'Reviewer 2 rejection count (NCR-only)';
COMMENT ON COLUMN reconciliation_details_atr4.preparer_frequency IS 'Reconciliation frequency: Monthly, Quarterly, Quarterly A/B/C';
COMMENT ON COLUMN reconciliation_details_atr4.type IS 'Line item type: Balance Explanation, Adjustment to Source System, or Adjustment to Subsystem';
COMMENT ON COLUMN reconciliation_details_atr4.source_system_balance_functional IS 'Account-level source system balance in functional currency';
COMMENT ON COLUMN reconciliation_details_atr4.source_system_balance_reporting IS 'Account-level source system balance in reporting currency (NCR-only, typically USD)';
COMMENT ON COLUMN reconciliation_details_atr4.amount_functional IS 'Line item amount in functional currency';
COMMENT ON COLUMN reconciliation_details_atr4.amount_reporting IS 'Line item amount in reporting currency (NCR-only)';
COMMENT ON COLUMN reconciliation_details_atr4.transaction_date IS 'Date of the underlying transaction';
COMMENT ON COLUMN reconciliation_details_atr4.close_date IS 'Close/resolution date (NULL if still open)';
COMMENT ON COLUMN reconciliation_details_atr4.period_close_date IS 'Period close date (NCR-only, e.g., 2026-02-09)';
COMMENT ON COLUMN reconciliation_details_atr4.period_end_date IS 'Period end date (NCR-only, e.g., 2026-01-31)';
COMMENT ON COLUMN reconciliation_details_atr4.short_description IS 'Brief description of the reconciling line item';
COMMENT ON COLUMN reconciliation_details_atr4.long_description IS 'Detailed description/explanation of the line item';
COMMENT ON COLUMN reconciliation_details_atr4.age IS 'Age in days of the reconciling item (0 = current period transaction)';
COMMENT ON COLUMN reconciliation_details_atr4.days_overdue IS 'Days past the reconciliation deadline (NCR-only)';
COMMENT ON COLUMN reconciliation_details_atr4.impact IS 'Financial statement impact (NCR-only): Balance Sheet, Income Statement';
COMMENT ON COLUMN reconciliation_details_atr4.reconciling_item_type IS 'Classification of reconciling item (NCR-only): Required Adjustment, Timing Variance';
COMMENT ON COLUMN reconciliation_details_atr4.unexplained_difference IS 'Unexplained difference amount (CATM-only)';
COMMENT ON COLUMN reconciliation_details_atr4.unexplained_difference_currency IS 'Currency of the unexplained difference (CATM-only)';

-- Log successful initialization
DO $$
BEGIN
    RAISE NOTICE 'reconciliation_details_atr4 table initialized successfully';
END
$$;

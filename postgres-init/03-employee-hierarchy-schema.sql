-- Employee Hierarchy Schema
-- Lookup table for employee information (name, type, department, manager)
-- Used to enrich MJE data with user details via JOIN

-- Drop table if exists (for clean recreation)
DROP TABLE IF EXISTS employee_hierarchy CASCADE;

-- Create employee hierarchy table
CREATE TABLE employee_hierarchy (
    quicklook_id VARCHAR(10) PRIMARY KEY,
    employee_name TEXT NOT NULL,
    employee_status TEXT,
    employee_type TEXT,
    country TEXT,
    hr_department TEXT,
    manager_level_03 TEXT,
    load_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for common query patterns
CREATE INDEX idx_eh_manager ON employee_hierarchy(manager_level_03);
CREATE INDEX idx_eh_department ON employee_hierarchy(hr_department);
CREATE INDEX idx_eh_department_manager ON employee_hierarchy(hr_department, manager_level_03);

-- Comments
COMMENT ON TABLE employee_hierarchy IS 'Lookup table for employee information from Workday AIM export';
COMMENT ON COLUMN employee_hierarchy.quicklook_id IS 'Employee QuicklookID (matches poster_id in MJE table)';
COMMENT ON COLUMN employee_hierarchy.employee_name IS 'Full name of the employee';
COMMENT ON COLUMN employee_hierarchy.employee_status IS 'Employment status (Active, Inactive, etc.)';
COMMENT ON COLUMN employee_hierarchy.employee_type IS 'Employee type (NCR Employee, Contingent Worker, etc.)';
COMMENT ON COLUMN employee_hierarchy.country IS 'Country of the employee';
COMMENT ON COLUMN employee_hierarchy.hr_department IS 'HR Department from USR_UDF_REG_HIR_LVL4_DSCR';
COMMENT ON COLUMN employee_hierarchy.manager_level_03 IS 'Level 3 manager name';

-- Grant permissions
GRANT ALL PRIVILEGES ON employee_hierarchy TO rag_user;
GRANT SELECT ON employee_hierarchy TO rag_readonly;

-- Confirmation
SELECT 'employee_hierarchy table created successfully' AS status;

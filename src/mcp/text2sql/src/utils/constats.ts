export const DANGEROUS_FUNCTIONS = new Set([
    "pg_sleep", "pg_terminate_backend", "pg_cancel_backend",
    "pg_read_file", "pg_read_binary_file", "pg_ls_dir",
    "pg_stat_file", "lo_import", "lo_export",
    "pg_advisory_lock", "pg_advisory_unlock",
    "pg_advisory_xact_lock", "set_config", "setval",
    "pg_reload_conf", "pg_rotate_logfile",
    "pg_start_backup", "pg_stop_backup",
    "pg_switch_wal", "pg_create_restore_point",
    "pg_notify", "dblink", "dblink_exec",
    "copy_to", "copy_from",
]);

export const DML_PATTERNS = [
    /\bINSERT\s+INTO\b/i,
    /\bUPDATE\b.*\bSET\b/i,
    /\bDELETE\s+FROM\b/i,
    /\bDROP\b/i,
    /\bTRUNCATE\b/i,
    /\bALTER\b/i,
    /\bCREATE\b/i,
    /\bGRANT\b/i,
    /\bREVOKE\b/i,
    /\bCOPY\s+(TO|FROM)\b/i,
    /\\copy\b/i,
    /\bINTO\s+(OUTFILE|DUMPFILE)\b/i,
];
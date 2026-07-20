-- Migration: seed the dashboard:revpro permission
-- Safe to run against fresh or existing databases (idempotent).
-- Run as: psql -h 127.0.0.1 -U rag_user -d rag_analytics -f migrate-revpro-permission.sql

INSERT INTO permissions (module, feature, description)
VALUES ('dashboard', 'revpro', 'RevPro-GL Reconciliation Dashboard')
ON CONFLICT (module, feature) DO NOTHING;

SELECT 'dashboard:revpro permission seeded successfully' AS status;

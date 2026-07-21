#!/bin/bash
# =============================================================================
# seed-admin-permissions.sh
#
# Seeds all permissions for the admin user in both MongoDB and PostgreSQL.
# Run this after fresh deployment or when permissions catalog changes.
#
# Usage:
#   ./scripts/seed-admin-permissions.sh              # Auto-detects Docker vs VM
#   MODE=vm ./scripts/seed-admin-permissions.sh      # Force VM mode (no Docker)
#   MODE=docker ./scripts/seed-admin-permissions.sh  # Force Docker mode
#
# Environment variables (override defaults):
#   MODE                 - "docker" or "vm" (auto-detected if not set)
#   ADMIN_EMAIL          - Admin user email (default: aj385009@ncratleos.com)
#   MONGO_DB             - MongoDB database name (default: ragfindb)
#   MONGO_USER           - MongoDB admin user (Docker only, default: admin)
#   MONGO_PASS           - MongoDB admin password (Docker only, default: password123)
#   MONGO_CONTAINER      - MongoDB Docker container name (default: rag-mongodb)
#   POSTGRES_USER        - Postgres user (default: rag_user)
#   POSTGRES_DB          - Postgres database name (default: rag_analytics)
#   POSTGRES_CONTAINER   - Postgres Docker container name (default: rag-postgres)
# =============================================================================

set -euo pipefail

# Defaults
ADMIN_EMAIL="${ADMIN_EMAIL:-aj385009@ncratleos.com}"
MONGO_DB="${MONGO_DB:-rag-db-local}"
MONGO_USER="${MONGO_USER:-admin}"
MONGO_PASS="${MONGO_PASS:-password123}"
MONGO_CONTAINER="${MONGO_CONTAINER:-rag-mongodb}"
POSTGRES_USER="${POSTGRES_USER:-rag_user}"
POSTGRES_DB="${POSTGRES_DB:-rag_analytics}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-rag-postgres}"

# Auto-detect mode: if Docker containers are running, use Docker; otherwise VM
if [ -z "${MODE:-}" ]; then
    if command -v docker &>/dev/null && docker ps --format '{{.Names}}' 2>/dev/null | grep -q "$MONGO_CONTAINER"; then
        MODE="docker"
    else
        MODE="vm"
    fi
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "================================================"
echo "  Admin Permission Seeder  (mode: $MODE)"
echo "================================================"
echo "Admin email:  $ADMIN_EMAIL"
echo ""

# -------------------------------------------------------
# Helpers: abstract Docker vs VM
# -------------------------------------------------------
run_psql() {
    if [ "$MODE" = "docker" ]; then
        docker exec -i "$POSTGRES_CONTAINER" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"
    else
        psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"
    fi
}

run_mongosh() {
    if [ "$MODE" = "docker" ]; then
        docker exec -i "$MONGO_CONTAINER" mongosh \
            --username "$MONGO_USER" --password "$MONGO_PASS" \
            --authenticationDatabase admin "$MONGO_DB" "$@"
    else
        mongosh "$MONGO_DB" "$@"
    fi
}

# -------------------------------------------------------
# Read all permissions from Postgres catalog
# -------------------------------------------------------
echo "[1/2] Reading permissions from Postgres catalog..."

PERMISSIONS_JSON=$(run_psql -t -A -c \
    "SELECT string_agg('\"' || module || ':' || feature || '\"', ', ') FROM permissions WHERE is_active = true;")

if [ -z "$PERMISSIONS_JSON" ]; then
    echo "ERROR: No permissions found in Postgres catalog. Was the seed data inserted?"
    exit 1
fi

echo "  Found permissions: [$PERMISSIONS_JSON]"
echo ""

# -------------------------------------------------------
# Update MongoDB user with all permissions
# -------------------------------------------------------
echo "[2/2] Updating MongoDB user ($ADMIN_EMAIL) with all permissions..."

RESULT=$(run_mongosh --eval "
db.users.updateOne(
  { email: '$ADMIN_EMAIL' },
  { \$set: { permissions: [$PERMISSIONS_JSON] } }
)
" 2>&1)

echo "$RESULT"

if echo "$RESULT" | grep -q '"matchedCount": 0'; then
    echo ""
    echo "⚠️  WARNING: No user found with email '$ADMIN_EMAIL'."
    echo "  Sign up first, then re-run this script."
    exit 1
fi

echo ""
echo "================================================"
echo "  ✅ Done! Log out and log back in to get"
echo "     your updated JWT with all permissions."
echo "================================================"

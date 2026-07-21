#!/bin/sh
# =============================================================================
# docker-entrypoint.sh
# Substitutes only the 4 known env vars into nginx.conf.template, leaving all
# nginx built-in variables ($remote_addr, $http_upgrade, etc.) untouched.
# =============================================================================
set -e

: "${BACKEND_UPSTREAM:?BACKEND_UPSTREAM env var is required}"
: "${FRONTEND_UPSTREAM:?FRONTEND_UPSTREAM env var is required}"
: "${BACKEND_HOST_HEADER:?BACKEND_HOST_HEADER env var is required}"
: "${FRONTEND_HOST_HEADER:?FRONTEND_HOST_HEADER env var is required}"

echo "[nginx-entrypoint] Substituting env vars into nginx config..."
envsubst '${BACKEND_UPSTREAM} ${FRONTEND_UPSTREAM} ${BACKEND_HOST_HEADER} ${FRONTEND_HOST_HEADER}' \
  < /nginx.conf.template \
  > /etc/nginx/conf.d/default.conf

echo "[nginx-entrypoint] Config written. Starting nginx..."
exec nginx -g 'daemon off;'

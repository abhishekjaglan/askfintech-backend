# =============================================================================
# Dockerfile — AFT Nginx Gateway for Azure Container Apps
# Builds a lightweight nginx reverse proxy that routes:
#   /api/     → Backend  (Node.js Express)
#   /api-docs → Backend  (Swagger)
#   /         → Frontend (Vite SPA via `serve`)
#
# Config is driven by env vars at runtime (no rebuild needed for new upstreams).
# Push to JFrog: ./scripts/push-to-jfrog.sh nginx
# =============================================================================

FROM nginx:1.27-alpine

# gettext provides envsubst
RUN apk add --no-cache gettext && \
    rm /etc/nginx/conf.d/default.conf

COPY nginx.conf.template /nginx.conf.template
COPY docker-entrypoint.sh /docker-entrypoint.sh

RUN chmod +x /docker-entrypoint.sh

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD wget -qO- http://localhost:80/nginx-health || exit 1

ENTRYPOINT ["/docker-entrypoint.sh"]

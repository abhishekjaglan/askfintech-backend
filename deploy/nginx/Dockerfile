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
COPY ./nginx.aca.conf /etc/nginx/templates/default.conf.template

ENV BACKEND_UPSTREAM=127.0.0.1:3001
ENV FRONTEND_UPSTREAM=127.0.0.1:4173
ENV BACKEND_HOST_HEADER=127.0.0.1
ENV FRONTEND_HOST_HEADER=127.0.0.1

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/nginx-health > /dev/null || exit 1
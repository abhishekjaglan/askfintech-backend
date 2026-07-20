# ====================================
# Multi-Stage Dockerfile for Azure Container Apps
# Optimized for Node.js TypeScript Application
# Backend RAG Service with MongoDB (VM) Support
# MCP servers: confluence, github, memory, rag, text2sql
# ====================================

# Stage 1: Build Stage
FROM node:20-alpine AS builder

# Inject Zscaler cert into system trust store BEFORE any network call
COPY Zscaler_Root_CA.crt /usr/local/share/ca-certificates/Zscaler_Root_CA.crt
RUN cat /usr/local/share/ca-certificates/Zscaler_Root_CA.crt >> /etc/ssl/certs/ca-certificates.crt
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt
ENV NPM_CONFIG_FETCH_RETRIES=5 \
    NPM_CONFIG_FETCH_RETRY_FACTOR=2 \
    NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000 \
    NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000 \
    NPM_CONFIG_FETCH_TIMEOUT=900000 \
    NPM_CONFIG_MAXSOCKETS=1 \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_FUND=false

WORKDIR /app

# Install main app dependencies
COPY package*.json ./
COPY tsconfig.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline

# Copy all source
COPY src ./src

# Build main app
RUN npm run build

# ---- Build each MCP server independently ----

WORKDIR /app/src/mcp/confluence
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline && npm run build

WORKDIR /app/src/mcp/github
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline && npm run build

WORKDIR /app/src/mcp/memory
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline && npm run build

WORKDIR /app/src/mcp/rag
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline && npm run build

WORKDIR /app/src/mcp/text2sql
RUN --mount=type=cache,target=/root/.npm npm ci --prefer-offline && npm run build

# ====================================
# Stage 2: Production Stage
FROM node:20-alpine AS production

# Inject Zscaler cert BEFORE any apk/npm network call
COPY Zscaler_Root_CA.crt /usr/local/share/ca-certificates/Zscaler_Root_CA.crt
RUN cat /usr/local/share/ca-certificates/Zscaler_Root_CA.crt >> /etc/ssl/certs/ca-certificates.crt

RUN apk add --no-cache curl dumb-init

WORKDIR /app

RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

# Install main app production dependencies
COPY package*.json ./
ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt
ENV NPM_CONFIG_FETCH_RETRIES=5 \
    NPM_CONFIG_FETCH_RETRY_FACTOR=2 \
    NPM_CONFIG_FETCH_RETRY_MINTIMEOUT=20000 \
    NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000 \
    NPM_CONFIG_FETCH_TIMEOUT=900000 \
    NPM_CONFIG_MAXSOCKETS=1 \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_FUND=false
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --prefer-offline

# Copy built main app
COPY --from=builder /app/build ./build

# Copy each MCP server with its built output and production node_modules
COPY --from=builder /app/src/mcp/confluence/build ./src/mcp/confluence/build
COPY --from=builder /app/src/mcp/confluence/node_modules ./src/mcp/confluence/node_modules
COPY --from=builder /app/src/mcp/confluence/package.json ./src/mcp/confluence/package.json

COPY --from=builder /app/src/mcp/github/build ./src/mcp/github/build
COPY --from=builder /app/src/mcp/github/node_modules ./src/mcp/github/node_modules
COPY --from=builder /app/src/mcp/github/package.json ./src/mcp/github/package.json

COPY --from=builder /app/src/mcp/memory/build ./src/mcp/memory/build
COPY --from=builder /app/src/mcp/memory/node_modules ./src/mcp/memory/node_modules
COPY --from=builder /app/src/mcp/memory/package.json ./src/mcp/memory/package.json

COPY --from=builder /app/src/mcp/rag/build ./src/mcp/rag/build
COPY --from=builder /app/src/mcp/rag/node_modules ./src/mcp/rag/node_modules
COPY --from=builder /app/src/mcp/rag/package.json ./src/mcp/rag/package.json

COPY --from=builder /app/src/mcp/text2sql/build ./src/mcp/text2sql/build
COPY --from=builder /app/src/mcp/text2sql/node_modules ./src/mcp/text2sql/node_modules
COPY --from=builder /app/src/mcp/text2sql/package.json ./src/mcp/text2sql/package.json

RUN mkdir -p /app/logs && chown -R nodejs:nodejs /app

USER nodejs

# ====================================
# Environment Variables for Azure Container Apps
# ====================================
# PORT: Azure Container Apps uses this to route traffic (default 80)
# NODE_ENV: Set to 'production' for production deployments
#
# MongoDB on VM connection example:
# MONGO_DB_PROD_CONNECTION_STRING=mongodb://username:password@<VM_PRIVATE_IP>:27017/?authSource=admin
# MONGO_DB_PROD_NAME=rag-db-prod
# ====================================

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:${PORT:-3001}/api/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "build/index.js"]

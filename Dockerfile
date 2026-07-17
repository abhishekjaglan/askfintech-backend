# ====================================
# Multi-Stage Dockerfile for Azure Container Apps
# Optimized for Node.js TypeScript Application
# Backend RAG Service with MongoDB (VM) Support
# ====================================

# Stage 1: Build Stage
FROM node:20-alpine AS builder

# Set working directory
WORKDIR /app

# Copy package files first for better layer caching
COPY package*.json ./
COPY tsconfig.json ./

# Install all dependencies (including dev dependencies for TypeScript compilation)
RUN npm ci

# Copy source code
COPY src ./src

# Build TypeScript code
RUN npm run build

# Build MCP server if it has its own package.json
WORKDIR /app/src/mcp
COPY src/mcp/package*.json ./
RUN if [ -f package.json ]; then npm ci && npm run build 2>/dev/null || true; fi

# ====================================
# Stage 2: Production Stage
FROM node:20-alpine AS production

# Install curl for health checks (useful for Azure Container Apps)
RUN apk add --no-cache curl dumb-init

# Set working directory
WORKDIR /app

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001

# Copy package files
COPY package*.json ./

# Install only production dependencies
RUN npm ci --omit=dev && \
    npm cache clean --force

# Copy built application from builder stage
COPY --from=builder /app/build ./build

# Copy MCP server (runtime dependency for the application)
# The MCP server needs both source and built files
COPY --from=builder /app/src/mcp ./src/mcp

# Create logs directory
RUN mkdir -p /app/logs && chown -R nodejs:nodejs /app/logs

# Change ownership to non-root user
RUN chown -R nodejs:nodejs /app

# Switch to non-root user
USER nodejs

# ====================================
# Environment Variables for Azure Container Apps
# ====================================
# PORT: Azure Container Apps uses this to route traffic (default 80)
# NODE_ENV: Set to 'production' for production deployments
# 
# MongoDB on VM connection example:
# COSMOS_DB_PROD_CONNECTION_STRING=mongodb://username:password@<VM_PRIVATE_IP>:27017/?authSource=admin
# COSMOS_DB_PROD_NAME=rag-db-prod
# ====================================

# Default environment variables
ENV PORT=3001 \
    NODE_ENV=production \
    NODE_OPTIONS="--max-old-space-size=512"

# Expose port (Azure Container Apps will use the PORT env var)
EXPOSE 3001

# Health check for Azure Container Apps
# Azure Container Apps has its own health probes, but this provides container-level health
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:${PORT:-3001}/api/health || exit 1

# Use dumb-init to handle signals properly (important for graceful shutdown)
ENTRYPOINT ["dumb-init", "--"]

# Start application
CMD ["node", "build/index.js"]

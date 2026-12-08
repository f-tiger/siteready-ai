# Multi-stage container build for @siteready/mcp-server (stdio JSON-RPC 2.0).
# Enables Glama, Smithery, and local Docker MCP hosts to inspect and execute
# SiteReady AI's stateless SSRF-guarded WCAG 2.2 AA & Nov 2026 llms.txt v2.1 tools.
FROM node:22-alpine AS builder

RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core-audit/package.json packages/core-audit/tsconfig.json ./packages/core-audit/
COPY packages/mcp-server/package.json packages/mcp-server/tsconfig.json ./packages/mcp-server/

RUN pnpm install --frozen-lockfile --filter @siteready/core-audit --filter @siteready/mcp-server

COPY packages/core-audit/src ./packages/core-audit/src
COPY packages/mcp-server/src ./packages/mcp-server/src

RUN pnpm --filter @siteready/core-audit build && pnpm --filter @siteready/mcp-server build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/core-audit/package.json ./packages/core-audit/
COPY --from=builder /app/packages/core-audit/dist ./packages/core-audit/dist
COPY --from=builder /app/packages/core-audit/node_modules ./packages/core-audit/node_modules
COPY --from=builder /app/packages/mcp-server/package.json ./packages/mcp-server/
COPY --from=builder /app/packages/mcp-server/dist ./packages/mcp-server/dist
COPY --from=builder /app/packages/mcp-server/node_modules ./packages/mcp-server/node_modules

ENTRYPOINT ["node", "packages/mcp-server/dist/index.js"]

ARG NODE_IMAGE=node:24-alpine

# --- Stage 1: Base runtime with pnpm (match package.json without corepack fetch) ---
FROM ${NODE_IMAGE} AS base
WORKDIR /app
ARG NPM_REGISTRY=
ENV npm_config_manage_package_manager_versions=false
RUN if [ -n "$NPM_REGISTRY" ]; then \
      npm config set registry "$NPM_REGISTRY"; \
    fi && npm install -g pnpm@11.19.0 && \
    if [ -n "$NPM_REGISTRY" ]; then \
      pnpm config set registry "$NPM_REGISTRY"; \
    fi

# Copy only manifests needed for root backend workspace resolution.
# Using --filter . keeps Expo / React Native / Playwright out of the server image.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY apps/mobile/package.json ./apps/mobile/package.json
COPY apps/worker/package.json ./apps/worker/package.json

# --- Stage 2: Install root deps (including TypeScript) and compile backend ---
FROM base AS build
RUN pnpm install --frozen-lockfile --filter .
COPY tsconfig.json tsconfig.build.json ./
COPY packages ./packages
COPY apps/server ./apps/server
RUN pnpm build:server

# --- Stage 3: Clean production-only dependencies for the backend ---
FROM base AS prod-deps
RUN pnpm install --prod --frozen-lockfile --filter .

# --- Stage 4: Lean production API + in-process task worker image ---
FROM ${NODE_IMAGE} AS api
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data

COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./package.json

# Default non-root user; docker-compose.yml can override with host APP_UID:APP_GID
# so bind-mounted data folders (e.g. /home-nv1/2024ldk/openfuse-data) stay writable.
RUN mkdir -p /data && chown node:node /data
USER node

EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/apps/server/src/index.js"]

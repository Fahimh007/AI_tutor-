# syntax=docker/dockerfile:1
# AI Tutor backend image (Express API + inline ingestion worker).
# Build context is the repository root.

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

# Install dependencies against the lockfile (workspaces: shared, backend, frontend).
# `.npmrc` sets legacy-peer-deps=true and is required for a reproducible install.
COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci

# Build the shared contracts package, then the backend.
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY backend backend
RUN npm run build -w @ai-tutor/shared && npm run build -w backend \
    && npm prune --omit=dev

# ------------------------------- runtime image -------------------------------
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=5000 \
    UPLOAD_DIR=/data/uploads

# Run as the unprivileged "node" user that ships with the official image.
# Keep the workspace layout so the @ai-tutor/shared symlink in node_modules stays valid.
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --from=build --chown=node:node /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build --chown=node:node /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=node:node /app/backend/package.json ./backend/package.json
COPY --from=build --chown=node:node /app/backend/dist ./backend/dist

RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 5000

# Migrations are idempotent, so running them on container start keeps deployments simple.
# Set RUN_MIGRATIONS_ON_START=false if you apply migrations from a release job instead.
CMD ["sh", "-c", "if [ \"$RUN_MIGRATIONS_ON_START\" != \"false\" ]; then node backend/dist/db/migrate-cli.js; fi; exec node backend/dist/server.js"]

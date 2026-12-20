# syntax=docker/dockerfile:1
# AI Tutor frontend image: static Vite build served by nginx with an SSE-safe /api proxy.
# Build context is the repository root.

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

COPY package.json package-lock.json .npmrc ./
COPY packages/shared/package.json packages/shared/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci

COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY frontend frontend
# Same-origin API calls by default: nginx proxies /api to the backend service.
ARG VITE_API_BASE_URL=""
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build -w @ai-tutor/shared && npm run build -w frontend

# ------------------------------- runtime image -------------------------------
FROM nginx:1.27-alpine AS runtime
ENV BACKEND_URL=http://backend:5000
COPY infrastructure/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/frontend/dist /usr/share/nginx/html
EXPOSE 8080
# The stock nginx entrypoint runs envsubst over /etc/nginx/templates/*.template into /etc/nginx/conf.d/.

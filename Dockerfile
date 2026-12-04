# syntax=docker/dockerfile:1
# Gateway image: builds the PWA in web/, then runs the API and serves the
# built app from the same origin. See PLAN.md §1 and §1b.

FROM node:26-alpine AS web
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
# vite.config.js reads the app version from the root package.json.
COPY package.json /build/package.json
# The in-app Help dialog bundles the root README (web/src/help.js).
COPY README.md /build/README.md
RUN npm run build

FROM node:26-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src/ ./src/
# The dev simulator (compose.dev.yaml) reuses this image with another command.
COPY sim/ ./sim/
# npm run vapid:generate, runnable in the container: node scripts/vapid-generate.js
COPY scripts/ ./scripts/
COPY --from=web /build/web/dist ./public

# Container-side defaults; compose.yaml pins these so a bare-Node .env can't
# leak in through env_file.
ENV APIPORT=3003 HOST=0.0.0.0 WEB_ROOT=/app/public DB_PATH=/data/gateway
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3003
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${APIPORT}/health" >/dev/null || exit 1
CMD ["node", "src/index.js"]

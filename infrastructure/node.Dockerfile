# syntax=docker/dockerfile:1.7
# Multi-stage image for the Next.js web app (target: web) and the collector (target: collector).
FROM node:24-alpine AS base
RUN npm install -g pnpm@12.29.0 && apk add --no-cache tini
WORKDIR /app
ENV PNPM_HOME=/pnpm NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/database/package.json packages/database/
COPY packages/platform-adapters/package.json packages/platform-adapters/
COPY packages/shared-types/package.json packages/shared-types/
COPY services/collector/package.json services/collector/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm --filter @chosview/web build

# ---------------------------------------------------------------- web
FROM node:24-alpine AS web
RUN apk add --no-cache tini
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000 CHOSVIEW_ROOT=/app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/packages/database/migrations ./packages/database/migrations
COPY --from=build --chown=node:node /app/research/endpoints.json ./research/endpoints.json
COPY --from=build --chown=node:node /app/research/validation ./research/validation
USER node
EXPOSE 3000
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "apps/web/server.js"]

# ---------------------------------------------------------------- collector
FROM deps AS collector
COPY packages ./packages
COPY services/collector ./services/collector
COPY research/endpoints.json ./research/endpoints.json
ENV NODE_ENV=production CHOSVIEW_ROOT=/app
RUN mkdir -p /archive && chown node:node /archive
USER node
EXPOSE 8081
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--import", "tsx", "services/collector/src/index.ts"]

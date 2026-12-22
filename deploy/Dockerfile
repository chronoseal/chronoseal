# Images for a single-server deployment: one for the API, worker and database migrations,
# one for the website. Built on the server by deploy/compose.yaml.
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /repo

FROM base AS services-build
COPY . .
RUN pnpm install --frozen-lockfile --filter "@chronoseal/api..." --filter "@chronoseal/worker..." --filter "@chronoseal/db..." \
 && pnpm turbo run build --filter=@chronoseal/api --filter=@chronoseal/worker --filter=@chronoseal/db

FROM base AS services
ENV NODE_ENV=production
COPY --from=services-build --chown=node:node /repo /repo
RUN mkdir -p /data/assets && chown node:node /data/assets
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM base AS web-build
# NEXT_PUBLIC_ values are built into the pages, so they are build arguments.
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_RPC_URL
ARG NEXT_PUBLIC_EXPLORER_URL
ARG NEXT_PUBLIC_PRIVY_APP_ID
ARG NEXT_PUBLIC_PRIVY_CLIENT_ID
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
ARG NEXT_PUBLIC_SEQUENCER_UPTIME_FEED
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ARG NEXT_PUBLIC_SECURITY_EMAIL
ARG NEXT_PUBLIC_X_HANDLE
ARG NEXT_PUBLIC_GITHUB_URL
ARG NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT
# Small servers build the website with the help of swap.
ENV NODE_OPTIONS=--max-old-space-size=2048
COPY . .
RUN pnpm install --frozen-lockfile --filter "@chronoseal/web..." \
 && pnpm turbo run build --filter=@chronoseal/web

FROM base AS web
ENV NODE_ENV=production
COPY --from=web-build --chown=node:node /repo /repo
USER node
WORKDIR /repo/apps/web
CMD ["node_modules/.bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]

ARG NODE_VERSION=24.10.0
ARG ALPINE_VERSION=3.22
ARG PNPM_VERSION=11.25.0
ARG NODE_BASE_IMAGE=node:24.10.0-alpine3.22

FROM ${NODE_BASE_IMAGE} AS base
RUN apk add --no-cache libc6-compat \
  && apk upgrade --no-cache libssl3 libcrypto3
ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    NEXT_TELEMETRY_DISABLED=1 \
    CI=true \
    HUSKY=0
RUN corepack enable && corepack prepare pnpm@${PNPM_VERSION} --activate
WORKDIR /app

FROM base AS builder
ARG SENTRY_RELEASE=
ARG SENTRY_ORG=
ARG SENTRY_PROJECT=
ARG NEXT_PUBLIC_SENTRY_DSN=
ARG SENTRY_DSN=
ENV SENTRY_RELEASE=$SENTRY_RELEASE \
    SENTRY_ORG=$SENTRY_ORG \
    SENTRY_PROJECT=$SENTRY_PROJECT \
    NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN \
    SENTRY_DSN=$SENTRY_DSN \
    NEXT_PUBLIC_SENTRY_RELEASE=$SENTRY_RELEASE
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY vitest.shared.ts vitest.config.ts vitest.int.config.ts ./
COPY apps ./apps
COPY packages ./packages
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts
RUN --mount=type=secret,id=SENTRY_AUTH_TOKEN \
    SENTRY_AUTH_TOKEN="$(cat /run/secrets/SENTRY_AUTH_TOKEN 2>/dev/null || true)" \
    pnpm turbo build --filter=@workspace/email-hub --filter=@workspace/worker
RUN pnpm --filter=@workspace/worker deploy --prod --legacy /out/worker \
    && printf '%s\n' "import './dist/index.js'" > /out/worker/index.js
RUN UI_SRC="$(node -p "require('path').dirname(require.resolve('@bull-board/ui/package.json',{paths:['/app/apps/email-hub']}))")" \
    && mkdir -p /out/bull-board-ui \
    && cp -aL "$UI_SRC"/. /out/bull-board-ui/

FROM node:${NODE_VERSION}-alpine${ALPINE_VERSION} AS runner
RUN apk add --no-cache libc6-compat \
  && apk upgrade --no-cache libssl3 libcrypto3 \
  && addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 --ingroup nodejs appuser \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app

ARG SENTRY_RELEASE=
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    SENTRY_RELEASE=$SENTRY_RELEASE

COPY --from=builder --chown=appuser:nodejs /app/apps/email-hub/.next/standalone ./
COPY --from=builder --chown=appuser:nodejs /app/apps/email-hub/.next/static ./apps/email-hub/.next/static
COPY --from=builder --chown=appuser:nodejs /app/apps/email-hub/public ./apps/email-hub/public
COPY --from=builder --chown=appuser:nodejs /out/worker ./apps/worker
COPY --from=builder --chown=appuser:nodejs /out/bull-board-ui ./node_modules/@bull-board/ui

USER root
# Next NFT often copies @workspace/emails and a partial @react-email/components tree
# without packages like @react-email/body. The Worker then resolves the broken copy
# under /app/node_modules/.pnpm. Remove those, then link emails to the worker deploy
# tree which has the full pnpm dependency graph (T-174/T-179/T-180).
RUN mkdir -p /app/node_modules/@workspace /app/apps/email-hub/node_modules/@workspace \
  && EMAILS="$(readlink -f /app/apps/worker/node_modules/@workspace/emails)" \
  && test -f "$EMAILS/dist/render-worker.js" \
  && node -e "const r=require('module').createRequire(process.argv[1]);for(const m of ['react','react-dom','@react-email/components','@react-email/render','@react-email/body'])r.resolve(m)" "$EMAILS/dist/render-worker.js" \
  && rm -rf /app/node_modules/@workspace/emails \
            /app/apps/email-hub/node_modules/@workspace/emails \
            /app/node_modules/@react-email \
            /app/apps/email-hub/node_modules/@react-email \
  && rm -rf /app/node_modules/.pnpm/@react-email+* \
            /app/apps/email-hub/node_modules/.pnpm/@react-email+* \
  && ln -sfn "$EMAILS" /app/node_modules/@workspace/emails \
  && ln -sfn "$EMAILS" /app/apps/email-hub/node_modules/@workspace/emails \
  && chown -h appuser:nodejs /app/node_modules/@workspace/emails /app/apps/email-hub/node_modules/@workspace/emails \
  && chown appuser:nodejs /app/node_modules/@workspace /app/apps/email-hub/node_modules /app/apps/email-hub/node_modules/@workspace
USER appuser
EXPOSE 3000


CMD ["node", "apps/email-hub/server.js"]

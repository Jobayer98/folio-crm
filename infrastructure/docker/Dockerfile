# syntax=docker/dockerfile:1.7
# Folio images: multi-stage, pinned base digest, non-root runtime, no build tools or sources at
# runtime. Build from the repository root:
#   docker build -f infrastructure/docker/Dockerfile --target server -t folio-server:<sha> .
#   docker build -f infrastructure/docker/Dockerfile --target web    -t folio-web:<sha> .
#   docker build -f infrastructure/docker/Dockerfile --target admin  -t folio-admin:<sha> .
# `server` runs the API (default), the worker (`node apps/worker/dist/main.js`), the migration job
# (`node packages/database/dist/migrate.js`) and operator commands (`node apps/api/dist/auth/operator-command.js ...`), so the
# single small server keeps one copy of the shared dependencies.
ARG NODE_IMAGE=node:22.15.0-alpine@sha256:ad1aedbcc1b0575074a91ac146d6956476c1f9985994810e4ee02efd932a68fd

FROM ${NODE_IMAGE} AS base
ENV CI=true PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN npm install --global pnpm@12.14.0 && npm cache clean --force
WORKDIR /repo

# Manifests only, so dependency layers are reused until a manifest or the lockfile changes.
FROM base AS manifests
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/worker/package.json apps/worker/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
COPY packages/events/package.json packages/events/

FROM manifests AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN NEXT_OUTPUT=standalone pnpm build

FROM manifests AS prod-deps
RUN pnpm install --frozen-lockfile --prod --filter "@folio/api..." --filter "@folio/worker..."

# Runtime base: current Alpine security fixes, and no package managers (npm, npx, Corepack, Yarn), which the
# runtime never uses and which carry their own vulnerable dependencies (flagged by the image scan).
FROM ${NODE_IMAGE} AS runtime
RUN apk upgrade --no-cache   && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn*      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Chinese, Japanese and Korean for PDFs: only the two weights they use, of the many the package has.
FROM ${NODE_IMAGE} AS cjk-fonts
RUN apk add --no-cache font-noto-cjk \
  && mkdir /fonts \
  && cp /usr/share/fonts/noto/NotoSansCJK-Regular.ttc /usr/share/fonts/noto/NotoSansCJK-Bold.ttc /fonts/

FROM runtime AS server
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=3001
WORKDIR /app
# Manifests and production node_modules only (no sources), then the compiled output.
COPY --from=prod-deps /repo ./
COPY --from=build /repo/apps/api/dist apps/api/dist
COPY --from=build /repo/apps/api/fonts apps/api/fonts
COPY --from=cjk-fonts /fonts apps/api/fonts
COPY --from=build /repo/apps/worker/dist apps/worker/dist
COPY --from=build /repo/packages/config/dist packages/config/dist
COPY --from=build /repo/packages/contracts/dist packages/contracts/dist
COPY --from=build /repo/packages/database/dist packages/database/dist
COPY --from=build /repo/packages/database/migrations packages/database/migrations
COPY --from=build /repo/packages/database/billing-plans.sample.json packages/database/
# The blob store (BLOB_DIR) and the folder of the erasure file (ERASURE_LEDGER_FILE), owned by the runtime user so that a
# fresh volume starts writable.
RUN mkdir -p /data/blobs /data/erasures && chown node:node /data/blobs /data/erasures && chmod 700 /data/blobs /data/erasures
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/api/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/api/dist/main.js"]

FROM runtime AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static apps/web/.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]

FROM runtime AS admin
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3003 NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build /repo/apps/admin/.next/standalone ./
COPY --from=build /repo/apps/admin/.next/static apps/admin/.next/static
USER node
EXPOSE 3003
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3003/login').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "apps/admin/server.js"]

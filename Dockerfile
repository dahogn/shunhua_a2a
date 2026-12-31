FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS connector
WORKDIR /workspace/connector
COPY connector/go.mod connector/go.sum ./
RUN go mod download
COPY connector ./
COPY apps/licenses/Apache-2.0.txt ../apps/licenses/
RUN --mount=type=cache,target=/root/.cache/go-build go run ./pack -web

FROM node:24-alpine AS base
WORKDIR /workspace
COPY --chmod=644 package.json pnpm-workspace.yaml pnpm-lock.yaml ./
RUN npm install --global "$(node -p 'require("./package.json").packageManager')" --no-audit
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY packages/a2a/package.json packages/a2a/

FROM base AS server
RUN --mount=type=cache,id=shunhua-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY tsconfig.base.json ./
# 宿主机可能用 umask 077 解压源码。保留 root 所有权，允许 node 读取并进入目录。
COPY --chmod=u=rwX,go=rX apps/api apps/api
COPY --chmod=u=rwX,go=rX packages packages
RUN pnpm --filter @shunhua/api generate && pnpm -r build
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM server AS starter
COPY --chmod=644 apps/web/public/starter/agent.mjs starter.mjs
CMD ["node", "starter.mjs"]

FROM base AS workspace
COPY apps/docs/package.json apps/docs/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=shunhua-pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store
COPY tsconfig.base.json ./
COPY --chmod=u=rwX,go=rX apps apps
COPY --chmod=u=rwX,go=rX docs docs
COPY --chmod=u=rwX,go=rX packages packages
ARG BETTER_AUTH_URL
RUN pnpm build
COPY --chmod=u=rwX,go=rX --from=connector /workspace/apps/web/public/downloads/connector ./apps/web/dist/downloads/connector
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM caddy:2-alpine AS console
COPY --chmod=644 deploy/Console.Caddyfile /etc/caddy/Caddyfile
COPY --from=workspace /workspace/apps/web/dist /srv/web
COPY --from=workspace /workspace/apps/docs/dist /srv/

FROM workspace AS development

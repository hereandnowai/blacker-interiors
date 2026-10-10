# syntax=docker/dockerfile:1.7
# One Dockerfile, three targets: api, worker, web. Build context is the repository root:
#   docker build -f infra/docker/Dockerfile --target api -t designos-api .
# API and worker run TypeScript sources with tsx (the shared workspace packages are TypeScript); the web app is a
# Next.js standalone build. Production dependencies only; no dev tooling in any final image.
ARG NODE_VERSION=24.21.0

FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* \
 && npm install -g pnpm@12.9.1
WORKDIR /repo

# ---- production dependencies for the services (workspace subset only) ----
FROM base AS services-deps
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm/store --filter "@designos/api..." --filter "@designos/worker..."

# ---- web build ----
FROM base AS web-build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --store-dir /pnpm/store --filter "@designos/web..."
# The build needs no environment: configuration is read at runtime, never baked into the image.
RUN pnpm --filter @designos/web build

# ---- api ----
FROM node:${NODE_VERSION}-bookworm-slim AS api
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY --from=services-deps /repo/node_modules ./node_modules
COPY --from=services-deps /repo/packages ./packages
COPY --from=services-deps /repo/apps/api ./apps/api
COPY --from=services-deps /repo/package.json /repo/pnpm-workspace.yaml /repo/tsconfig.base.json ./
COPY config ./config
USER node
WORKDIR /repo/apps/api
EXPOSE 3001
CMD ["node", "--import", "tsx", "src/main.ts"]

# ---- worker ----
FROM node:${NODE_VERSION}-bookworm-slim AS worker
# The browser that prints PDFs (ADR-0003) lives outside any home directory, where the unprivileged user can read
# it. The worker runs on a read-only file system with only /tmp to write to, so the browser's own files go there.
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright HOME=/tmp XDG_CACHE_HOME=/tmp/.cache XDG_CONFIG_HOME=/tmp/.config
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo
COPY --from=services-deps /repo/node_modules ./node_modules
COPY --from=services-deps /repo/packages ./packages
COPY --from=services-deps /repo/apps/worker ./apps/worker
COPY --from=services-deps /repo/package.json /repo/pnpm-workspace.yaml /repo/tsconfig.base.json ./
COPY config ./config
# Chromium's headless shell, in the build Playwright is pinned to, with the system libraries it needs. No other
# browser is installed. Fonts come with each document, so no font packages are needed.
RUN cd apps/worker \
 && node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* /tmp/* \
 && chmod -R a+rX /ms-playwright
USER node
WORKDIR /repo/apps/worker
CMD ["node", "--import", "tsx", "src/main.ts"]

# ---- render ----
# The worker's own code with Blender beside it (ADR-0013). Blender is the Blender Foundation's release, unmodified,
# at a pinned version whose checksum is the one published beside the archive; our code starts it as a separate
# program. This container takes the `render` queue only. x86-64 only: Node A renders, Node B does not.
FROM worker AS render
ARG BLENDER_VERSION=5.2.2
ARG BLENDER_SERIES=5.2
ARG BLENDER_SHA256=84098912789dc450e95697c4184fb8a90acbe5111c2ba4aede3fecb57806a168
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl xz-utils \
      libx11-6 libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libice6 libgl1 libegl1 libgomp1 \
 && curl -fsSL -o /tmp/blender.tar.xz \
      "https://download.blender.org/release/Blender${BLENDER_SERIES}/blender-${BLENDER_VERSION}-linux-x64.tar.xz" \
 && echo "${BLENDER_SHA256}  /tmp/blender.tar.xz" | sha256sum -c - \
 && mkdir -p /opt/blender \
 && tar -xJf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 \
 && apt-get purge -y curl xz-utils && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/* /tmp/*
ENV BLENDER_BIN=/opt/blender/blender RENDER_PROVIDER=blender WORKER_QUEUES=render
USER node
WORKDIR /repo/apps/worker
CMD ["node", "--import", "tsx", "src/main.ts"]

# ---- web ----
FROM node:${NODE_VERSION}-bookworm-slim AS web
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo
COPY --from=web-build /repo/apps/web/.next/standalone ./
COPY --from=web-build /repo/apps/web/.next/static ./apps/web/.next/static
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

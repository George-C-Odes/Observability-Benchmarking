# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
ARG IMAGE_DEPS=node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f
ARG IMAGE_RUNTIME=node:26.15.1-alpine3.24@sha256:dd6f241b9c59c6b93629e3b597f4581a834bce342b9834a68cd6cb264abe113f
ARG NPM_VERSION=12.2.3
#ARG IMAGE_DEPS=node:26.15.1-bookworm-slim
#ARG IMAGE_RUNTIME=node:26.15.1-bookworm-slim

# ------------ DEPS STAGE -----------------------
# Installs ALL dependencies (prod + dev) for build & test.
FROM ${IMAGE_DEPS} AS deps
ARG NPM_VERSION
WORKDIR /app

# Pin npm before any install step so the container build matches packageManager.
RUN npm install --ignore-scripts -g npm@${NPM_VERSION}

# Copy only package manifests first for maximum layer-cache reuse.
# This layer is invalidated ONLY when dependencies change.
COPY package.json package-lock.json ./

# Lifecycle scripts are unnecessary: the only install hook is macOS-only fsevents.
# --prefer-offline:  use cached tarballs when available
# --no-audit/--fund: skip non-essential network calls
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
  npm ci --ignore-scripts --prefer-offline --no-audit --fund=false

# ------------ QUALITY GATE STAGE ----------------
# Runs formatting, lint, typecheck, and tests. Gated: build won't proceed if this fails.
# Enforced quality gate: the builder stage depends on this and cannot skip it.
FROM deps AS quality
COPY --link . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV PATH=/app/node_modules/.bin:$PATH

# Run the module-owned quality scripts in the same order as CI.
# Worker settings live in the shared Vitest configs.
# A sentinel file is written on success so the builder stage can depend on it.
RUN npm run format:check && \
    npm run lint && \
    npm run typecheck && \
    npm run test:coverage:node && \
    npm run test:coverage:dom && \
    npm run test:coverage:check && \
    touch /tmp/.quality-ok

# ------------ BUILD STAGE -----------------------
# Produces the Next.js standalone output.
# The COPY from quality creates a build-graph dependency edge so BuildKit
# gates completion of the builder and every final runtime image.
# Compilation can run in parallel and stay cached after test-only edits.
FROM deps AS builder

# Copy config files first (changes rarely → good cache hit rate)
COPY --link package.json next.config.ts proxy.ts tsconfig.json ./

# Source (changes often → only this layer + build invalidated).
COPY --link app ./app
COPY --link lib ./lib
COPY --link public ./public

# Test files live under __tests__/ (not COPY'd here), so no cleanup needed.

ENV NEXT_TELEMETRY_DISABLED=1
ENV PATH=/app/node_modules/.bin:$PATH
# Give Next.js more heap headroom on 16-core builders
ENV NODE_OPTIONS="--max-old-space-size=4096"

# Coverage already passed in the quality stage. Invoke Next directly here; the
# local npm build lifecycle also collects coverage and requires the test sources.
# Cache both the Next.js incremental build cache and the webpack cache
RUN --mount=type=cache,target=/app/.next/cache \
  ./node_modules/.bin/next build

# Mandatory gate: the builder cannot complete until quality succeeds.
COPY --from=quality /tmp/.quality-ok /tmp/.quality-ok

# ------------ RUNTIME STAGE ---------------------
FROM ${IMAGE_RUNTIME} AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3001
ENV HOSTNAME=0.0.0.0
ENV NEXT_TELEMETRY_DISABLED=1
EXPOSE 3001

# Create a dedicated non-root user with a fixed UID/GID (Alpine uses addgroup/adduser)
RUN addgroup -g 1001 -S nodejs && adduser -S -D -H -u 1001 -G nodejs nodejs

## Create a dedicated non-root user with a fixed UID/GID (bookworm - plays well with Kubernetes etc.)
#RUN groupadd -g 1001 nodejs && useradd -u 1001 -g nodejs -m nodejs

# Copy as the runtime user to avoid permission surprises
COPY --link --chown=1001:1001 --from=builder /app/public ./public
COPY --link --chown=1001:1001 --from=builder /app/.next/standalone ./
COPY --link --chown=1001:1001 --from=builder /app/.next/static ./.next/static

# Make common writable paths exist (supports running with read-only rootfs + tmpfs mounts)
RUN mkdir -p /app/.next/cache /tmp && chown nodejs:nodejs /app /app/.next /app/.next/cache /tmp

# The nodejs account created above, by number so a runtime can verify it is not root.
USER 1001:1001

HEALTHCHECK --interval=30s --timeout=3s --start-period=60s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "server.js"]

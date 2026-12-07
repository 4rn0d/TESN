# syntax=docker/dockerfile:1
# glibc (bookworm) base so better-sqlite3 can use a prebuilt binary. When none
# matches the image's Node version it compiles from source: the build tools are
# installed in this stage only, the final image just gets the compiled module.
FROM node:24-bookworm-slim AS deps
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-bookworm-slim AS build
WORKDIR /app
# release version or `git describe` (CI), with the build's channel (release,
# main, dev), branch and time: baked into the UI by next.config.ts
ARG TESN_VERSION
ARG TESN_CHANNEL
ARG TESN_BRANCH
ARG TESN_BUILT_AT
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS run
WORKDIR /app
ARG TESN_VERSION=dev
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    TESN_DB_PATH=/data/tesn.db \
    TESN_MIGRATIONS_DIR=/app/drizzle \
    TESN_VERSION=${TESN_VERSION}
# streamlink for the live-end watch (is a Twitch broadcast still on?), in its
# own venv: Debian's package lags behind Twitch's changes.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
 && python3 -m venv /opt/streamlink \
 && /opt/streamlink/bin/pip install --no-cache-dir streamlink \
 && ln -s /opt/streamlink/bin/streamlink /usr/local/bin/streamlink \
 && rm -rf /var/lib/apt/lists/* \
 && streamlink --version
RUN mkdir -p /data && chown node:node /data \
 && command -v setpriv >/dev/null
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/drizzle ./drizzle
# served from the ErsatzTV page, to copy into ErsatzTV's scripts folder
COPY --from=build --chown=node:node /app/renderer ./renderer
# Runs as root only long enough to chown /data, then drops to PUID:PGID
# (default 1000:1000 = node). The app itself never runs as root.
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]

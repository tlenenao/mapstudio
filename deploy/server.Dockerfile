FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS node

FROM node AS pnpm
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The version comes from package.json, which the rule cannot see.
# hadolint ignore=DL3016
RUN npm install --prefix /opt/pnpm --ignore-scripts "$(node -p 'require("./package.json").packageManager')"

FROM pnpm AS app
# `included` puts the SDK of the maps in the image. Never published as long as its rights are not settled: ADR-74.
ARG MAP_RESOURCES=absent
# What .dockerignore lets through.
COPY packages packages
COPY scripts/sdk-assets.mjs scripts/
# Without the package of the maps, the SDK is not even downloaded.
RUN if [ "$MAP_RESOURCES" != included ]; then rm -r packages/map; fi \
  && /opt/pnpm/node_modules/.bin/pnpm install --frozen-lockfile --filter "@mapstudio/app..." \
  && /opt/pnpm/node_modules/.bin/pnpm --filter @mapstudio/app exec vite build

FROM pnpm AS licenses
ARG MAP_RESOURCES=absent
COPY packages packages
COPY scripts/licenses.mjs scripts/
# What the project adds: npm packages, fonts, data and Ghostscript. The base images keep their own notices.
RUN if [ "$MAP_RESOURCES" != included ]; then rm -r packages/map; fi \
  && /opt/pnpm/node_modules/.bin/pnpm install --frozen-lockfile --prod \
  && PATH="/opt/pnpm/node_modules/.bin:$PATH" node scripts/licenses.mjs > /licenses.txt

FROM pnpm AS dependencies
COPY packages/core/package.json packages/core/
COPY packages/data/package.json packages/data/
COPY packages/server/package.json packages/server/
RUN /opt/pnpm/node_modules/.bin/pnpm install --frozen-lockfile --prod --filter "@mapstudio/server..."

FROM node
ARG MAP_RESOURCES=absent
# Read by scripts/publish-images.mjs.
LABEL mapstudio.map-resources=$MAP_RESOURCES
ENV NODE_ENV=production APP_DIR=/app/packages/app/dist
COPY --from=dependencies /app /app
COPY --from=app /app/packages/app/dist /app/packages/app/dist
COPY --from=licenses /licenses.txt /usr/share/doc/mapstudio/licenses.txt
WORKDIR /app/packages/server
COPY packages/core/src ../core/src
COPY packages/data/src ../data/src
COPY packages/server/src src
# node
USER 1000:1000
CMD ["node", "src/main.ts"]

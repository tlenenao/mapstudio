# Chooses a stage below: glyphs-absent or glyphs-included.
ARG MAP_RESOURCES=absent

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

# The characters of the labels of maps, which serve nothing else: without the maps, Docker skips this stage and does not
# download its image. The fonts and their licence are those that scripts/glyphs.mjs checks again.
FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199 AS glyphs
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=pnpm /opt/pnpm /opt/pnpm
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN /opt/pnpm/node_modules/.bin/pnpm install --frozen-lockfile --filter mapstudio
ADD --chmod=644 --checksum=sha256:f2095b08bed08b23a6fe26112fcd679a2bee3f002eef077eb05d215ed1051bd8 https://raw.githubusercontent.com/notofonts/notofonts.github.io/7a35fe3411ec512a8a0ed9f9e7ace74a24ea3444/fonts/LICENSE /fonts/
ADD --chmod=644 --checksum=sha256:f3961a9cde016d41a4879aecda1474d3a36d6bf54fa0e4643de029cc2248b0e8 https://raw.githubusercontent.com/notofonts/notofonts.github.io/7a35fe3411ec512a8a0ed9f9e7ace74a24ea3444/fonts/NotoSans/unhinted/ttf/NotoSans-Regular.ttf /fonts/
ADD --chmod=644 --checksum=sha256:87cb2d84472a7d66da659ee47b6cdb9552326e8c128245231f191b6ac72529d9 https://raw.githubusercontent.com/notofonts/notofonts.github.io/7a35fe3411ec512a8a0ed9f9e7ace74a24ea3444/fonts/NotoSans/unhinted/ttf/NotoSans-Bold.ttf /fonts/
COPY scripts/glyphs.mjs scripts/
COPY scripts/glyphs scripts/glyphs
RUN node scripts/glyphs.mjs --font /fonts/NotoSans-Regular.ttf --license /fonts/LICENSE --name noto-sans-regular --out /out/glyphs \
  && node scripts/glyphs.mjs --font /fonts/NotoSans-Bold.ttf --license /fonts/LICENSE --name noto-sans-bold --out /out/glyphs

FROM node AS glyphs-absent
RUN mkdir /out

FROM node AS glyphs-included
COPY --from=glyphs /out /out

FROM glyphs-${MAP_RESOURCES} AS chosen-glyphs

FROM node
ARG MAP_RESOURCES=absent
# Read by scripts/publish-images.mjs.
LABEL mapstudio.map-resources=$MAP_RESOURCES
ENV NODE_ENV=production APP_DIR=/app/packages/app/dist
COPY --from=dependencies /app /app
COPY --from=app /app/packages/app/dist /app/packages/app/dist
# Served under /glyphs. Nothing without the maps.
COPY --from=chosen-glyphs /out /app/packages/app/dist
COPY --from=licenses /licenses.txt /usr/share/doc/mapstudio/licenses.txt
WORKDIR /app/packages/server
COPY packages/core/src ../core/src
COPY packages/data/src ../data/src
COPY packages/server/src src
# node
USER 1000:1000
CMD ["node", "src/main.ts"]

FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS node

# The three stages of server.Dockerfile, word for word: built once for both images. The page to print needs no SDK:
# the composition never gives MAP_RESOURCES here.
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
COPY packages/render/package.json packages/render/
RUN /opt/pnpm/node_modules/.bin/pnpm install --frozen-lockfile --prod --filter "@mapstudio/render..."

# The Ubuntu package (10.02.1) cannot write PDF/X-4. This is the official Linux binary, a snap that its vendor
# calls experimental.
FROM node AS ghostscript
ADD https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/gs10081/gs_10.08.1_amd64_snap.tgz /gs.tgz
# From SHA512SUMS of the same release.
COPY <<EOF /gs.sha512
1a1a76e99e3bbd877787b40114d47f2ee162358c8be4914b65fa5a77a3d5a444da5e9fcc07fbd1c4c4d139a6d6f87a1016115808cdcf745801fb5dc627f74cfb  /gs.tgz
EOF
# Wildcard: Debian removes a revision from its archive when a fix replaces it.
RUN sha512sum --check /gs.sha512 \
  && apt-get update \
  && apt-get install -y --no-install-recommends squashfs-tools=1:4.* \
  && rm -rf /var/lib/apt/lists/* \
  && tar -xzf /gs.tgz --strip-components=1 \
  && unsquashfs -d /ghostscript /gs_10.08.1_amd64.snap usr/local/bin/gs usr/local/share/doc/ghostscript/10.08.1/COPYING
# The AGPL asks for its text, and for clear directions to the source code next to the binary (sections 4 and 6d).
COPY <<EOF /ghostscript/usr/local/share/doc/ghostscript/10.08.1/SOURCE
GPL Ghostscript 10.08.1, Copyright (C) 2026 Artifex Software, Inc.
Unmodified official binary, distributed under the GNU Affero General Public License, version 3
(see COPYING), WITHOUT ANY WARRANTY.
Source code: https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/gs10081/ghostscript-10.08.1.tar.xz
EOF

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
ARG MAP_RESOURCES=absent
# Read by scripts/publish-images.mjs.
LABEL mapstudio.map-resources=$MAP_RESOURCES
# Same Node as the service, over the one of the base image.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
# Ghostscript embeds its resources, CMaps and ICC profiles. From the base image it needs libXt, libX11, libcups,
# libstdc++, libgcc and glibc 2.38 or later: the smoke test must pass after any change of that image.
COPY --from=ghostscript /ghostscript/usr/local/ /usr/local/
ENV NODE_ENV=production
COPY --from=dependencies /app /app
WORKDIR /app/packages/render
COPY packages/core/src ../core/src
COPY packages/render/src src
COPY packages/render/assets assets
# For its page /render.
COPY --from=app /app/packages/app/dist ../app/dist
COPY --from=licenses /licenses.txt /usr/share/doc/mapstudio/licenses.txt
# pwuser
USER 1001:1001
CMD ["node", "src/main.ts"]

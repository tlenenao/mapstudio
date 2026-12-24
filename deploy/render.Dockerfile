FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS node

FROM node AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The version comes from package.json, which the rule cannot see.
# hadolint ignore=DL3016
RUN npm install --prefix /opt/pnpm --ignore-scripts "$(node -p 'require("./package.json").packageManager')"
COPY packages/render/package.json packages/render/
RUN /opt/pnpm/node_modules/.bin/pnpm install --frozen-lockfile --prod --filter @mapstudio/render

FROM mcr.microsoft.com/playwright:v1.66.1-noble@sha256:6e51ecafc37cbc4a35e851b5610767561f89e7f0de7d2e91032b74a24f854199
# Wildcards: Ubuntu removes a revision from its archive when a security fix replaces it, so an exact
# version would break the build. The upstream version stays pinned.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ghostscript=10.02.1~dfsg1-0ubuntu7.* libatomic1=14.* \
  && rm -rf /var/lib/apt/lists/*
# Same Node as the service, over the one of the base image. Its binary needs libatomic1.
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV NODE_ENV=production
COPY --from=dependencies /app /app
WORKDIR /app/packages/render
COPY packages/render/src src
# pwuser
USER 1001:1001
CMD ["node", "src/main.ts"]

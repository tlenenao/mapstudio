FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS node

FROM node AS dependencies
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The version comes from package.json, which the rule cannot see.
# hadolint ignore=DL3016
RUN npm install --prefix /opt/pnpm --ignore-scripts "$(node -p 'require("./package.json").packageManager')"
COPY packages/server/package.json packages/server/
RUN /opt/pnpm/node_modules/.bin/pnpm install --frozen-lockfile --prod --filter @mapstudio/server

FROM node
ENV NODE_ENV=production
COPY --from=dependencies /app /app
WORKDIR /app/packages/server
COPY packages/server/src src
# node
USER 1000:1000
CMD ["node", "src/main.ts"]

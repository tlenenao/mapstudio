# mapstudio
Infographics studio for ArcGIS Enterprise portals

## Deployment

[deploy/README.md](deploy/README.md), in French, describes the settings: the groups of the Portal that may publish (`ADMIN_GROUP_ID`, `DATA_GROUP_ID`), the zonings and licences (`DEPLOYMENT_FILE`, see [the example](deploy/deployment.example.json)) and the first indicators (`INDICATORS_FILE`).

## Development

On Linux or WSL, unpack the Node version of `.nvmrc` so that `.tools/node/bin/node` exists (`tar --strip-components=1`). It must come first in `PATH`: an older system Node lacks functions used by the tests. The pinned pnpm also goes in `.tools/`, without any global change:

```sh
export PATH="$PWD/.tools/node/bin:$PWD/.tools/node_modules/.bin:$PATH"
npm install --prefix .tools --no-save --no-package-lock --ignore-scripts "$(node -p 'require("./package.json").packageManager')"
pnpm install
node scripts/setup-hooks.mjs
```

Checks: `pnpm lint`, `pnpm types`, `pnpm test` and `node --test scripts/*.test.mjs`.

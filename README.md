# mapstudio
Infographics studio for ArcGIS Enterprise portals

## Development

Use the Node version of `.nvmrc`, on Linux or WSL. This installs the pinned pnpm in `.tools/`, without any global change:

```sh
npm install --prefix .tools --no-save --no-package-lock --ignore-scripts "$(node -p 'require("./package.json").packageManager')"
export PATH="$PWD/.tools/node_modules/.bin:$PATH"
pnpm install
node scripts/setup-hooks.mjs
```

Checks: `pnpm lint`, `pnpm types`, `pnpm test` and `node --test scripts/*.test.mjs`.

# AGENTS.md

OpenCode V2 plugin that rewrites model display names with LiquidJS templates. It ships as one bundled ESM file.

## Commands

- Node 26, pinned in both `mise.toml` (local) and `.nvmrc` (used by CI's `setup-node` and nvm). Keep them and `engines` in sync. Use `npm ci`; `package-lock.json` is committed.
- `npm run check` runs what CI runs, in this order: `typecheck` → `test` (unit tests, via tsx) → `build` → `test/bundle.test.mjs`.
- Run one unit test file: `npx tsx --test test/template.test.ts`. Add `--test-name-pattern "<name>"` to narrow it further.
- Tests must not read `README.md` or other docs as fixtures. Put templates and expected output inline in the test.
- `npm run test:integration` builds first, then starts a real `opencode serve` (from `PATH`) with an isolated HOME/XDG and a mock provider. CI installs the OpenCode version that matches the pinned `@opencode/plugin` devDependency, so test locally against that version.
- `npm run deploy:local` overwrites `~/.config/opencode/plugins/opencode-custom-model-name/index.js` and restarts the OpenCode service. Don't run it unless asked.

## Layout and build quirks

- `src/index.ts` is the plugin (provider and model transforms). `src/template.ts` holds the Liquid engine and the custom `compact`/`price` filters.
- `dist/` is gitignored. The root `index.ts` re-exports `dist/opencode-custom-model-name.js`, so loading the repo directory as a plugin (as `test/fixtures/opencode/opencode.json` does with `"../../.."`) needs a fresh `npm run build`.
- `scripts/build.mjs` fails if the bundle has any external import. All deps are devDependencies and get bundled. Don't add runtime `dependencies` or Node-only imports that would leave an external import.
- `bundle.test.mjs` requires `dist/` to contain only the bundle file. Don't emit sourcemaps or extra files there.
- Liquid is imported from `liquidjs/dist/liquid.browser.mjs` (typed by `src/liquidjs.d.ts`) because it supports sync rendering without Node imports. Keep that import path.

## Behavior that's easy to break

- OpenCode forwards unknown provider settings to the provider API. The provider transform must remove `customModelName` from settings and keep it in `captured`. The integration test checks that the template never reaches the mock provider.
- OpenCode (verified up to 2.7.0) registers its config transforms after local plugins. On the first `model.updated` event, the plugin disposes and re-registers both transforms so they run last (covered by `test/startup.test.ts`). If you bump `@opencode/plugin`, re-check this.
- Template precedence: provider `customModelName`, then plugin option `customModelName`, then the original name. Setting `false` or `null` on a provider opts it out.
- The safety limits in `template.ts` (parse/render/memory limits, `include`/`render`/`layout` tags removed) are documented in `README.md`. Keep the two in sync.

## Releases

- Pushing to `master` with a new `package.json` version auto-tags `v<version>` and publishes the bundle (`.github/workflows/release.yml`). To bump without a git tag: `npm version <level> --no-git-tag-version`.
- Commits use Conventional Commits (`feat!:` for breaking changes, which also get a major version bump).

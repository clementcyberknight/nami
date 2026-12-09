# Vendored anti-slop Oxlint Plugin

- **Upstream Repository:** [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop)
- **Source Commit:** `63dbb09f73438e550a6991dc6d778f979ffbf183` (recorded in `.agents/.skill-lock.json` for `install-anti-slop`, `skillFolderHash`: `3d0294ca7cca885e1c676fe52ca49f127089ec7aa6e6e3e5fb2d9a38333ad1b3`, installed `2026-12-06T22:36:10.350Z`)
- **Copied Asset Source:** Bundled `assets/anti-slop/` from the `install-anti-slop` skill via `scripts/install.mjs`
- **Installed Plugin Paths:**
  - Generic plugin entry point: `tools/oxlint/anti-slop/index.ts` (active in `oxlint.config.ts`)
  - Optional Effect plugin entry point: `tools/oxlint/anti-slop/effect/index.ts` (vendored verbatim; **not** enabled in `oxlint.config.ts` because this repository does not depend on `effect`)
  - Vendored Stylistic spacing engine & MIT license: `tools/oxlint/anti-slop/vendor/eslint-stylistic/` (`LICENSE` and `UPSTREAM.md` retained verbatim)
- **Dependencies:** `oxlint@1.97.0` and `@oxlint/plugins@1.97.0` (exact versions in root `package.json`)

## Intentional Local Configuration & Deviations

- **Plugin source:** Unmodified pristine copy of upstream `63dbb09f73438e550a6991dc6d778f979ffbf183`.
- **Enabled rules:** All 18 generic `anti-slop/*` rules plus native companion rule `oxc/no-accumulating-spread` are enabled at `"error"` in `oxlint.config.ts`.
- **Effect rules:** Not registered (`effect` is not used in `package.json`, `desktop/package.json`, or `shared/package.json`).
- **Ignores & coexistense:** `oxlint.config.ts` preserves the repository's existing ESLint ignore paths (build outputs, `data/**`, vendored BoardUI folders under `desktop/src/renderer/src/{components,utils,hooks}`, agent directories, `.husky/**`, and `tools/oxlint/anti-slop/**`). It also ignores `**/*.d.ts` because Oxlint 1.97's `sourceCode.getNodeByRangeIndex` throws a `TypeError` inside the vendored spacing engine when inspecting `declare global` blocks in ambient `.d.ts` files (`desktop/src/renderer/src/env.d.ts`). Existing ESLint process-boundary checks (`desktop/eslint.config.mjs`) remain separate; Git `pre-push` runs Oxlint (`npm run lint:oxlint`).

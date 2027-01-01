# Checks

## Focused
- Unit tests: `bunx vitest --config vitest.config.ts run src/<file>.test.ts`.
  `bun run test` runs every `*.test.*` and `*.spec.*` file outside `oracles/` folders; `bun run test:oracles` runs
  `src/oracles/*.oracle.test.ts`. `scripts/verify.test.mjs` fails for such a file under `src/` or `scripts/`, or a
  `test-*` file under `scripts/`, that neither runs: another name under `src/oracles/`, or an oracle file with no test
  that the `-t` of `test:oracles` selects.
- Oracles: `bun run test:oracles` (`src/oracles/`, fixed seeds, calibrations and determinism only, as in the gate).
  `bun run test` leaves them out. `bun run test:oracles:deep` adds random seeds and 25 times the runs; run it after
  changing `src/multiline-internal.ts`. A failure prints a `Replay:` command. Never weaken a law to clear one.
- Oracle gaps: `slotfather run -n 1 -- bunx oracle-gaps --package . --config vitest.config.ts --source src/<file>.ts`
  (omit `--source` for a full sweep; `0.0.11+` shares `~/.cache/oracle-gaps/store` across worktrees, reports `uncovered`,
  and supports `oracle-gaps start` / `watch` / `stop`).
- Types: `bun run typecheck:fast` (the build config only), `bun run typecheck` (build, tests and the
  TypeScript under `scripts/`; `scripts/verify.test.mjs` fails for a file it misses).
- Lint: `bun run lint`. It includes the `@interfere/landmines` rules for tests that lie or flake, as errors;
  `scripts/lint-config.test.mjs` plants a violation of each. Fix the finding, never suppress it. Off:
  - `no-test-doubles` outside `scripts/` and `src/oracles/`: happy-dom has no Canvas or layout, so those tests replace
    them (26 findings).
  - `no-self-container-query`, `no-stale-render-assertion`, `no-styling-class-assertion`, `no-clipboard-read-text` and
    `strict-msw`: no Tailwind, hooks, `*.browser.test.*` files or MSW here.

  An `allow` entry in `.oxlintrc.json` is a file's exact count of findings (`line-widths.oracle.test.ts`: 1, a Canvas
  stand-in). Lint fails above it and below it: lower the count after removing a finding, never raise it.
- Changelog: `bun run check:changelogs`.
- Test hygiene: `bun run check:hygiene` after changing a test or a browser check (`scripts/perf/*.mjs`). The rules are
  `testHygiene` in `package-kit.config.mjs`; `test-hygiene-baseline.json` is empty, so any finding fails. Fix the finding
  instead of adding to the baseline; a wait that is meant to be fixed takes a `// sleep-ok: <reason>` comment.

## Full gate
- `bun run verify` (`scripts/verify.mjs`, leased via `scripts/run-leased.mjs 1`): changelog, `package-kit check`, build,
  bundle size, packed consumer, lint, test hygiene, tests, oracles and types. Declarative local/pre-push steps live in `.lanefather.toml` (`lanefather verify`).
- The two step lists must match: `scripts/verify.test.mjs` fails when a step or its command is in one only, or
  when verify lists a step before one it `needs`. What `verify --release` adds to a step is listed there as `RELEASE_ARGUMENTS`; the browser steps run only under `--browser`.
  When a step starts reading another file, add that file to its `inputs`.
- The pre-push hook runs `lanefather verify`; run it by hand only to reproduce a hook failure.
- Dependencies: the packed-consumer check lists every package an install may bring (`packedConsumer.allowedDependencies` in
  `package-kit.config.mjs`), transitive ones included. A new one is the owner's decision; never extend the list to clear a failure.
- Bundles: `bun run check:size` (after a build) fails when a bundle holds a package outside its own, shorter list (`size`
  there). Its bytes are a report.

## Heavy checks
- `bun run verify`, `bun run verify:browser`, and the pre-push hook take one slotfather slot themselves
  (`scripts/run-leased.mjs` when `slotfather` is on `PATH`, or `lanefather hooks pre-push`).
  Wrap any new heavy script as `node scripts/run-leased.mjs <slots> <command>` (or `slotfather run -n <slots> -- <command>`).

## Browser and visual
- `bun run verify:browser`: correctness (`scripts/perf/run.mjs --correctness`), font loading and inline boxes in
  Chromium, Firefox (the installed stable, over WebDriver BiDi) and WebKit, one script at a time behind one slot, each
  stopped with its process tree after 2 minutes. package-kit's release gate runs it after `verify --release`; plain
  `bun run verify` and the pre-push hook do not. `.github/workflows/check.yml` runs a separate `browser` job on
  GitHub-hosted `ubuntu-latest` that installs Playwright Chromium, Firefox (`--bundled-firefox`) and WebKit and runs
  `check:browser` for all three engines, `verify:fonts --bundled-firefox`, `verify:boxes --bundled-firefox`,
  `test:perf`, and `perf:check-ratios --strict`. Run `verify:browser` locally for changes under `src/` or
  `scripts/perf/`; `-- --keep-going` reports every engine.
- Independent native-DOM oracle and timing captures:
  [commands, setup, baselines and measurement policy](../performance/README.md).
- The package has no Storybook of its own. Consumer demos live in Data Grid;
  they are independent of this harness. Unit tests still run in happy-dom.

## Pins
- `@tanstack/oracles` and `fast-check` exact: a `Replay:` seed only reproduces with the same versions.
  `fast-check` stays on 4.x until `@tanstack/oracles` accepts 5: 0.0.11 has the peer range `^4.0.0` and imports exports that 5
  removed, so every suite fails to load.
- `@maxvyshniakov/package-kit` exact: each commit's gate is the kit its lockfile records. Raise it with each
  package-kit release, then run `lanefather hooks sync` (for `pre-push` and `reference-transaction`),
  `bunx package-kit hooks sync` (for package-kit managed hooks), and update the workflow references
  (`package-kit check` fails until they match).
- Bun 1.5.0 (`packageManager`, package-kit's `actions/setup-bun`): 1.3.14 and older trust the compromised eMudhra
  chains. Keep the floor; it moves only with package-kit.

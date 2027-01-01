# Inline Measure

Browser text measurement. It must not depend on React, Sid-Kit or Data Grid.
Application labels, routes and fetching stay outside the package.

The package is `inline-measure` on npmjs.org, published with provenance from
`.github/workflows/release-npm.yml` as part of a release (docs/VERSIONING.md). Changing the
repository's visibility, a first publication or enabling Pages needs explicit authorization.
Installing needs no token.

Behavior changes need focused tests. Public contracts need matching README and
changelog entries under `## Unreleased`; cut them into a version with
`bun run release -- <patch|minor|major>` right before pushing to main.
All default examples and documentation use English.

- Supported browsers: Chrome/Edge 143+, Firefox 146+, Safari 18+ on 28 December 2026; the rule, and when a
  fallback may go, is `packages/sid-kit/docs/supported-browsers.md` in `maxvyshniakov/sid-kit`.
- Pushing, CI, releases and publishing: [docs/agents/publishing.md](docs/agents/publishing.md).
- Checks, the `bun run verify` gate and pins: [docs/agents/checks.md](docs/agents/checks.md).
- Issue tracker and ticket reconciliation: [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).
- Release, publish, changelog checks and packed-consumer checks come from `@maxvyshniakov/package-kit`
  (`package-kit.config.mjs`); declarative verification steps and the `pre-push` / `reference-transaction` hooks
  come from Lanefather (`.lanefather.toml`), with `scripts/verify.mjs` for CI and `release-gate`.

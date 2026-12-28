# Publishing

## Branches
- Everyday destination: `dev`. Release destination: `main`.
- `main` only receives a SHA that `dev` receives in the same push, so `origin/main` stays an ancestor of `origin/dev`.
- Base branch for cleanup: `dev`.

## Gate
- The pre-push hook (`.githooks/pre-push`, written by `lanefather hooks sync`) runs `lanefather verify` on each pushed
  commit in a clean temporary worktree (using `.lanefather.toml` `[[checks.steps]]`). Release mode (`bun run verify -- --release`,
  enforcing no unreleased changelog entries) is checked by `package-kit release-gate`, `.github/workflows/check.yml` on `main`,
  and `.github/workflows/release-npm.yml`. Do not run verify by hand immediately before pushing.
- The hook holds a slotfather lease for the installs and every verification.

## Push
- `dev`: `lanefather promote <sha>`, with `<sha>` from `git rev-parse HEAD`. Push a SHA, never `HEAD` or a
  branch by name.
- `dev` and `main`: `LANEFATHER_REVIEW_START=manual lanefather promote <sha> --ship`.
- promote takes the landing lock that `.githooks/reference-transaction` requires of agent sessions, pushes the SHA and
  fast-forwards the local branches. Never use a bare `git push` to `dev` or `main`, and never force-push.
- Landing a task branch: rebase onto `origin/dev`, push the tip.

## CI
- `.github/workflows/check.yml` ("Library checks") runs on `main` pushes, pull requests and `workflow_dispatch`, on
  GitHub-hosted `ubuntu-latest`. Nothing runs for `dev`. The repository is public: never give a workflow a self-hosted
  runner, since a fork's pull request chooses the code it runs.
- It calls package-kit's reusable `verify.yml`: job `check / verify`, `bun run verify`, with `--release` for `main` and
  pull requests into `main`. A manual run on `dev` or a branch runs without it, so Unreleased entries pass.
- Find the run: `gh run list --workflow check.yml --commit <sha>`.
- A push to `dev` is finished when the hook passed and `git ls-remote origin dev` shows the SHA. A push to `main` is
  finished when Library checks has a final result on it.

## Release
- Standing permission (owner, 2026-11-24): agents release and publish a patch or minor of the package in `docs/agents/hooks.json` `release_standing` without asking, once the release gate passed on the commit and every review is resolved, with the plain commands below, each alone, from the repository root. A major or breaking change, a first publication, and visibility, access or Pages changes stay the owner's command each time. The guard reads the opt-in from `main`, so it applies from the first release after this file lands there.
- Rules: [docs/VERSIONING.md](../VERSIONING.md). Cut right before pushing to `main`: `bun run release -- <patch|minor|major>`.
- The cut builds the package, writes its bundle sizes to the changelog and `size-baseline.json`, and is refused when a
  bundle holds a package outside its list (`size` in `package-kit.config.mjs`). There is no byte limit.
- Publish after the release commit is on `origin/main`: `gh workflow run release-npm.yml --ref main`. Its `check` job
  runs `verify --release`; its `publish` job (the only one with `id-token: write`) runs `bun run release:publish`, which
  publishes `inline-measure` to npmjs.org with trusted publishing and provenance, tags `v<version>`, then requests
  Inline Truncate's and Data Grid's downstream dependency workflows (configured under `publish.notify` in
  `package-kit.config.mjs`). `package-kit publish` refuses npmjs.org outside GitHub Actions.
- npmjs.org trusts that workflow file once, the owner's step:
  `npm trust github inline-measure --file release-npm.yml --repo maxvyshniakov/inline-measure`.
- Inline Truncate adopts the release through its dependency workflow (maxvyshniakov/inline-truncate#12: cuts and
  publishes its own release when every check passes, then requests Data Grid). Data Grid adopts the release through its
  catalog dependency workflow, under the standing approval to release Data Grid when every check passes
  (maxvyshniakov/data-grid `docs/CATALOG-DEPENDENCIES.md`).

## After publish
- `npm view inline-measure version` names the new version; `git ls-remote --tags origin v<version>` shows the tag.
- Downstream workflow requests only warn on failure (the workflow token cannot reach other repositories) and never roll
  back or fail publication or tagging; each target's daily schedule is the fallback, or retry both with
  `bunx package-kit notify` (never republish an existing version). Immediate notification needs a publishing token with
  Actions write permission on both downstream repositories; no additional cross-repository secret is stored.
- Failed downstream checks show in that repository's workflow logs. They leave `main`, `dev` and npmjs.org untouched for
  Inline Truncate, and `main` and the live catalog untouched for Data Grid.

## Report
- The pushed SHA per branch; for `main`, the Library checks run link and result; for a release, the published version
  and tag.

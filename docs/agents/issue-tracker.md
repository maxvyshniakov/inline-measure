# Issue tracker

- Tracker: GitHub Issues in `maxvyshniakov/inline-measure`.
- Language: write issue titles, bodies, and comments in English.

## Commands
- List open issues: `gh issue list --repo maxvyshniakov/inline-measure`
- Read an issue: `gh issue view <N> --repo maxvyshniakov/inline-measure --comments`
- Create an issue: `gh issue create --repo maxvyshniakov/inline-measure --title "<title>" --body "<body>"`
- Comment: `gh issue comment <N> --repo maxvyshniakov/inline-measure --body "<body>"`
- Close: `gh issue close <N> --repo maxvyshniakov/inline-measure --comment "<reason>"`

## Branches & closing
- The default branch is `main` (public repository), and daily work lands on `dev`.
- Because GitHub auto-closes issues on the default branch, `Fixes #N` closes an issue when `dev` ships to `main` (`lanefather promote <sha> --ship`, which also posts the release comment via `[tickets] release_comment = true`).

## Trailers & reconciliation (`.lanefather.toml`)
- `[tickets] outcomes = "required"` enforces that every push mentioning `#N` declares an explicit outcome in its commits:
  - `Fixes #N` when the issue is done.
  - `Refs #N` for partial work or context — post a comment on `#N` stating what remains after pushing.
- Run `lanefather tickets --check` before release to check for drift between commits and open GitHub issues without modifying either.

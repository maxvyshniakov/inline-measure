// Release and publish configuration for @maxvyshniakov/package-kit.
// Verification steps live in .lanefather.toml and scripts/verify.mjs.

// The README's promise, "without React or design-system dependencies": linebreak and what it installs, nothing else.
const LINEBREAK = ["linebreak", "unicode-trie", "fflate"];

export default {
  // package-kit test-hygiene (bun run check:hygiene): every rule; counts only shrink. The browser checks
  // live in scripts/perf/, which package-kit's default browserChecks globs miss.
  testHygiene: {
    rules: [
      "fixed-sleep",
      "timing-assert",
      "ui-assertion",
      "classname-split",
      "css-file-read",
      "unasserted-computed-style-spy",
      "browser-fixed-sleep",
      "unfiltered-console-spy",
      "inline-browser-mock",
    ],
    browserChecks: ["scripts/perf/*.mjs"],
  },
  packedConsumer: { allowedDependencies: LINEBREAK },
  // A size line in each release's changelog; no byte limit. The main entry loads no dependency.
  size: {
    bundles: {
      main: { allowedPackages: [] },
      multiline: { entry: "./multiline", allowedPackages: LINEBREAK },
    },
    jump: false,
    audit: false,
  },
  // Slots the release gate leases for verification and the browser checks.
  release: { slots: 1 },
  publish: {
    // npmjs.org with trusted publishing and provenance, from .github/workflows/release-npm.yml.
    registry: "npm",
    access: "public",
    // Inline Truncate and Data Grid adopt the release through their dependency workflows.
    notify: [
      { repository: "maxvyshniakov/inline-truncate", workflow: "update-dependencies.yml", ref: "main" },
      { repository: "maxvyshniakov/data-grid", workflow: "update-catalog-dependencies.yml", ref: "main" },
    ],
  },
};

// Release and publish configuration for @maxvyshniakov/package-kit.
// Verification steps live in .lanefather.toml and scripts/verify.mjs.

export default {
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

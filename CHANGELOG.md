# inline-measure Changelog

Versions and release rules: [docs/VERSIONING.md](docs/VERSIONING.md).

## Unreleased

## 0.6.5 - 2026-12-29

### Changed

- Supported browsers are now written down in the README: the Chrome, Edge and Firefox versions that were current
  12 months ago, and newer; Safari 18 and newer on macOS and iOS. No code changes.
- Bundle `main`: 11331 B, 4417 B gzip (+2272 B / +25.08% vs 0.6.4; grew: dist/internal.js +2508 B).
- Bundle `multiline`: 49086 B, 20476 B gzip (+2456 B / +5.27% vs 0.6.4; grew: dist/internal.js +2529 B).

### Fixed

- `text-transform: capitalize` now finds word boundaries with Unicode text segmentation (UAX #29)
  instead of ASCII `\b`, titlecases only the first typographic letter unit of each word, and leaves
  later characters unchanged. Non-ASCII words (`"їжак світ"` → `"Їжак Світ"`, `"été"` → `"Été"`) and
  contractions (`"Don't"` → `"Don't"` instead of `"Don'T"`) now measure at their rendered case.

## 0.6.4 - 2026-12-25

### Changed

- `auto` measurement of tabular numerals reads digits and number signs in one layout pass per style,
  and the rest of printable ASCII in one more once a string has a letter, instead of a pass for each
  string with a glyph it had not seen. Widths are the same.
- Bundle `main`: 9059 B, 3437 B gzip (+259 B / +2.94% vs 0.6.3; grew: dist/index.js +259 B).
- Bundle `multiline`: 46630 B, 19430 B gzip (+0 B / +0.00% vs 0.6.3).

### Fixed

- `auto` measurement of tabular numerals counts `letter-spacing` once. A positive spacing was added twice: `"3 450,99"` in
  14px Arial with 2px spacing measured 84.6px instead of 70.5px. A negative spacing wider than a glyph is now right too.

## 0.6.3 - 2026-12-20

### Fixed

- `countInlineTextLines` and `measureInlineTextLineWidths` no longer wrap text that fits on one line
  when a soft hyphen's `"-"` is wider than the following suffix in a proportional font.
- `countInlineTextLines` and `measureInlineTextLineWidths` trim trailing spaces and tabs on mid-word
  `overflow-wrap` breaks when UAX #14 suppresses a break after whitespace (for example before `"!"`
  or U+2060).
- `countInlineTextLines` and `measureInlineTextLineWidths` with `white-space: pre-line` on
  non-textarea elements no longer count a phantom `0px` line for trailing or whitespace-only spaces.
- `countInlineTextLines` and `measureInlineTextLineWidths` no longer split inside multi-codepoint
  grapheme clusters (combining marks, ZWJ emoji, flags) during `overflow-wrap` or soft-hyphen breaks.
- `countInlineTextLines` and `measureInlineTextLineWidths` normalize negative, zero, and `NaN`
  `maxLines` consistently across wrapped and unwrapped `white-space` modes.
- `fontSize` overrides in `countInlineTextLines` and `measureInlineTextLineWidths` no longer produce
  an invalid Canvas font string when `computed.fontSize` is empty (such as on detached elements) or
  when `fontSize` is non-positive or `NaN`.
- `countInlineTextLines` and `measureInlineTextLineWidths` treat all collapsible whitespace
  characters (`\v`, `\f`, U+2028, U+2029) consistently with `collapseWhitespace` and skip line-break
  scanning when `white-space` forbids wrapping.

## 0.6.2 - 2026-12-18

### Added

- `measureInlineTextLineWidths` in `inline-measure/multiline`: the width in pixels of each line a
  text takes at a given width, laid out as `countInlineTextLines` counts them, so it returns one
  width per counted line, and `0` for a blank line. Same input as the count; `maxLines` returns the
  first `maxLines` widths. It measures with Canvas and causes no layout.

### Fixed

- `countInlineTextLines` no longer puts a line wider than `width` where `overflow-wrap` breaks a
  word and the rest of it ends at a soft hyphen: the hyphen did not fit, and the last character now
  goes on the next line, as in Firefox (Chromium takes as many lines; WebKit lets the hyphen
  overflow). Such text can count one line more than before.
- `countInlineTextLines` lets tabs at the end of a line hang where `white-space` keeps them, as it
  already did spaces: in a `pre-wrap` textarea, a tab where the text wraps no longer pushes the line
  past `width`, and with `overflow-wrap` it no longer takes a line of its own, as in Chromium and
  WebKit (Firefox gives it one). Such text can count one line fewer than before.

## 0.6.1 - 2026-12-17

### Added

- `countInlineTextLines` in `inline-measure/multiline`: about how many lines a text takes at a given
  width, with the element's `white-space` and `overflow-wrap`, optionally at another `fontSize` and
  only up to `maxLines`. It measures with Canvas and causes no layout.

### Changed

- Depends on `linebreak` `^2.2.0` instead of `^2.0.0`: Unicode 18 line-break data and rules instead
  of 15, and its own type declarations. Break opportunities change for some text, so
  `measureInlineTextMultilineWidth` can return a different width for it: curly quotes between CJK
  characters and Hebrew words joined by a hyphen can now break there, as in Chromium and WebKit;
  a space before a number starting with a dot (`a .5`) breaks; a hyphen after a space stays with
  the next word (`a -b`); and a slash between a letter and a digit (`x/5`) is a break opportunity,
  which browsers do not take. A minified bundle grows by about 4 KB gzipped.

## 0.6.0 - 2026-11-27

### Breaking

- Narrowed the public exports of `inline-measure` and `inline-measure/multiline`
  to the documented API, removing `prepareWrapText`,
  `computeMultilineMinContentWidth`, `WrapOpportunity`,
  `ComputeMultilineMinContentWidthInput`, `INLINE_MEASUREMENT_ROOT_STYLES`,
  `applyInlineMeasurementStyles`, `copyInlineTextMeasurementStyles`,
  `measureInlineTextWidthFast`, `measureInlineTextWidthAuto`, and
  `measureInlineTextWidthExact`. Use `measureInlineTextWidth` with
  `accuracy: "fast" | "auto" | "exact"`, `createInlineTextMeasurementNode`,
  `createInlineMeasurementRoot`, and `measureInlineTextMultilineWidth` instead.
  No transition period: the package only just moved to npmjs.org as
  `inline-measure` (0.5.x), none of the 10 internal helpers are used by Data
  Grid, Text Truncate, Sid-Kit, or Straylight, and narrowing before 1.0 avoids
  carrying undocumented internal APIs forward.

### Changed

- Documented the remaining helper functions and exported types
  (`InlineMeasureAccuracy`, `parseCssPixelValue`,
  `createInlineMeasurementRoot`, `createInlineTextMeasurementNode`,
  `InlineTextMeasureInput`, `InlineTextMultilineMeasureInput`,
  `InlineMeasureStyleMap`) and the border-box / negative-margin contract of
  `measureInlineTextWidth` in `README.md`.
- Depends on `linebreak` `^2.0.0` instead of `^1.1.0`: ESM only, no `base64-js`, a sixth of the
  install size, and Unicode 15 line-break data instead of 13. Break opportunities change only for
  characters assigned in Unicode 14 and 15 (Kawi, Devanagari Extended-A, Egyptian hieroglyph format
  controls, small kana extensions); the API is unchanged.

## 0.5.1 - 2026-11-23

### Changed

- Updated release tooling to `@maxvyshniakov/package-kit` `1.0.1` and validated npmjs.org OIDC trusted publishing with provenance.

## 0.5.0 - 2026-11-23

### Breaking

- The package is now `inline-measure` on npmjs.org, published with provenance,
  instead of `@maxvyshniakov/inline-measure` on GitHub Packages. Replace the
  dependency with `inline-measure` and change imports of
  `@maxvyshniakov/inline-measure`, `/multiline` and `/testing` to
  `inline-measure`, `inline-measure/multiline` and `inline-measure/testing`.
  Installing it no longer needs a `bunfig.toml` scope or a `GITHUB_TOKEN` with
  `read:packages`. The API is unchanged.
  No transition period: the package name is what consumers install and import, and npmjs.org gets a new package rather than a new version of the old one, so each consumer switches once when it moves its dependency. `@maxvyshniakov/inline-measure` 0.4.0 and older stay on GitHub Packages, so pinned consumers keep working until they move.

## 0.4.0 - 2026-11-22

### Changed

- Eliminate redundant Canvas state reads, `getContext` lookups, and duplicate
  `getComputedStyle` calls across fast, auto, and multiline text measurement.
- Reuse one detached DOM probe per document for single-line `exact`
  measurement, matching the multiline exact probe reuse pattern, with nested
  call isolation and error cleanup.
- Back tabular glyph calibration with a per-style ASCII `Float64Array` fast
  path, single-pass scanning, single `getComputedStyle` cold calibration, and a
  bounded 64-style cache.
- Streamline `prepareWrapText` (single-pass soft-hyphen mapping without
  intermediate `Set`/`Map`/`.sort()`) and skip `LineBreaker` on single-line
  `measureInlineTextMultilineWidth` calls.
- Optimize `computeMultilineMinContentWidth` with reverse-order greedy
  scanning, a last-line end-only shortcut, typed-array row storage, and
  breakpoint-tightened binary search bounds while preserving full-substring
  shaping and non-monotonic soft-hyphen semantics.
- Mark the package `"sideEffects": false` with `/* @__PURE__ */` annotations on
  module-level caches to improve consumer tree-shaking.

## 0.3.3 - 2026-11-06

### Fixed

- Reuse a bounded, detached pair of native multiline probes instead of creating
  and restyling them for every exact measurement. Native minimum-width and
  overflow checks remain intact; changed text, typography and loaded fonts are
  measured again, including nested calls and recovery after a failed DOM read.

## 0.3.2 - 2026-11-05

### Fixed

- Font calibration refreshes when an individual font face finishes loading,
  even while an unrelated face keeps the global font set in `loading`.
- Exact single-line text preserves word spacing. Exact single-line and multiline
  probes also preserve optical sizing, and tabular calibration separates these
  style settings.

### Added

- A standalone inline-box correctness check compares raw native widths before
  minimum-width or column clamps, covering plain badge styles, composed icons,
  groups of badges and gaps, numeric features and variable-font axes with an
  optional supplied font. Eight performance scenarios cover distinct/repeated
  labels in 50/200 groups of three badges on cold and warm label caches.

## 0.3.1 - 2026-11-05

### Changed

- Repeated Canvas measurements reuse unchanged font and text settings. Multiline
  feasibility passes reuse whole shaped candidate widths by numeric position,
  avoiding repeated substring construction without summing isolated glyphs.

### Fixed

- A numeric font variant no longer makes the Canvas font shorthand invalid when
  the computed shorthand is empty; fast measurement selects the intended font.
- Cached Canvas font resolution and tabular glyph calibration refresh after
  asynchronous font loading, including browsers that omit `loadingdone`.
- Exact multiline measurement checks the neighboring integer and searches
  downward when native wrapping fits more narrowly than the Canvas estimate.

### Added

- An independent Chromium, Firefox and WebKit measurement harness records
  native-DOM correctness, cold/warm batch timings and deterministic work counts,
  with compatible-baseline comparisons and strict regression checking.

## 0.3.0 - 2026-11-03

### Breaking

- Breaking: `clearInlineMeasurementCacheForTests` moved from the root entrypoint
  to the new `@maxvyshniakov/inline-measure/testing` entrypoint, so the root
  API no longer carries a test-only hook. Import it from
  `@maxvyshniakov/inline-measure/testing` in tests that fake layout.

## 0.2.1 - 2026-10-19

### Fixed

- `auto` accuracy no longer under-measures tabular-number text that contains
  spaces or other whitespace, such as `78 × 79 × 76 cm`; each space used to
  count as 0px. `exact` accuracy also measures whitespace-only text, and the
  node from `createInlineTextMeasurementNode` (styled by
  `copyInlineTextMeasurementStyles`) is now `display: inline-block` instead of
  `inline-flex`.

## 0.2.0 - 2026-10-06

### Breaking

- Breaking: publish as `@maxvyshniakov/inline-measure` after the GitHub account rename. Replace the old package scope in imports and registry configuration.

## 0.1.3 - 2026-10-02

### Changed

- The README documents the default `auto` accuracy and each method, that
  measured widths include the element's horizontal padding and border, and the
  `/multiline` entrypoint.

## 0.1.2 - 2026-10-02

### Changed

- `linebreak` is a caret range (`^1.1.0`) instead of an exact version, so an
  app that also depends on it can share one copy with Inline Measure. The
  range starts at the version Inline Measure is tested with.

## 0.1.1 - 2026-10-01

### Changed

- Published to the private GitHub Packages registry from its own repository,
  github.com/maxvyshniakov/inline-measure. Install it by version instead of from a
  local archive; see the README.

## 0.1.0 - 2026-09-17

_First versioned release, assigned retroactively on 2026-09-25; `package.json` read 0.0.0 before._

### Changed

- Standalone package configuration, documentation and measurement demo.

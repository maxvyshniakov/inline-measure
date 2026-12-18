/**
 * This oracle owns how `measureInlineTextLineWidths` agrees with `countInlineTextLines` and how
 * wide the lines it reports may be, checked on what the two return for the same input. It owns
 * `measureInlineTextLineWidths` in `src/line-count.ts`.
 *
 * ```ts
 * measureInlineTextLineWidths({ sourceElement, text: "aa bb\n\ncc", width })
 * // → one width per line countInlineTextLines counts, 0 for the blank line
 * ```
 *
 * A placeholder drawn from these widths has as many lines as the count says the text takes; a
 * width past the box draws a line longer than the text's.
 *
 * - Count: for every text, width, white-space, overflow-wrap, element and maxLines, there are as
 *   many widths as `countInlineTextLines` counts lines, and never more than maxLines.
 *
 * Both functions measure in a Canvas stub whose widths come from `multiline-model.ts`: per
 * character, in quarter pixels, so sums are exact.
 *
 * Limits: the count law relates two results, so it does not fix either one; the unit tests in
 * `line-count.test.ts` give widths for examples, including right-to-left text. The grammar has
 * letters, ideographs and the separators in `MARKS`. Widths add up, so kerning is not covered.
 */
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import fc from "fast-check";
import { afterAll, beforeAll } from "vitest";
import { countInlineTextLines, measureInlineTextLineWidths } from "../multiline";
import { IDEOGRAPHS, LETTERS, MARKS, textOf, widthOf } from "./multiline-model";
import type { Mark, Text, Widths, Word } from "./multiline-model";

const FIXED_SEEDS = [7, 1729, 20261218];
const AUTHORITY = "nomlex review C2 F4: the source's line shape comes from inline-measure";

type WhiteSpace = "normal" | "nowrap" | "pre" | "pre-wrap" | "pre-line";

interface LayoutHistory {
  paragraphs: readonly Text[];
  widths: Widths;
  /** The box width in pixels. */
  width: number;
  whiteSpace: WhiteSpace;
  overflowWrap: "normal" | "anywhere";
  element: "textarea" | "div";
  maxLines?: number | undefined;
}

// --- Environment --------------------------------------------------------------------------------

const originalGetContext = HTMLCanvasElement.prototype.getContext;
let currentWidths: Widths | undefined;

beforeAll(() => {
  const context = {
    font: "",
    measureText: (value: string) => ({ width: widthOf(currentWidths!, value) }),
  };
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as typeof originalGetContext;
});

afterAll(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
});

function inputOf(history: LayoutHistory) {
  currentWidths = history.widths;
  document.body.replaceChildren();
  const sourceElement = document.createElement(history.element);
  Object.assign(sourceElement.style, {
    fontSize: "20px",
    fontFamily: "Test",
    whiteSpace: history.whiteSpace,
    overflowWrap: history.overflowWrap,
  });
  document.body.append(sourceElement);
  return {
    sourceElement,
    text: history.paragraphs.map(textOf).join("\n"),
    width: history.width,
    ...(history.maxLines === undefined ? {} : { maxLines: history.maxLines }),
  };
}

// --- Histories ----------------------------------------------------------------------------------

/** Whitespace without line breaks, so each paragraph stays one. */
const spaces = (minLength: number) => fc.string({ unit: fc.constantFrom(" ", "\t"), minLength, maxLength: 3 });
const mark = fc.constantFrom(...(Object.keys(MARKS) as Mark[]));
const glyphs = fc.oneof(
  { weight: 3, arbitrary: fc.string({ unit: fc.constantFrom(...LETTERS), minLength: 1, maxLength: 8 }) },
  { weight: 1, arbitrary: fc.string({ unit: fc.constantFrom(...IDEOGRAPHS), minLength: 1, maxLength: 4 }) },
);
const word: fc.Arbitrary<Word> = fc.record({
  glyphs,
  after: fc.oneof(fc.record({ whitespace: spaces(1) }), fc.record({ mark })),
});
const paragraph: fc.Arbitrary<Text> = fc.record({
  leading: spaces(0),
  words: fc.array(word, { maxLength: 6 }),
  trailing: spaces(0),
});
const widths: fc.Arbitrary<Widths> = fc.record({
  i: fc.integer({ min: 4, max: 12 }),
  m: fc.integer({ min: 4, max: 40 }),
  W: fc.integer({ min: 4, max: 60 }),
  ideograph: fc.integer({ min: 4, max: 64 }),
  space: fc.integer({ min: 1, max: 20 }),
  hyphen: fc.integer({ min: 1, max: 4 }),
});

const WIDTHS: Widths = { i: 4, m: 40, W: 40, ideograph: 40, space: 8, hyphen: 4 };
const spaced = (value: string): Word => ({ glyphs: value, after: { whitespace: " " } });
const plain = (...words: Word[]): Text => ({ leading: "", words, trailing: "" });
const at = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((observation) => observation.checkpoint === checkpoint)?.value;
const replaceAt = (checkpoint: string, change: (value: never) => unknown) =>
  (trace: ReadonlyArray<Observation>) =>
    trace.map((observation) => observation.checkpoint === checkpoint
      ? { checkpoint, value: change(observation.value as never) }
      : observation);

const keepsBreaks = (whiteSpace: WhiteSpace) => whiteSpace === "pre" || whiteSpace === "pre-wrap" || whiteSpace === "pre-line";

// --- Count --------------------------------------------------------------------------------------

const BLANK: LayoutHistory = {
  paragraphs: [plain(spaced("mm"), spaced("WW")), plain(), plain(spaced("mmm"))],
  widths: WIDTHS,
  width: 25,
  whiteSpace: "pre-wrap",
  overflowWrap: "normal",
  element: "textarea",
  maxLines: undefined,
};
const CAPPED: LayoutHistory = {
  paragraphs: [plain(spaced("mm"), spaced("WW"), spaced("mmmmmm"))],
  widths: WIDTHS,
  width: 25,
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  element: "div",
  maxLines: 2,
};
const UNWRAPPED: LayoutHistory = { ...BLANK, whiteSpace: "pre" };

const measureBoth = (widthsOf: typeof measureInlineTextLineWidths) =>
  (history: LayoutHistory, observe: (checkpoint: string, value: unknown) => void) => {
    const input = inputOf(history);
    observe("lines", countInlineTextLines(input));
    observe("widths", widthsOf(input));
  };

oracleProperty({
  id: "line-widths-count",
  owns: ["src/line-count.ts#measureInlineTextLineWidths"],
  law: {
    statement: "For every text, width, white-space, overflow-wrap, element and maxLines, "
      + "measureInlineTextLineWidths returns as many widths as countInlineTextLines counts lines, up to maxLines.",
    authority: AUTHORITY,
    limits: "Relates two results, so it fixes neither; line-count.test.ts has examples of both.",
  },
  histories: {
    arbitrary: fc.record({
      paragraphs: fc.array(paragraph, { minLength: 1, maxLength: 4 }),
      widths,
      width: fc.integer({ min: 0, max: 80 }),
      whiteSpace: fc.constantFrom<WhiteSpace>("normal", "nowrap", "pre", "pre-wrap", "pre-line"),
      overflowWrap: fc.constantFrom<"normal" | "anywhere">("normal", "anywhere"),
      element: fc.constantFrom<"textarea" | "div">("textarea", "div"),
      maxLines: fc.option(fc.integer({ min: 0, max: 6 }), { nil: undefined }),
    }),
    states: ["blank paragraph", "fewer maxLines than paragraphs", "unwrapped", "words break inside"],
    runs: 300,
    fixedSeeds: FIXED_SEEDS,
    constructed: [
      { name: "blank paragraph", enters: ["blank paragraph"], build: () => BLANK },
      { name: "capped", enters: ["words break inside"], build: () => CAPPED },
      { name: "unwrapped", enters: ["blank paragraph", "unwrapped"], build: () => UNWRAPPED },
      {
        name: "capped paragraphs",
        enters: ["blank paragraph", "fewer maxLines than paragraphs"],
        build: () => ({ ...BLANK, maxLines: 1 }),
      },
    ],
  },
  model: () => "one width per counted line",
  reached: (history) => {
    const states: string[] = [];
    if (keepsBreaks(history.whiteSpace) && history.paragraphs.some((value) => textOf(value) === "")) {
      states.push("blank paragraph");
    }
    if (keepsBreaks(history.whiteSpace) && history.maxLines !== undefined && history.maxLines < history.paragraphs.length) {
      states.push("fewer maxLines than paragraphs");
    }
    if (history.whiteSpace === "nowrap" || history.whiteSpace === "pre") states.push("unwrapped");
    if (history.overflowWrap === "anywhere") states.push("words break inside");
    return states;
  },
  driver: measureBoth(measureInlineTextLineWidths),
  check: (history, trace) => {
    const lines = at(trace, "lines") as number;
    const reported = at(trace, "widths") as number[];
    const expected = Math.min(lines, history.maxLines ?? lines);
    return differs("widths", "count", reported.length, expected) ?? pass;
  },
  calibrations: [
    {
      name: "blank lines are left out",
      law: "count",
      history: { constructed: "blank paragraph" },
      driver: measureBoth((input) => measureInlineTextLineWidths(input).filter((lineWidth) => lineWidth > 0)),
    },
    {
      name: "the line past maxLines is kept",
      law: "count",
      history: { constructed: "capped" },
      corrupt: replaceAt("widths", (reported: number[]) => [...reported, 0]),
    },
    {
      name: "an unwrapped text breaks",
      law: "count",
      history: { constructed: "unwrapped" },
      driver: measureBoth((input) => {
        input.sourceElement.style.whiteSpace = "pre-wrap";
        return measureInlineTextLineWidths(input);
      }),
    },
  ],
});

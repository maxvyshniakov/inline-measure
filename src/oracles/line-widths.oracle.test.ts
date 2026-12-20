/**
 * This oracle owns how `measureInlineTextLineWidths` agrees with `countInlineTextLines` and how
 * wide the lines it reports may be, checked on what the two return for the same input. It owns
 * `measureInlineTextLineWidths` in `src/line-count.ts`.
 *
 * ```ts
 * measureInlineTextLineWidths({ sourceElement, text: "aa bb\n\ncc", width })
 * // → one width per line countInlineTextLines counts, 0 for the blank line
 * // → each at most `width` when every glyph fits and overflow-wrap lets words break
 * ```
 *
 * A placeholder drawn from these widths has as many lines as the count says the text takes; a
 * width past the box draws a line longer than the text's.
 *
 * - Count: for every text, width, white-space, overflow-wrap, element and maxLines, there are as
 *   many widths as `countInlineTextLines` counts lines, and never more than maxLines.
 * - Fit: for every text whose every glyph and hyphen fits the width, with `overflow-wrap: anywhere`
 *   and a `white-space` that wraps, every width is between 0 and the width.
 *
 * Both functions measure in a Canvas stub whose widths come from `multiline-model.ts`: per
 * character, in quarter pixels, so sums are exact.
 *
 * Where `overflow-wrap` breaks a word whose rest ends at a soft hyphen, that rest must leave room
 * for the hyphen. Firefox puts its last character on the next line; WebKit lets the hyphen hang past
 * the edge, which the fit law rejects.
 *
 * Limits: the count law relates two results, so it does not fix either one; the unit tests in
 * `line-count.test.ts` give widths for examples, including right-to-left text. The grammar has
 * letters, ideographs and the separators in `MARKS`. Widths add up, so kerning is not covered.
 */
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import fc from "fast-check";
import { afterAll, beforeAll } from "vitest";
import { countInlineTextLines, measureInlineTextLineWidths } from "../multiline";
import { IDEOGRAPHS, LETTERS, MARKS, textOf, widthOf } from "./multiline-model";
import type { Mark, Text, Widths, Word } from "./multiline-model";

const FIXED_SEEDS = [7, 1729, 20261218];
const COUNT_AUTHORITY = "README, measureInlineTextLineWidths: one width per line countInlineTextLines counts";
const FIT_AUTHORITY = "README, measureInlineTextLineWidths & CHANGELOG 0.6.2: wrapped lines with "
  + "overflow-wrap: anywhere fit within width, including soft hyphens";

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
  // Includes proportional fonts where "-" is wider than narrow glyphs like "i".
  hyphen: fc.integer({ min: 1, max: 12 }),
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
const wraps = (whiteSpace: WhiteSpace) => whiteSpace !== "pre" && whiteSpace !== "nowrap";
const isIdeographWord = (value: Word) => (IDEOGRAPHS as readonly string[]).includes(value.glyphs[0]!);
const hasUnbreakableOverflowWord = (history: LayoutHistory) =>
  history.paragraphs.some((p) =>
    p.words.some((w) => !isIdeographWord(w) && widthOf(history.widths, w.glyphs) > history.width));
const hasWrappingSoftHyphen = (history: LayoutHistory) =>
  history.paragraphs.some((p) =>
    p.words.slice(0, -1).some((w, index) =>
      "mark" in w.after
      && (w.after.mark === "softHyphen" || w.after.mark === "doubleSoftHyphen")
      && widthOf(history.widths, w.glyphs + p.words[index + 1]!.glyphs) > history.width));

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
  owns: [
    "src/line-count.ts#layOutInlineTextLines",
    "src/line-count.ts#countInlineTextLines",
    "src/line-count.ts#measureInlineTextLineWidths",
  ],
  law: {
    statement: "For every text, width, white-space, overflow-wrap, element and maxLines, "
      + "measureInlineTextLineWidths returns as many widths as countInlineTextLines counts lines, up to maxLines.",
    authority: COUNT_AUTHORITY,
    limits: "Relates two results, so it fixes neither; line-count.test.ts has examples of both. "
      + "Excludes white-space: break-spaces, overflow-wrap: break-word, word-break: break-all, fontSize, and kerning.",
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
    if (history.overflowWrap === "anywhere" && wraps(history.whiteSpace) && hasUnbreakableOverflowWord(history)) {
      states.push("words break inside");
    }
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

// --- Fit ----------------------------------------------------------------------------------------

/** The widest glyph and hyphen `widths` can give, in pixels: a line always has room for both. */
const ROOM = Math.ceil((64 + 12) / 4);

const EXACT: LayoutHistory = {
  paragraphs: [plain(spaced("mm"), spaced("mm"))],
  widths: WIDTHS,
  width: 20,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  element: "textarea",
};
const LONG_WORD: LayoutHistory = { ...EXACT, paragraphs: [plain(spaced("mmmmmm"))] };
const SOFT_HYPHEN: LayoutHistory = {
  ...EXACT,
  paragraphs: [plain({ glyphs: "mmmm", after: { mark: "softHyphen" } }, spaced("mm"))],
  width: 20,
};

const measureFit = (widthsOf: typeof measureInlineTextLineWidths) =>
  (history: LayoutHistory, observe: (checkpoint: string, value: unknown) => void) => {
    observe("widths", widthsOf(inputOf(history)));
  };

oracleProperty({
  id: "line-widths-fit",
  owns: [
    "src/line-count.ts#layOutInlineTextLines",
    "src/line-count.ts#measureInlineTextLineWidths",
  ],
  law: {
    statement: "For every text whose every glyph and hyphen fits the width, with overflow-wrap: anywhere "
      + "and a white-space that wraps, every line width is between 0 and the width.",
    authority: FIT_AUTHORITY,
    limits: "Says nothing of where lines break; a layout with one glyph per line passes. "
      + "Without overflow-wrap a long word overflows, and is meant to. "
      + "Excludes white-space: break-spaces, overflow-wrap: break-word, word-break: break-all, fontSize, and kerning.",
  },
  histories: {
    arbitrary: fc.record({
      paragraphs: fc.array(paragraph, { minLength: 1, maxLength: 3 }),
      widths,
      width: fc.integer({ min: ROOM, max: 80 }),
      whiteSpace: fc.constantFrom<WhiteSpace>("normal", "pre-wrap", "pre-line"),
      overflowWrap: fc.constant<LayoutHistory["overflowWrap"]>("anywhere"),
      element: fc.constantFrom<"textarea" | "div">("textarea", "div"),
    }),
    states: ["line fills the width", "word broken inside", "line ends at a soft hyphen"],
    runs: 300,
    fixedSeeds: FIXED_SEEDS,
    constructed: [
      { name: "exact", enters: ["line fills the width"], build: () => EXACT },
      { name: "long word", enters: ["word broken inside"], build: () => LONG_WORD },
      { name: "soft hyphen", enters: ["word broken inside", "line ends at a soft hyphen"], build: () => SOFT_HYPHEN },
    ],
  },
  model: (history) => history.width,
  reached: (history) => {
    const states: string[] = [];
    const words = history.paragraphs.flatMap((value) => value.words);
    if (hasUnbreakableOverflowWord(history)) states.push("word broken inside");
    if (hasWrappingSoftHyphen(history)) states.push("line ends at a soft hyphen");
    if (words.some((value) => widthOf(history.widths, value.glyphs) === history.width)) states.push("line fills the width");
    return states;
  },
  driver: measureFit(measureInlineTextLineWidths),
  check: (history, trace) => {
    const reported = at(trace, "widths") as number[];
    const outside = reported.find((lineWidth) => !(lineWidth >= 0 && lineWidth <= history.width));
    return outside === undefined
      ? pass
      : violation("widths", `a line is ${outside}px wide in a ${history.width}px box`, "fit", {
        actual: outside,
        expected: history.width,
      });
  },
  calibrations: [
    {
      name: "a line is one pixel too wide",
      law: "fit",
      history: { constructed: "exact" },
      corrupt: replaceAt("widths", (reported: number[]) => reported.map((lineWidth) => lineWidth + 1)),
    },
    {
      name: "a long word is not broken",
      law: "fit",
      history: { constructed: "long word" },
      driver: measureFit((input) => {
        input.sourceElement.style.overflowWrap = "normal";
        return measureInlineTextLineWidths(input);
      }),
    },
    {
      name: "the text is not wrapped",
      law: "fit",
      history: { constructed: "exact" },
      driver: measureFit((input) => {
        input.sourceElement.style.whiteSpace = "nowrap";
        return measureInlineTextLineWidths(input);
      }),
    },
    {
      name: "a broken word's soft hyphen hangs past the edge",
      law: "fit",
      history: { constructed: "soft hyphen" },
      corrupt: replaceAt("widths", (reported: number[]) => [reported[0]!, SOFT_HYPHEN.width + WIDTHS.hyphen / 4, ...reported.slice(2)]),
    },
  ],
});

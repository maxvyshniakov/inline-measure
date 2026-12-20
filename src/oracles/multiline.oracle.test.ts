// @vitest-environment node
/**
 * This oracle owns how multiline measurement prepares a text and how narrow its box may become,
 * checked on what `collapseWhitespace`, `prepareWrapText` and `computeMultilineMinContentWidth`
 * return. It owns those three functions of `src/multiline-internal.ts`.
 *
 * ```ts
 * collapseWhitespace(" a\t\n b ") // → "a b ": collapsing it again changes nothing
 * collapseWhitespace("a\u00a0b\n\nc") // → still the tokens "a\u00a0b" and "c"
 * computeMultilineMinContentWidth({ ...prepareWrapText("aa bbbb c"), lines: 3, measureContent })
 * // → the width of "bbbb", rounded up
 * // → never less after more text is appended, at the same `lines`
 * ```
 *
 * `\s` is the wrong whitespace: it also matches the no-break space, so "10\u00a0km" would fall
 * apart into two tokens and two lines. And the widest run is not the widest word: "aa\u00a0bb" is
 * one run, "漢字" is two, and "co\u00adop" broken at its soft hyphen draws "co-".
 *
 * Three parts decide a width. Collapsing turns each run of collapsible whitespace into one space
 * and drops it at the start. The break opportunities (UAX #14) cut the text into runs. The line
 * budget says how many lines the runs may take.
 *
 * - Idempotence: for every text, collapsing a collapsed text returns it unchanged.
 * - Tokens: for every text, collapsing keeps the sequence of tokens between collapsible whitespace.
 * - Widest run: for every text and a budget with a line for each run, the width is the widest
 *   unbreakable run's, rounded up to a whole pixel. One pixel less and that run overflows.
 * - Monotonicity: for every text and every budget, appending text that does not collapse never
 *   makes the width smaller.
 *
 * The reference never runs a line breaker. `multiline-model.ts` builds each text from words and
 * separators whose breaks UAX #14 fixes, so it lists the runs from the construction. Widths are
 * per-character quarter pixels: sums are exact, and rounding up is visible.
 *
 * Limits: the grammar has letters, ideographs and the separators in `MARKS`, not all of UAX #14,
 * which `linebreak` answers for. Widths add up, so kerning is not covered. A hyphen is never wider
 * than the narrowest glyph, because with a wider one breaking at a soft hyphen can cost more than
 * not breaking. A text never ends in a soft hyphen. Budgets with fewer lines than runs are only
 * held to monotonicity; `multiline.test.ts` has examples of their widths.
 */
import { differs, oracleProperty, pass, violation } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import fc from "fast-check";
import { LineBreaker } from "linebreak";
import {
  collapseWhitespace,
  computeMultilineMinContentWidth,
  prepareWrapText,
} from "../multiline-internal";
import {
  COLLAPSIBLE,
  IDEOGRAPHS,
  LETTERS,
  MARKS,
  collapsedOf,
  splitAtWhitespace,
  textOf,
  tokensOf,
  unbreakableRuns,
  widestRunWidth,
  widthOf,
} from "./multiline-model";
import type { Mark, Text, Widths, Word } from "./multiline-model";

const FIXED_SEEDS = [7, 1729, 20261215];
const AUTHORITY = "Issue maxvyshniakov/inline-measure#7, Scope";

const whitespace = (minLength: number) =>
  fc.string({ unit: fc.constantFrom(...COLLAPSIBLE), minLength, maxLength: 4 });
const mark = fc.constantFrom(...(Object.keys(MARKS) as Mark[]));
const glyphs = fc.oneof(
  { weight: 3, arbitrary: fc.string({ unit: fc.constantFrom(...LETTERS), minLength: 1, maxLength: 6 }) },
  { weight: 1, arbitrary: fc.string({ unit: fc.constantFrom(...IDEOGRAPHS), minLength: 1, maxLength: 3 }) },
);
const word: fc.Arbitrary<Word> = fc.record({
  glyphs,
  after: fc.oneof(fc.record({ whitespace: whitespace(1) }), fc.record({ mark })),
});
const text: fc.Arbitrary<Text> = fc.record({
  leading: whitespace(0),
  words: fc.array(word, { maxLength: 8 }),
  trailing: whitespace(0),
});
const widths: fc.Arbitrary<Widths> = fc.record({
  i: fc.integer({ min: 4, max: 12 }),
  m: fc.integer({ min: 4, max: 40 }),
  W: fc.integer({ min: 4, max: 60 }),
  ideograph: fc.integer({ min: 4, max: 64 }),
  space: fc.integer({ min: 1, max: 20 }),
  hyphen: fc.integer({ min: 1, max: 4 }),
});

const WIDTHS: Widths = { i: 5, m: 13, W: 21, ideograph: 30, space: 6, hyphen: 3 };
const spaced = (value: string, run = " "): Word => ({ glyphs: value, after: { whitespace: run } });
const marked = (value: string, after: Mark): Word => ({ glyphs: value, after: { mark: after } });
const plain = (...words: Word[]): Text => ({ leading: "", words, trailing: "" });
const at = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((observation) => observation.checkpoint === checkpoint)?.value;
const replaceAt = (checkpoint: string, change: (value: never) => unknown) =>
  (trace: ReadonlyArray<Observation>) =>
    trace.map((observation) => observation.checkpoint === checkpoint
      ? { checkpoint, value: change(observation.value as never) }
      : observation);

// --- Collapsing ---------------------------------------------------------------------------------

const PADDED: Text = {
  leading: " \n ",
  words: [spaced("im", "\t\u2028 "), marked("W", "noBreakSpace"), spaced("m", "\r\n"), spaced("i")],
  trailing: " \f",
};

function collapseStates(history: Text) {
  const states: string[] = [];
  if (history.leading.length > 1) states.push("leading whitespace run");
  if (history.words.slice(0, -1).some(({ after }) => "mark" in after && after.mark === "noBreakSpace")) {
    states.push("no-break space");
  }
  return states;
}

const collapseHistories = {
  arbitrary: text,
  states: ["leading whitespace run", "no-break space"],
  runs: 200,
  fixedSeeds: FIXED_SEEDS,
  constructed: [{
    name: "padded text with a no-break space",
    enters: ["leading whitespace run", "no-break space"],
    build: () => PADDED,
  }],
};

const collapseTwice = (collapse: (value: string) => string) =>
  (history: Text, observe: (checkpoint: string, value: unknown) => void) => {
    const once = collapse(textOf(history));
    observe("collapsed once", once);
    observe("collapsed twice", collapse(once));
  };

oracleProperty({
  id: "collapse-idempotence",
  owns: ["src/multiline-internal.ts#collapseWhitespace"],
  law: {
    statement: "For every text, collapsing a collapsed text returns it unchanged.",
    authority: AUTHORITY,
    limits: "Does not say what the collapsed text is: returning every text as it came also passes here.",
  },
  histories: collapseHistories,
  model: () => "unchanged",
  reached: collapseStates,
  driver: collapseTwice(collapseWhitespace),
  check: (_, trace) =>
    differs("collapsed twice", "idempotence", at(trace, "collapsed twice"), at(trace, "collapsed once")) ?? pass,
  calibrations: [{
    name: "each call drops only one leading space",
    law: "idempotence",
    history: { constructed: "padded text with a no-break space" },
    driver: collapseTwice((value) => value.replace(/[\t\n\v\f\r\u2028\u2029]/g, " ").replace(/^ /, "")),
  }],
});

const collapseOnce = (collapse: (value: string) => string) =>
  (history: Text, observe: (checkpoint: string, value: unknown) => void) => {
    const collapsed = collapse(textOf(history));
    observe("collapsed", collapsed);
    observe("tokens", splitAtWhitespace(collapsed));
  };

oracleProperty({
  id: "collapse-tokens",
  owns: ["src/multiline-internal.ts#collapseWhitespace"],
  law: {
    statement: "For every text, collapsing turns each run of collapsible whitespace into one space, drops leading whitespace, and preserves the token sequence.",
    authority: AUTHORITY,
    limits: "Only tests the collapsible characters in COLLAPSIBLE and the marks in MARKS.",
  },
  histories: collapseHistories,
  model: (history) => ({ collapsed: collapsedOf(history), tokens: tokensOf(history) }),
  reached: collapseStates,
  driver: collapseOnce(collapseWhitespace),
  check: (_, trace, expected) =>
    differs("tokens", "token sequence", at(trace, "tokens"), expected.tokens)
    ?? differs("collapsed", "canonical whitespace collapse", at(trace, "collapsed"), expected.collapsed)
    ?? pass,
  calibrations: [
    {
      name: "a no-break space collapses like a space",
      law: "token sequence",
      history: { constructed: "padded text with a no-break space" },
      driver: collapseOnce((value) => value.replace(/\s+/g, " ")),
    },
    {
      name: "whitespace is removed instead of collapsed",
      law: "token sequence",
      history: { constructed: "padded text with a no-break space" },
      driver: collapseOnce((value) => value.replace(/[\t\n\v\f\r \u2028\u2029]+/g, "")),
    },
    {
      name: "multi-space runs are left uncollapsed",
      law: "canonical whitespace collapse",
      history: { constructed: "padded text with a no-break space" },
      driver: collapseOnce((value) => value.replace(/[\t\n\v\f\r\u2028\u2029]/g, " ").replace(/^ +/, "")),
    },
    {
      name: "the last token is lost",
      law: "token sequence",
      history: { constructed: "padded text with a no-break space" },
      corrupt: replaceAt("tokens", (tokens: string[]) => tokens.slice(0, -1)),
    },
  ],
});

// --- Widest run ---------------------------------------------------------------------------------

interface WidthHistory {
  text: Text;
  widths: Widths;
  /** Lines beyond one per run. */
  spareLines: number;
}

type Prepared = ReturnType<typeof prepareWrapText>;

const measure = (prepared: Prepared, lines: number, glyphWidths: Widths) =>
  computeMultilineMinContentWidth({
    normalized: prepared.normalized,
    opportunities: prepared.opportunities,
    lines,
    measureContent: (value) => widthOf(glyphWidths, value),
  });

const measureRuns = (prepare: (value: string) => Prepared) =>
  (history: WidthHistory, observe: (checkpoint: string, value: unknown) => void) => {
    const lines = Math.max(1, unbreakableRuns(history.text).length + history.spareLines);
    const prepared = prepare(textOf(history.text));
    observe("collapsed", prepared.collapsed);
    observe("width", measure(prepared, lines, history.widths));
  };

/** States name what the widest run ends in or contains, so a wrong cut there changes the answer. */
function widthStates({ text: history, widths: glyphWidths }: WidthHistory) {
  const runs = unbreakableRuns(history);
  const widest = Math.max(0, ...runs.map((run) => widthOf(glyphWidths, run)));
  const widestRuns = runs.filter((run) => widthOf(glyphWidths, run) === widest);
  const states: string[] = [];
  if (!Number.isInteger(widest)) states.push("fractional widest run");
  if (widestRuns.length > 0 && widestRuns.every((run) => run.includes(MARKS.noBreakSpace))) {
    states.push("widest run holds a no-break space");
  }
  const softHyphenated = history.words.slice(0, -1).some(({ after, glyphs: value }) =>
    "mark" in after
    && (after.mark === "softHyphen" || after.mark === "doubleSoftHyphen")
    && widestRuns.length === 1
    && widestRuns[0] === `${value}-`);
  if (softHyphenated) states.push("widest run ends at a soft hyphen");
  if (history.words.slice(0, -1).some(({ after }) => "mark" in after && after.mark === "doubleSoftHyphen")) {
    states.push("consecutive soft hyphens");
  }
  if (history.words.slice(0, -1).some(({ after }) => "whitespace" in after && after.whitespace.length > 1)) {
    states.push("mixed whitespace between words");
  }
  if (history.words.some(({ glyphs: value }) => value.length > 1 && (IDEOGRAPHS as readonly string[]).includes(value[0]!))) {
    states.push("adjacent ideographs");
  }
  return states;
}

const SOFT_HYPHEN: WidthHistory = {
  text: plain(marked("mW", "softHyphen"), spaced("ii")),
  widths: WIDTHS,
  spareLines: 0,
};
const DOUBLE_SOFT_HYPHEN: WidthHistory = {
  text: plain(marked("mW", "doubleSoftHyphen"), spaced("ii")),
  widths: WIDTHS,
  spareLines: 0,
};
const GLUED: WidthHistory = {
  text: plain(spaced("mi"), marked("W", "noBreakSpace"), spaced("W"), spaced("W")),
  widths: WIDTHS,
  spareLines: 1,
};
const WHITESPACE: WidthHistory = {
  text: { leading: "\n", words: [spaced("WW", "\t\n"), spaced("i", " \u2029 "), spaced("m")], trailing: " " },
  widths: WIDTHS,
  spareLines: 0,
};
const CJK: WidthHistory = {
  text: plain(marked("漢字語", "hyphen"), marked("i", "zeroWidthSpace"), marked("i", "wordJoiner"), spaced("i")),
  widths: WIDTHS,
  spareLines: 0,
};

oracleProperty({
  id: "widest-unbreakable-run",
  owns: ["src/multiline-internal.ts#prepareWrapText", "src/multiline-internal.ts#computeMultilineMinContentWidth"],
  law: {
    statement: "For every text and a line budget with a line for each unbreakable run, "
      + "the minimum width is the widest run's width, rounded up to a whole pixel.",
    authority: `${AUTHORITY}; break opportunities from UAX #14 (LB7, LB8, LB11, LB12, LB18, LB21, LB28, LB31)`,
    limits: "Letters, ideographs and the separators in MARKS; additive widths; a hyphen no wider than any "
      + "glyph; no soft hyphen at the end; budgets below one line per run are not judged.",
  },
  histories: {
    arbitrary: fc.record({ text, widths, spareLines: fc.integer({ min: 0, max: 3 }) }),
    states: [
      "fractional widest run",
      "widest run holds a no-break space",
      "widest run ends at a soft hyphen",
      "consecutive soft hyphens",
      "mixed whitespace between words",
      "adjacent ideographs",
    ],
    runs: 300,
    fixedSeeds: FIXED_SEEDS,
    constructed: [
      { name: "soft hyphen", enters: ["widest run ends at a soft hyphen", "fractional widest run"], build: () => SOFT_HYPHEN },
      { name: "consecutive soft hyphens", enters: ["consecutive soft hyphens", "widest run ends at a soft hyphen"], build: () => DOUBLE_SOFT_HYPHEN },
      { name: "no-break space", enters: ["widest run holds a no-break space"], build: () => GLUED },
      { name: "whitespace", enters: ["mixed whitespace between words"], build: () => WHITESPACE },
      { name: "ideographs", enters: ["adjacent ideographs"], build: () => CJK },
    ],
  },
  model: (history) => ({ collapsed: collapsedOf(history.text), width: widestRunWidth(history.text, history.widths) }),
  reached: widthStates,
  driver: measureRuns(prepareWrapText),
  check: (_, trace, expected) =>
    differs("width", "widest run", at(trace, "width"), expected.width)
    ?? differs("collapsed", "prepared collapsed text", at(trace, "collapsed"), expected.collapsed)
    ?? pass,
  calibrations: [
    {
      name: "the width is rounded down",
      law: "widest run",
      history: { constructed: "soft hyphen" },
      corrupt: replaceAt("width", (width: number) => width - 1),
    },
    {
      name: "the hyphen of a soft hyphen is not measured",
      law: "widest run",
      history: { constructed: "soft hyphen" },
      driver: measureRuns((value) => {
        const prepared = prepareWrapText(value);
        return { ...prepared, opportunities: prepared.opportunities.map(({ position }) => ({ position, softHyphen: false })) };
      }),
    },
    {
      name: "a soft hyphen is not an opportunity",
      law: "widest run",
      history: { constructed: "soft hyphen" },
      driver: measureRuns((value) => prepareWrapText(value.replaceAll(MARKS.softHyphen, ""))),
    },
    {
      name: "prepared collapsed strips soft hyphens",
      law: "prepared collapsed text",
      history: { constructed: "soft hyphen" },
      driver: measureRuns((value) => {
        const prepared = prepareWrapText(value);
        return { ...prepared, collapsed: prepared.normalized };
      }),
    },
    {
      name: "a line breaks at a no-break space",
      law: "widest run",
      history: { constructed: "no-break space" },
      driver: measureRuns((value) => prepareWrapText(value.replaceAll(MARKS.noBreakSpace, " "))),
    },
    {
      name: "whitespace is left uncollapsed",
      law: "widest run",
      history: { constructed: "whitespace" },
      driver: measureRuns((value) => {
        const breaker = new LineBreaker(value);
        const opportunities: { position: number; softHyphen: boolean }[] = [];
        for (let lineBreak = breaker.nextBreak(); lineBreak; lineBreak = breaker.nextBreak()) {
          opportunities.push({ position: lineBreak.position, softHyphen: false });
        }
        return { collapsed: value, normalized: value, opportunities };
      }),
    },
    {
      name: "ideographs do not break",
      law: "widest run",
      history: { constructed: "ideographs" },
      driver: measureRuns((value) => prepareWrapText([...value].join(MARKS.wordJoiner))),
    },
  ],
});

// --- Monotonicity -------------------------------------------------------------------------------

interface AppendHistory {
  text: Text;
  /** Words joined by marks only, so the appended text never collapses. */
  appended: readonly Word[];
  widths: Widths;
  lines: number;
}

const appendHistory: fc.Arbitrary<AppendHistory> = fc.record({
  text,
  appended: fc.array(fc.record({ glyphs, after: fc.record({ mark }) }), { minLength: 1, maxLength: 3 }),
  widths,
  lines: fc.integer({ min: 1, max: 6 }),
});

const measureAppend = (linesAfter: (lines: number) => number) =>
  (history: AppendHistory, observe: (checkpoint: string, value: unknown) => void) => {
    const before = textOf(history.text);
    observe("width before", measure(prepareWrapText(before), history.lines, history.widths));
    const after = before + textOf(plain(...history.appended));
    observe("width after", measure(prepareWrapText(after), linesAfter(history.lines), history.widths));
  };

oracleProperty({
  id: "append-monotonicity",
  owns: ["src/multiline-internal.ts#prepareWrapText", "src/multiline-internal.ts#computeMultilineMinContentWidth"],
  law: {
    statement: "For every text and line budget, appending text without collapsible whitespace never makes the minimum width smaller.",
    authority: AUTHORITY,
    limits: "A relation between two results, so it does not fix either one. Same grammar and additive widths as the widest-run law.",
  },
  histories: {
    arbitrary: appendHistory,
    states: ["fewer lines than runs", "empty text"],
    runs: 300,
    fixedSeeds: FIXED_SEEDS,
    constructed: [
      {
        name: "tight budget",
        enters: ["fewer lines than runs"],
        build: () => ({
          text: plain(spaced("WW"), spaced("WW"), spaced("WW")),
          appended: [marked("i", "hyphen")],
          widths: WIDTHS,
          lines: 2,
        }),
      },
      {
        name: "append to nothing",
        enters: ["empty text"],
        build: () => ({ text: plain(), appended: [marked("W", "hyphen")], widths: WIDTHS, lines: 1 }),
      },
    ],
  },
  model: () => "not smaller",
  reached: (history) => {
    const runs = unbreakableRuns(history.text).length;
    return [...(runs > history.lines ? ["fewer lines than runs"] : []), ...(runs === 0 ? ["empty text"] : [])];
  },
  driver: measureAppend((lines) => lines),
  check: (_, trace) => {
    const before = at(trace, "width before") as number;
    const after = at(trace, "width after") as number;
    return after >= before
      ? pass
      : violation("width after", `the width fell from ${before} to ${after}`, "monotonicity", { actual: after, expected: before });
  },
  calibrations: [
    {
      name: "appending buys an extra line",
      law: "monotonicity",
      history: { constructed: "tight budget" },
      driver: measureAppend((lines) => lines + 1),
    },
    {
      name: "the appended text replaces the width",
      law: "monotonicity",
      history: { constructed: "tight budget" },
      corrupt: replaceAt("width after", () => 1),
    },
  ],
});

// --- Preserving spaces (keepSpaces: true) -------------------------------------------------------

const KEEP_SPACES_TEXT: Text = {
  leading: "  \t",
  words: [
    spaced("im", "   "),
    marked("mW", "softHyphen"),
    spaced("ii", "\t "),
    marked("W", "doubleSoftHyphen"),
    spaced("m"),
  ],
  trailing: "  ",
};

function expectedKeepSpacesSoftHyphenPositions(raw: string): number[] {
  const positions: number[] = [];
  let stripped = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw.charCodeAt(i) === 0xad) {
      const normalizedPos = i - stripped;
      if (positions[positions.length - 1] !== normalizedPos) {
        positions.push(normalizedPos);
      }
      stripped += 1;
    }
  }
  return positions;
}

const prepareKeepSpaces = (prepare: (value: string) => Prepared) =>
  (history: Text, observe: (checkpoint: string, value: unknown) => void) => {
    const raw = textOf(history);
    const prepared = prepare(raw);
    observe("collapsed", prepared.collapsed);
    observe("normalized", prepared.normalized);
    observe("softHyphenPositions", prepared.opportunities.filter((o) => o.softHyphen).map((o) => o.position));
    observe("monotonic", prepared.opportunities.every((o, i) =>
      o.position >= 0
      && o.position <= prepared.normalized.length
      && (i === 0 || o.position > prepared.opportunities[i - 1]!.position)));
  };

oracleProperty({
  id: "prepare-keep-spaces",
  owns: ["src/multiline-internal.ts#prepareWrapText"],
  law: {
    statement: "With keepSpaces=true, prepareWrapText preserves all whitespace verbatim in collapsed, "
      + "strips only soft hyphens into normalized, and maps every soft-hyphen break opportunity to its normalized offset.",
    authority: "README, countInlineTextLines & measureInlineTextLineWidths: white-space: pre-wrap preserves spaces while breaking at soft hyphens",
    limits: "Uses the multiline-model grammar without line breaks inside paragraphs; UAX #14 non-soft-hyphen opportunities come from linebreak.",
  },
  histories: {
    arbitrary: fc.record({
      leading: fc.string({ unit: fc.constantFrom(" ", "\t"), minLength: 0, maxLength: 3 }),
      words: fc.array(fc.record({
        glyphs,
        after: fc.oneof(
          fc.record({ whitespace: fc.string({ unit: fc.constantFrom(" ", "\t"), minLength: 1, maxLength: 3 }) }),
          fc.record({ mark }),
        ),
      }), { maxLength: 8 }),
      trailing: fc.string({ unit: fc.constantFrom(" ", "\t"), minLength: 0, maxLength: 3 }),
    }),
    states: ["leading spaces", "multi-space run", "soft hyphen", "consecutive soft hyphens"],
    runs: 200,
    fixedSeeds: FIXED_SEEDS,
    constructed: [{
      name: "spaced text with soft hyphens",
      enters: ["leading spaces", "multi-space run", "soft hyphen", "consecutive soft hyphens"],
      build: () => KEEP_SPACES_TEXT,
    }],
  },
  model: (history) => {
    const raw = textOf(history);
    return {
      collapsed: raw,
      normalized: raw.replaceAll(MARKS.softHyphen, ""),
      softHyphenPositions: expectedKeepSpacesSoftHyphenPositions(raw),
    };
  },
  reached: (history) => {
    const states: string[] = [];
    if (history.leading.length > 0) states.push("leading spaces");
    if (history.words.slice(0, -1).some(({ after }) => "whitespace" in after && after.whitespace.length > 1)) {
      states.push("multi-space run");
    }
    if (history.words.slice(0, -1).some(({ after }) => "mark" in after && after.mark === "softHyphen")) {
      states.push("soft hyphen");
    }
    if (history.words.slice(0, -1).some(({ after }) => "mark" in after && after.mark === "doubleSoftHyphen")) {
      states.push("consecutive soft hyphens");
    }
    return states;
  },
  driver: prepareKeepSpaces((value) => prepareWrapText(value, true)),
  check: (_, trace, expected) =>
    differs("collapsed", "preserved whitespace", at(trace, "collapsed"), expected.collapsed)
    ?? differs("normalized", "stripped soft hyphens only", at(trace, "normalized"), expected.normalized)
    ?? differs("softHyphenPositions", "soft-hyphen offsets", at(trace, "softHyphenPositions"), expected.softHyphenPositions)
    ?? differs("monotonic", "strictly increasing offsets", at(trace, "monotonic"), true)
    ?? pass,
  calibrations: [
    {
      name: "keepSpaces is ignored and whitespace is collapsed",
      law: "preserved whitespace",
      history: { constructed: "spaced text with soft hyphens" },
      driver: prepareKeepSpaces((value) => prepareWrapText(value, false)),
    },
    {
      name: "soft hyphens stay in normalized",
      law: "stripped soft hyphens only",
      history: { constructed: "spaced text with soft hyphens" },
      driver: prepareKeepSpaces((value) => {
        const prepared = prepareWrapText(value, true);
        return { ...prepared, normalized: prepared.collapsed };
      }),
    },
    {
      name: "soft-hyphen opportunity flags are dropped",
      law: "soft-hyphen offsets",
      history: { constructed: "spaced text with soft hyphens" },
      driver: prepareKeepSpaces((value) => {
        const prepared = prepareWrapText(value, true);
        return {
          ...prepared,
          opportunities: prepared.opportunities.map(({ position }) => ({ position, softHyphen: false })),
        };
      }),
    },
  ],
});

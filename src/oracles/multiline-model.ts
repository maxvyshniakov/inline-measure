/**
 * The text grammar and the reference for `multiline.oracle.test.ts`.
 *
 * A text is built from words whose UAX #14 break opportunities follow from how they were built, so
 * the reference finds the unbreakable runs without a line breaker. It never imports production.
 */

/** The whitespace CSS `white-space: normal` collapses, plus the separators production folds in with it. */
export const COLLAPSIBLE = ["\t", "\n", "\v", "\f", "\r", " ", "\u2028", "\u2029"] as const;

/** What can stand between two words, other than collapsible whitespace. */
export const MARKS = {
  /** HY: break after, the hyphen stays on the line. */
  hyphen: "-",
  /** ZW: break after, no width. */
  zeroWidthSpace: "\u200b",
  /** Soft hyphen: break after, and a line that ends there shows a hyphen. */
  softHyphen: "\u00ad",
  /** Consecutive soft hyphens collapse to one break opportunity at the same normalized offset. */
  doubleSoftHyphen: "\u00ad\u00ad",
  /** GL: no break, and not collapsible although `\s` matches it. */
  noBreakSpace: "\u00a0",
  /** WJ: no break, no width. */
  wordJoiner: "\u2060",
} as const;

export type Mark = keyof typeof MARKS;

/** Letters never break inside a word; ideographs break between any two. */
export const LETTERS = ["i", "m", "W"] as const;
export const IDEOGRAPHS = ["漢", "字", "語"] as const;

export interface Word {
  /** Letters only, or ideographs only. */
  glyphs: string;
  /** What follows when another word does: a mark, or a run of collapsible whitespace. */
  after: { mark: Mark } | { whitespace: string };
}

export interface Text {
  leading: string;
  words: readonly Word[];
  trailing: string;
}

/** Glyph widths in quarter pixels, so sums are exact and results still need rounding up. */
export interface Widths {
  i: number;
  m: number;
  W: number;
  ideograph: number;
  space: number;
  /** At most the narrowest glyph, so ending a line at a soft hyphen never costs more than going on. */
  hyphen: number;
}

const separator = (after: Word["after"]) => "mark" in after ? MARKS[after.mark] : after.whitespace;

export function textOf({ leading, trailing, words }: Text) {
  const body = words.map((word, index) =>
    index === words.length - 1 ? word.glyphs : word.glyphs + separator(word.after));
  return leading + body.join("") + trailing;
}

/** The measured environment, shared by the driver and the reference: each character has its own width. */
export function widthOf(widths: Widths, value: string) {
  let quarters = 0;
  for (const character of value) {
    if (character === "i" || character === "m" || character === "W") quarters += widths[character];
    else if ((IDEOGRAPHS as readonly string[]).includes(character)) quarters += widths.ideograph;
    else if (character === MARKS.hyphen) quarters += widths.hyphen;
    else if (character === MARKS.noBreakSpace) quarters += widths.space;
    else if ((COLLAPSIBLE as readonly string[]).includes(character)) quarters += widths.space;
    else if (character !== MARKS.zeroWidthSpace && character !== MARKS.wordJoiner) {
      throw new Error(`no width for U+${character.codePointAt(0)!.toString(16)}`);
    }
  }
  return quarters / 4;
}

/** Every unbreakable run, as it is drawn when the line breaks at every opportunity. */
export function unbreakableRuns({ words }: Text) {
  const runs: string[] = [];
  let run = "";
  words.forEach((word, index) => {
    const ideographs = (IDEOGRAPHS as readonly string[]).includes(word.glyphs[0]!);
    [...word.glyphs].forEach((glyph, position) => {
      if (ideographs && position > 0) {
        runs.push(run);
        run = "";
      }
      run += glyph;
    });
    if (index === words.length - 1) return;
    const mark = "mark" in word.after ? word.after.mark : undefined;
    if (mark === "noBreakSpace" || mark === "wordJoiner") {
      run += MARKS[mark];
      return;
    }
    if (mark === "hyphen" || mark === "softHyphen" || mark === "doubleSoftHyphen") run += MARKS.hyphen;
    runs.push(run);
    run = "";
  });
  if (run !== "") runs.push(run);
  return runs;
}

export function widestRunWidth(text: Text, widths: Widths) {
  return Math.ceil(Math.max(0, ...unbreakableRuns(text).map((run) => widthOf(widths, run))));
}

/** The text's non-whitespace tokens, from how it was built: marks join, collapsible whitespace separates. */
export function tokensOf({ words }: Text) {
  const tokens: string[] = [];
  let token = "";
  words.forEach((word, index) => {
    token += word.glyphs;
    if (index < words.length - 1 && "mark" in word.after) {
      token += MARKS[word.after.mark];
      return;
    }
    tokens.push(token);
    token = "";
  });
  return tokens;
}

/** The canonical collapsed string: internal collapsible runs become one space, leading drops, trailing becomes one space if non-empty. */
export function collapsedOf(history: Text) {
  const tokens = tokensOf(history);
  return tokens.length === 0 ? "" : tokens.join(" ") + (history.trailing.length > 0 ? " " : "");
}

/** Splits an observed string at collapsible whitespace, character by character. */
export function splitAtWhitespace(value: string) {
  const tokens: string[] = [];
  let token = "";
  for (const character of value) {
    if (!(COLLAPSIBLE as readonly string[]).includes(character)) {
      token += character;
    } else if (token !== "") {
      tokens.push(token);
      token = "";
    }
  }
  if (token !== "") tokens.push(token);
  return tokens;
}

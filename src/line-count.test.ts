import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countInlineTextLines,
  measureInlineTextLineWidths,
  type InlineTextLineCountInput,
} from "./multiline";

const originalGetContext = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  document.body.replaceChildren();
});

/** Characters the last count measured. */
let measured = 0;

/** Every character is as wide as half the font size: 10px at 20px. */
function setUp(
  text: string,
  width: number,
  style: Partial<CSSStyleDeclaration>,
  options: Partial<InlineTextLineCountInput>,
  element: string,
): InlineTextLineCountInput {
  measured = 0;
  const context = {
    font: "",
    measureText(value: string) {
      measured += value.length;
      const size = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 0);
      return { width: (value.length * size) / 2 };
    },
  };
  HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as typeof originalGetContext;
  const sourceElement = document.createElement(element);
  Object.assign(sourceElement.style, { fontSize: "20px", fontFamily: "Test", whiteSpace: "pre-wrap", ...style });
  document.body.append(sourceElement);
  return { sourceElement, text, width, ...options };
}

function count(
  text: string,
  width: number,
  style: Partial<CSSStyleDeclaration> = {},
  options: Partial<InlineTextLineCountInput> = {},
  element = "textarea",
) {
  return countInlineTextLines(setUp(text, width, style, options, element));
}

function widths(
  text: string,
  width: number,
  style: Partial<CSSStyleDeclaration> = {},
  options: Partial<InlineTextLineCountInput> = {},
  element = "textarea",
) {
  return measureInlineTextLineWidths(setUp(text, width, style, options, element));
}

describe("countInlineTextLines", () => {
  it("wraps between words and lets trailing spaces hang", () => {
    expect(count("aaaa bbbb", 90)).toBe(1);
    expect(count("aaaa bbbb", 89)).toBe(2);
    expect(count("aaaa     bbbb", 40)).toBe(2);
    expect(count("aa bb cc dd", 50)).toBe(2);
  });

  it("lets tabs hang at the end of a line where white-space keeps them", () => {
    expect(count("aaaa\tbbbb", 40)).toBe(2);
    expect(count("aaaa\tbbbb", 40, { overflowWrap: "anywhere" })).toBe(2);
    expect(count("aaaa \t bbbb", 40, { overflowWrap: "anywhere" })).toBe(2);
  });

  it("counts line breaks and blank lines where white-space keeps them", () => {
    expect(count("a\n\nb", 100)).toBe(3);
    expect(count("a\r\nb\n", 100)).toBe(3);
    expect(count("", 100)).toBe(1);
    expect(count("a\n\nb", 100, { whiteSpace: "pre-line" })).toBe(3);
    expect(count("a\n\nb", 100, { whiteSpace: "normal" })).toBe(1);
    expect(count(" \n ", 100, { whiteSpace: "normal" })).toBe(0);
  });

  it("drops the empty last line outside a textarea", () => {
    const inDiv = (text: string, whiteSpace = "pre-wrap") => count(text, 100, { whiteSpace }, {}, "div");
    expect(inDiv("")).toBe(0);
    expect(inDiv("a\n")).toBe(1);
    expect(inDiv("a\n", "pre")).toBe(1);
    expect(inDiv("a\n", "pre-line")).toBe(1);
    expect(inDiv("a\n\n")).toBe(2);
    expect(inDiv("\na")).toBe(2);
  });

  it("gives spaces that CSS keeps a line", () => {
    expect(count("\u00a0", 100, { whiteSpace: "normal" })).toBe(1);
    expect(count("\u3000", 100, { whiteSpace: "normal" })).toBe(1);
  });

  it("ends without room for a character", () => {
    for (const width of [0, -24, Number.NaN]) {
      expect(count(" a", width, { overflowWrap: "break-word" })).toBe(2);
      expect(count("ab", width, { overflowWrap: "break-word" })).toBe(2);
      expect(count("ab cd", width)).toBe(2);
    }
  });

  it("collapses spaces where white-space does", () => {
    expect(count("a    b", 30, { whiteSpace: "normal" })).toBe(1);
    expect(count("a    b", 30)).toBe(2);
  });

  it("does not wrap where white-space forbids it", () => {
    expect(count("aaaa bbbb", 40, { whiteSpace: "nowrap" })).toBe(1);
    expect(count("aaaa bbbb\ncccc", 40, { whiteSpace: "pre" })).toBe(2);
  });

  it("breaks a word longer than the line only when overflow-wrap allows it", () => {
    expect(count("aaaaaaaaaa", 40)).toBe(1);
    expect(count("aaaaaaaaaa", 40, { overflowWrap: "break-word" })).toBe(3);
    expect(count("b aaaaaaaaaa b", 40, { overflowWrap: "break-word" })).toBe(4);
    expect(count("aaa", 4, { overflowWrap: "break-word" })).toBe(3);
    expect(count("a".repeat(100), 40, { overflowWrap: "anywhere" })).toBe(25);
    expect(count("a".repeat(101), 40, { overflowWrap: "anywhere" })).toBe(26);
    expect(count("a".repeat(1000), 300, { wordBreak: "break-word" })).toBe(34);
  });

  it("does not split a surrogate pair", () => {
    expect(count("😀😀😀", 30, { overflowWrap: "break-word" })).toBe(3);
    expect(count("😀😀", 5, { overflowWrap: "break-word" })).toBe(2);
  });

  it("does not measure a long word whole for each of its lines", () => {
    const length = 20_000;
    expect(count("a".repeat(length), 400, { overflowWrap: "break-word" })).toBe(length / 40);
    expect(measured).toBeLessThan(length * 12);
  });

  it("counts for another font size", () => {
    expect(count("aaaa bbbb", 90, {}, { fontSize: 30 })).toBe(2);
    expect(count("aaaa bbbb", 45, {}, { fontSize: 10 })).toBe(1);
  });

  it("stops past maxLines", () => {
    expect(count("a b c d e f", 10, {}, { maxLines: 2 })).toBe(3);
    expect(count("a\nb\nc\nd", 10, {}, { maxLines: 2 })).toBe(3);
    expect(count("a b", 10, {}, { maxLines: 2 })).toBe(2);
    expect(count("aaaaaaaaaa", 10, { overflowWrap: "break-word" }, { maxLines: 2 })).toBe(3);
    expect(count("a\nb\nc\nd", 10, { whiteSpace: "pre" }, { maxLines: 2 })).toBe(3);
    expect(count("a", 10, {}, { maxLines: 0 })).toBe(1);
  });

  it("shows a soft hyphen only where the line breaks at it", () => {
    expect(count("aaa\u00adbbb", 60)).toBe(1);
    expect(count("aaa\u00adbbb", 40)).toBe(2);
  });

  it("leaves room for the hyphen of a soft hyphen after breaking a word", () => {
    // Firefox draws aaaa|aaa|a-|bbbb|b; Chromium also takes five lines.
    expect(count("aaaaaaaa\u00adbbbbb", 45, { overflowWrap: "anywhere" })).toBe(5);
    expect(count("aaaaaa\u00adbb", 45, { overflowWrap: "anywhere" })).toBe(2);
  });
});

describe("measureInlineTextLineWidths", () => {
  it("gives each line the width of what it draws, without the spaces that hang", () => {
    expect(widths("aaaa bbbb", 90)).toEqual([90]);
    expect(widths("aaaa bbbb", 89)).toEqual([40, 40]);
    expect(widths("aaaa     bbbb", 40)).toEqual([40, 40]);
    expect(widths("aa bb cc dd", 50)).toEqual([50, 50]);
    expect(widths("aa bb cc d", 50)).toEqual([50, 40]);
  });

  it("leaves out tabs that hang at the end of a line", () => {
    expect(widths("aaaa\tbbbb", 40)).toEqual([40, 40]);
    expect(widths("aaaa\tbbbb", 40, { overflowWrap: "anywhere" })).toEqual([40, 40]);
    expect(widths("aaaa \t bbbb", 40, { overflowWrap: "anywhere" })).toEqual([40, 40]);
    expect(widths("aa\tbb", 100)).toEqual([50]);
  });

  it("gives a blank line 0 where white-space keeps it", () => {
    expect(widths("a\n\nbb", 100)).toEqual([10, 0, 20]);
    expect(widths("a\r\nb\n", 100)).toEqual([10, 10, 0]);
    expect(widths("", 100)).toEqual([0]);
    expect(widths("   ", 100)).toEqual([0]);
    expect(widths("a\n\nb", 100, { whiteSpace: "normal" })).toEqual([30]);
    expect(widths(" \n ", 100, { whiteSpace: "normal" })).toEqual([]);
    expect(widths("a\n", 100, {}, {}, "div")).toEqual([10]);
  });

  it("draws a hyphen only where the line breaks at a soft hyphen", () => {
    expect(widths("aaa\u00adbbb", 60)).toEqual([60]);
    expect(widths("aaa\u00adbbb", 40)).toEqual([40, 30]);
    expect(widths("aaaaaaaa\u00adbbbbb", 45, { overflowWrap: "anywhere" })).toEqual([40, 30, 20, 40, 10]);
  });

  it("splits a long word only where overflow-wrap allows it", () => {
    expect(widths("aaaaaaaaaa", 40)).toEqual([100]);
    expect(widths("aaaaaaaaaa", 40, { overflowWrap: "break-word" })).toEqual([40, 40, 20]);
    expect(widths("b aaaaaaaaaa b", 40, { overflowWrap: "anywhere" })).toEqual([10, 40, 40, 40]);
  });

  it("does not wrap where white-space forbids it", () => {
    expect(widths("aaaa bbbb", 40, { whiteSpace: "nowrap" })).toEqual([90]);
    expect(widths("aaaa  bbbb ", 40, { whiteSpace: "nowrap" })).toEqual([90]);
    expect(widths("aaaa bbbb\ncccc", 40, { whiteSpace: "pre" })).toEqual([90, 40]);
  });

  it("breaks between ideographs", () => {
    expect(widths("漢字語", 25)).toEqual([20, 10]);
    expect(widths("漢字語 abc", 45)).toEqual([30, 30]);
  });

  it("wraps right-to-left and mixed text in logical order", () => {
    expect(widths("שלום עולם", 45)).toEqual([40, 40]);
    expect(widths("abc שלום de", 80)).toEqual([80, 20]);
  });

  it("measures for another font size", () => {
    expect(widths("aaaa bbbb", 90, {}, { fontSize: 30 })).toEqual([60, 60]);
  });

  it("stops at maxLines", () => {
    expect(widths("a b c d e f", 10, {}, { maxLines: 2 })).toEqual([10, 10]);
    expect(widths("a\nb\nc\nd", 10, { whiteSpace: "pre" }, { maxLines: 2 })).toEqual([10, 10]);
    expect(widths("aaaaaaaaaa", 10, { overflowWrap: "break-word" }, { maxLines: 2 })).toEqual([10, 10]);
    expect(widths("a", 10, {}, { maxLines: 0 })).toEqual([]);
  });

  it("gives as many widths as countInlineTextLines counts lines", () => {
    const cases: Array<[string, number, Partial<CSSStyleDeclaration>, Partial<InlineTextLineCountInput>]> = [
      ["aa bb cc dd", 50, {}, {}],
      ["a\n\nb\n", 100, {}, {}],
      ["aaa\u00adbbb ccc", 40, { overflowWrap: "anywhere" }, {}],
      ["a".repeat(101), 40, { overflowWrap: "anywhere" }, {}],
      ["ab cd", 0, {}, {}],
      ["a b c d e f", 10, {}, { maxLines: 3 }],
      ["aaaa bbbb\ncccc", 40, { whiteSpace: "pre-line" }, {}],
    ];
    for (const [text, width, style, options] of cases) {
      const lines = count(text, width, style, options);
      expect(widths(text, width, style, options)).toHaveLength(Math.min(lines, options.maxLines ?? lines));
    }
  });
});

function setUpProportional(
  text: string,
  width: number,
  charWidths: Record<string, number>,
  style: Partial<CSSStyleDeclaration> = {},
  options: Partial<InlineTextLineCountInput> = {},
  element = "textarea",
): InlineTextLineCountInput {
  const context = {
    font: "",
    measureText(value: string) {
      let total = 0;
      for (const ch of value) total += charWidths[ch] ?? 10;
      return { width: total };
    },
  };
  HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as typeof originalGetContext;
  const sourceElement = document.createElement(element);
  Object.assign(sourceElement.style, { fontSize: "20px", fontFamily: "Test", whiteSpace: "pre-wrap", ...style });
  document.body.append(sourceElement);
  return { sourceElement, text, width, ...options };
}

describe("blind-review regression falsifiers (F1-F6, F9-F10)", () => {
  it("F1: does not wrap when continuing past a soft hyphen fits in proportional fonts", () => {
    const charWidths = { i: 4, "-": 8 };
    expect(countInlineTextLines(setUpProportional("a bbbb\u00adi", 65, charWidths, { overflowWrap: "normal" }))).toBe(1);
    expect(measureInlineTextLineWidths(setUpProportional("a bbbb\u00adi", 65, charWidths, { overflowWrap: "normal" }))).toEqual([64]);
    expect(countInlineTextLines(setUpProportional("aaaa\u00adi", 45, charWidths, { overflowWrap: "anywhere" }))).toBe(1);
    expect(measureInlineTextLineWidths(setUpProportional("aaaa\u00adi", 45, charWidths, { overflowWrap: "anywhere" }))).toEqual([44]);
    expect(countInlineTextLines(setUpProportional("aaaaaaaa\u00adi", 45, charWidths, { overflowWrap: "anywhere" }))).toBe(2);
    expect(measureInlineTextLineWidths(setUpProportional("aaaaaaaa\u00adi", 45, charWidths, { overflowWrap: "anywhere" }))).toEqual([40, 44]);
  });

  it("F2: trims trailing spaces/tabs on mid-word overflow-wrap breaks when UAX #14 suppresses space breaks", () => {
    const charWidths = { "\u2060": 0 };
    expect(measureInlineTextLineWidths(setUpProportional("aaaa   !bbbbbbbbbb", 50, charWidths, { overflowWrap: "anywhere" }))).toEqual([40, 10, 50, 50]);
    expect(measureInlineTextLineWidths(setUpProportional("aa   \u2060bb", 40, charWidths, { overflowWrap: "anywhere" }))).toEqual([20, 20]);
  });

  it("F3: drops trailing and whitespace-only lines in pre-line on non-textarea elements", () => {
    expect(count("a\n   ", 100, { whiteSpace: "pre-line" }, {}, "div")).toBe(1);
    expect(widths("a\n   ", 100, { whiteSpace: "pre-line" }, {}, "div")).toEqual([10]);
    expect(count("   ", 100, { whiteSpace: "pre-line" }, {}, "div")).toBe(0);
    expect(widths("   ", 100, { whiteSpace: "pre-line" }, {}, "div")).toEqual([]);
  });

  it("F4: does not split grapheme clusters in overflow-wrap or soft-hyphen backup", () => {
    const charWidths = { "\u0301": 0, "\u200d": 0 };
    expect(countInlineTextLines(setUpProportional("e\u0301", 0, charWidths, { overflowWrap: "anywhere" }))).toBe(1);
    expect(measureInlineTextLineWidths(setUpProportional("e\u0301", 0, charWidths, { overflowWrap: "anywhere" }))).toEqual([10]);
    expect(countInlineTextLines(setUpProportional("aaae\u0301\u00adbbbb", 45, charWidths, { overflowWrap: "anywhere" }))).toBe(3);
    expect(measureInlineTextLineWidths(setUpProportional("aaae\u0301\u00adbbbb", 45, charWidths, { overflowWrap: "anywhere" }))).toEqual([30, 20, 40]);
    expect(countInlineTextLines(setUpProportional("👨‍👩‍👧‍👦", 0, charWidths, { overflowWrap: "anywhere" }))).toBe(1);
    expect(countInlineTextLines(setUpProportional("🇺🇦", 0, charWidths, { overflowWrap: "anywhere" }))).toBe(1);
  });

  it("F5: clamps negative and NaN maxLines consistently across count and widths", () => {
    expect(count("a\nb", 100, { whiteSpace: "pre" }, { maxLines: -5 })).toBe(1);
    expect(widths("a\nb", 100, { whiteSpace: "pre" }, { maxLines: -5 })).toEqual([]);
    expect(count("a\nb", 100, { whiteSpace: "pre-wrap" }, { maxLines: -5 })).toBe(1);
    expect(widths("a\nb", 100, { whiteSpace: "pre-wrap" }, { maxLines: -5 })).toEqual([]);
    expect(count("a\nb", 100, { whiteSpace: "pre" }, { maxLines: Number.NaN })).toBe(2);
    expect(widths("a\nb", 100, { whiteSpace: "pre" }, { maxLines: Number.NaN })).toEqual([10, 10]);
    expect(count("a\nb", 100, { whiteSpace: "pre-wrap" }, { maxLines: Number.NaN })).toBe(2);
    expect(widths("a\nb", 100, { whiteSpace: "pre-wrap" }, { maxLines: Number.NaN })).toEqual([10, 10]);
  });

  it("F6: applies fontSize override cleanly when computed.fontSize is empty and ignores non-positive/NaN fontSize", () => {
    let seenFont = "";
    const context = {
      set font(value: string) {
        seenFont = value;
      },
      get font() {
        return seenFont;
      },
      measureText(value: string) {
        return { width: value.length * 10 };
      },
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as typeof originalGetContext;
    const sourceElement = document.createElement("textarea");
    const spy = vi.spyOn(window, "getComputedStyle").mockReturnValue({
      font: "",
      fontStyle: "normal",
      fontVariant: "normal",
      fontWeight: "normal",
      fontStretch: "normal",
      fontSize: "",
      fontFamily: "Test",
      fontKerning: "auto",
      fontVariantCaps: "normal",
      letterSpacing: "normal",
      whiteSpace: "pre-wrap",
      overflowWrap: "normal",
      wordBreak: "normal",
      textTransform: "none",
    } as CSSStyleDeclaration);
    try {
      countInlineTextLines({ sourceElement, text: "aaaa", width: 100, fontSize: 30 });
      expect(seenFont).toBe("30px Test");
      countInlineTextLines({ sourceElement, text: "aaaa", width: 100, fontSize: -10 });
      expect(seenFont).toBe("16px Test");
      countInlineTextLines({ sourceElement, text: "aaaa", width: 100, fontSize: Number.NaN });
      expect(seenFont).toBe("16px Test");
    } finally {
      spy.mockRestore();
    }
  });

  it("F9: treats word-break: break-all as overflow-wrap: break-word", () => {
    expect(count("aa bbbbbbbb", 60, { whiteSpace: "normal", wordBreak: "break-all" }, {}, "div")).toBe(3);
    expect(widths("aa bbbbbbbb", 60, { whiteSpace: "normal", wordBreak: "break-all" }, {}, "div")).toEqual([20, 60, 20]);
  });

  it("F10: treats all collapsible whitespace characters consistently with collapseWhitespace", () => {
    expect(count("\f", 100, { whiteSpace: "normal" })).toBe(0);
    expect(widths("\f", 100, { whiteSpace: "normal" })).toEqual([]);
    expect(count("\u2028", 100, { whiteSpace: "nowrap" })).toBe(0);
    expect(widths("\u2028", 100, { whiteSpace: "nowrap" })).toEqual([]);
  });
});

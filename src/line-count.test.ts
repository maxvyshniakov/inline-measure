import { afterEach, describe, expect, it, vi } from "vitest";
import { countInlineTextLines, type InlineTextLineCountInput } from "./multiline";

const originalGetContext = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  document.body.replaceChildren();
});

/** Characters the last count measured. */
let measured = 0;

/** Every character is as wide as half the font size: 10px at 20px. */
function count(
  text: string,
  width: number,
  style: Partial<CSSStyleDeclaration> = {},
  options: Partial<InlineTextLineCountInput> = {},
  element = "textarea",
) {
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
  return countInlineTextLines({ sourceElement, text, width, ...options });
}

describe("countInlineTextLines", () => {
  it("wraps between words and lets trailing spaces hang", () => {
    expect(count("aaaa bbbb", 90)).toBe(1);
    expect(count("aaaa bbbb", 89)).toBe(2);
    expect(count("aaaa     bbbb", 40)).toBe(2);
    expect(count("aa bb cc dd", 50)).toBe(2);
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
});

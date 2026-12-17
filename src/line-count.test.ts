import { afterEach, describe, expect, it, vi } from "vitest";
import { countInlineTextLines, type InlineTextLineCountInput } from "./multiline";

const originalGetContext = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  document.body.replaceChildren();
});

/** Every character is as wide as half the font size: 10px at 20px. */
function count(
  text: string,
  width: number,
  style: Partial<CSSStyleDeclaration> = {},
  options: Partial<InlineTextLineCountInput> = {},
) {
  const context = {
    font: "",
    measureText(value: string) {
      const size = Number(/([\d.]+)px/.exec(this.font)?.[1] ?? 0);
      return { width: (value.length * size) / 2 };
    },
  };
  HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as typeof originalGetContext;
  const sourceElement = document.createElement("div");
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
  });

  it("counts for another font size", () => {
    expect(count("aaaa bbbb", 90, {}, { fontSize: 30 })).toBe(2);
    expect(count("aaaa bbbb", 45, {}, { fontSize: 10 })).toBe(1);
  });

  it("stops past maxLines", () => {
    expect(count("a b c d e f", 10, {}, { maxLines: 2 })).toBe(3);
    expect(count("a\nb\nc\nd", 10, {}, { maxLines: 2 })).toBe(3);
    expect(count("a b", 10, {}, { maxLines: 2 })).toBe(2);
  });

  it("shows a soft hyphen only where the line breaks at it", () => {
    expect(count("aaa\u00adbbb", 60)).toBe(1);
    expect(count("aaa\u00adbbb", 40)).toBe(2);
  });
});

import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCanvasTextMeasurer,
  createInlineMeasurementRoot,
  createInlineTextMeasurementNode,
  getHorizontalBoxWidth,
  measureInlineElementWidth,
  measureInlineTextWidth,
  parseCssPixelValue,
} from "./index";
import { applyTextTransform } from "./internal";
import { clearInlineMeasurementCacheForTests } from "./testing";

const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
const originalGetContext = HTMLCanvasElement.prototype.getContext;

afterEach(() => {
  if (originalOffsetWidth) {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", originalOffsetWidth);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  }
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  clearInlineMeasurementCacheForTests();
  vi.restoreAllMocks();
});

function stubCanvasMeasurement(widthPerCharacter: number) {
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
    font: "",
    measureText: (value: string) => ({ width: value.length * widthPerCharacter }),
  })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

/** Each measuring root put into the page costs one forced style and layout pass. */
function countMeasuringPasses() {
  const append = vi.spyOn(document.body, "appendChild");
  return () => append.mock.calls.filter(([node]) => (node as HTMLElement).style.left === "-9999px").length;
}

function tabularSource() {
  stubCanvasMeasurement(5);
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get() { return (this.textContent?.length ?? 0) * 7; },
  });
  const source = document.createElement("span");
  source.className = "tabular-nums";
  document.body.append(source);
  return { source, measure: (text: string) => measureInlineTextWidth({ sourceElement: source, text }) };
}

describe("inline-measure", () => {
  it("preserves optical sizing and word spacing on exact text nodes", () => {
    const source = document.createElement("span");
    source.style.fontOpticalSizing = "none";
    source.style.wordSpacing = "3px";
    document.body.append(source);
    const node = createInlineTextMeasurementNode({ sourceElement: source, text: "In progress" });
    expect(node.style.fontOpticalSizing).toBe("none");
    expect(node.style.wordSpacing).toBe("3px");
    source.remove();
  });

  it("reuses canvas state for repeated measurements and restores interleaved styles", () => {
    const values: Record<string, string> = {
      font: "10px sans-serif", fontKerning: "auto", fontStretch: "normal",
      fontVariantCaps: "normal", letterSpacing: "0px",
    };
    const writes: string[] = [];
    const context = {
      measureText(value: string) {
        return { width: value.length * Number.parseFloat(values.font!) + Number.parseFloat(values.letterSpacing!) };
      },
    };
    for (const property of Object.keys(values)) Object.defineProperty(context, property, {
      get: () => values[property],
      set: (value: string) => { writes.push(property); values[property] = value; },
    });
    HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const styled = createCanvasTextMeasurer({
      font: "16px Inter", fontKerning: "none", fontStretch: "normal",
      fontVariantCaps: "small-caps", letterSpacing: "1px",
    } as CSSStyleDeclaration);
    const normal = createCanvasTextMeasurer("20px Inter");

    expect(styled("AB")).toBe(33);
    const firstWrites = writes.length;
    expect(styled("CD")).toBe(33);
    expect(writes).toHaveLength(firstWrites);
    expect(normal("AB")).toBe(40);
    expect(styled("AB")).toBe(33);
    expect(values).toMatchObject({ fontKerning: "none", fontVariantCaps: "small-caps", letterSpacing: "1px" });
  });

  it("measures text with a fast canvas path and includes inline chrome", () => {
    stubCanvasMeasurement(8);
    const source = document.createElement("span");
    source.style.paddingLeft = "3px";
    source.style.paddingRight = "5px";
    document.body.append(source);

    const width = measureInlineTextWidth({
      accuracy: "fast",
      sourceElement: source,
      text: "Asset",
    });

    expect(width).toBe(48);
    source.remove();
  });

  it("capitalizes Unicode words per CSS Text Level 3 without altering interior letter case", () => {
    const cases: ReadonlyArray<readonly [input: string, expected: string]> = [
      ["їжак світ", "Їжак Світ"],
      ["«привіт» — світ!", "«Привіт» — Світ!"],
      ["don't été", "Don't Été"],
      ["Don't été", "Don't Été"],
      ["Don'T éTÉ", "Don'T ÉTÉ"],
      ["dON'T ÉTÉ", "DON'T ÉTÉ"],
      ["l'arbre d\u2019été", "L'arbre D\u2019été"],
      ["o'connor john's", "O'connor John's"],
      ["iPhone mcDonald", "IPhone McDonald"],
      ["state-of-the-art", "State-Of-The-Art"],
      ["(hello) [world] \"quoted\" 'single'", "(Hello) [World] \"Quoted\" 'Single'"],
      ["foo_bar _leading 123abc 123_abc 123-abc", "Foo_bar _Leading 123abc 123_abc 123-Abc"],
      ["3.14a 3,14a 123.abc 123'abc", "3.14a 3,14a 123.Abc 123'Abc"],
      ["e\u0301t\u00e9 \u0301abc co\u00adoperation", "E\u0301t\u00e9 \u0301Abc Co\u00adoperation"],
      ["αβγ δεζ", "Αβγ Δεζ"],
      ["i\u0307stanbul ısparta", "I\u0307stanbul Isparta"],
      ["ßeta ﬁsh ǆungla", "Sseta Fish ǅungla"],
      ["თბილისი", "თბილისი"],
      ["\u{10428}\u{10429} \u{1042a}", "\u{10400}\u{10429} \u{10402}"],
      ["\ud800abc", "\ud800Abc"],
      ["日本語 abcテスト テストabc", "日本語 Abcテスト テストAbc"],
      ["\u1fbeabc", "\u0399abc"],
      ["\u1fb2 \u1fb4 \u1fb7", "\u1fba\u0345 \u0386\u0345 \u0391\u0342\u0345"],
      ["\u0587\u0561 \ufb13\u0561", "\u0535\u0582\u0561 \u0544\u0576\u0561"],
      ["foo:bar", "Foo:Bar"],
      ["a:b", "A:B"],
      ["їжак:світ", "Їжак:Світ"],
      ["a\u05d0b a\u0627b 123\u0627abc", "A\u05d0b A\u0627b 123\u0627abc"],
      ["", ""],
    ];

    for (const [input, expected] of cases) {
      expect(applyTextTransform(input, "capitalize")).toBe(expected);
    }

    const originalSegmenter = Object.getOwnPropertyDescriptor(Intl, "Segmenter");
    Object.defineProperty(Intl, "Segmenter", { configurable: true, value: undefined });
    try {
      for (const [input, expected] of cases) {
        expect(applyTextTransform(input, "capitalize")).toBe(expected);
      }
      const underscores = `${"_".repeat(5000)} `;
      const unicodeUnderscores = `${"_".repeat(5000)} ї`;
      expect(applyTextTransform(underscores, "capitalize")).toBe(underscores);
      expect(applyTextTransform(unicodeUnderscores, "capitalize")).toBe(`${"_".repeat(5000)} Ї`);
    } finally {
      if (originalSegmenter) Object.defineProperty(Intl, "Segmenter", originalSegmenter);
      else Reflect.deleteProperty(Intl, "Segmenter");
    }
  });

  it("handles pure ASCII capitalization without invoking Intl.Segmenter and keeps src/internal.ts free of lookbehinds", () => {
    const internalSource = fs.readFileSync(path.resolve(import.meta.dirname, "internal.ts"), "utf8");
    expect(internalSource).not.toMatch(/\(\?<[=!]/);

    const segmentSpy = vi.spyOn(Intl.Segmenter.prototype, "segment");
    const asciiCases: ReadonlyArray<readonly [input: string, expected: string]> = [
      ["", ""],
      ["   ", "   "],
      ["Asset", "Asset"],
      ["Hello World", "Hello World"],
      ["don't state-of-the-art", "Don't State-Of-The-Art"],
      ["foo:bar a:b a.b a_.b", "Foo:Bar A:B A.b A_.B"],
      ["3.14a 3,14a 3;14a 3'14a 123.abc 123'abc", "3.14a 3,14a 3;14a 3'14a 123.Abc 123'Abc"],
      ["foo_bar _leading 123abc 123_abc 123-abc", "Foo_bar _Leading 123abc 123_abc 123-Abc"],
    ];
    for (const [input, expected] of asciiCases) {
      expect(applyTextTransform(input, "capitalize")).toBe(expected);
    }
    expect(segmentSpy).not.toHaveBeenCalled();
  });

  it("measures non-ASCII words and contractions accurately under text-transform: capitalize", () => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      font: "",
      measureText(value: string) {
        let width = 0;
        for (const ch of value) {
          width += /[\p{Uppercase}\p{Lt}]/u.test(ch) ? 12 : 8;
        }
        return { width };
      },
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const source = document.createElement("span");
    source.style.textTransform = "capitalize";
    document.body.append(source);

    // "Їжак Світ" and "Don't Été" each have 2 uppercase letters (12px) and 7 other code points (8px) = 80px.
    for (const accuracy of ["fast", "auto"] as const) {
      expect(measureInlineTextWidth({ accuracy, sourceElement: source, text: "їжак світ" })).toBe(80);
      expect(measureInlineTextWidth({ accuracy, sourceElement: source, text: "Don't été" })).toBe(80);
    }
    source.remove();
  });

  it("applies letter spacing exactly once when the canvas context supports it", () => {
    const context = {
      font: "",
      fontKerning: "normal",
      fontStretch: "normal",
      fontVariantCaps: "normal",
      letterSpacing: "0px",
      measureText(value: string) {
        const letterSpacing = Number.parseFloat(this.letterSpacing) || 0;
        return {
          width: value.length * 10 + letterSpacing * Math.max(0, Array.from(value).length - 1),
        };
      },
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => context,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const source = document.createElement("span");
    source.style.letterSpacing = "2px";
    document.body.append(source);

    const width = measureInlineTextWidth({
      accuracy: "fast",
      sourceElement: source,
      text: "ABCD",
    });

    expect(width).toBe(46);
    source.remove();
  });

  it("falls back to manual letter spacing when the canvas context does not support it", () => {
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      font: "",
      measureText: (value: string) => ({ width: value.length * 10 }),
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const measureText = createCanvasTextMeasurer({
      font: "16px Inter",
      fontKerning: "normal",
      fontStretch: "normal",
      fontVariantCaps: "normal",
      letterSpacing: "2px",
    } as CSSStyleDeclaration);

    expect(measureText("ABCD")).toBe(46);
  });

  it("resets canvas text properties between styled and normal measurements", () => {
    const context = {
      font: "",
      fontKerning: "normal",
      fontStretch: "normal",
      fontVariantCaps: "normal",
      letterSpacing: "0px",
      measureText(value: string) {
        const letterSpacing = Number.parseFloat(this.letterSpacing) || 0;
        return {
          width: value.length * 10 + letterSpacing * Math.max(0, Array.from(value).length - 1),
        };
      },
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => context,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const createMeasureText = (letterSpacing: string) => createCanvasTextMeasurer({
      font: "16px Inter",
      fontKerning: "normal",
      fontStretch: "normal",
      fontVariantCaps: "normal",
      letterSpacing,
    } as CSSStyleDeclaration);

    expect(createMeasureText("2px")("ABCD")).toBe(46);
    expect(createMeasureText("normal")("ABCD")).toBe(40);
  });

  it("builds exact DOM text nodes with numeric font features preserved", () => {
    const source = document.createElement("span");
    source.style.fontVariantNumeric = "tabular-nums";
    source.style.fontFeatureSettings = "\"tnum\" 1";
    document.body.append(source);

    const node = createInlineTextMeasurementNode({
      sourceElement: source,
      text: "271.3 KB",
    });

    expect(node.style.fontVariantNumeric).toBe("tabular-nums");
    expect(node.style.fontFeatureSettings).toContain("tnum");
    source.remove();
  });

  it("uses the exact DOM path when requested", () => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this.textContent?.length ?? 0) * 11;
      },
    });

    const source = document.createElement("span");
    document.body.append(source);

    const width = measureInlineTextWidth({
      accuracy: "exact",
      sourceElement: source,
      text: "Folder",
    });

    expect(width).toBe(66);
    source.remove();
  });

  it("keeps exact measurement aligned when tabular numeric style empties the font shorthand", () => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        const hasExpectedFontLonghands = this.style.fontFamily.includes("Inter")
          && this.style.fontSize === "14px"
          && this.style.fontWeight === "400";
        const widthPerGlyph = hasExpectedFontLonghands ? 8 : 9;
        return (this.textContent?.length ?? 0) * widthPerGlyph;
      },
    });

    const source = document.createElement("span");
    source.className = "tabular-nums";
    source.style.fontFamily = "Inter, sans-serif";
    source.style.fontSize = "14px";
    source.style.fontVariantNumeric = "tabular-nums";
    source.style.fontWeight = "400";
    document.body.append(source);

    const width = measureInlineTextWidth({
      accuracy: "exact",
      sourceElement: source,
      text: "0000-00-00, 00:00:00",
    });

    expect(width).toBe(Array.from("0000-00-00, 00:00:00").length * 8);
    source.remove();
  });

  it("uses calibrated glyph widths for tabular auto measurement", () => {
    stubCanvasMeasurement(5);
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this.textContent?.length ?? 0) * 7;
      },
    });

    const source = document.createElement("span");
    source.className = "tabular-nums";
    document.body.append(source);

    const width = measureInlineTextWidth({
      accuracy: "auto",
      sourceElement: source,
      text: "A12",
    });

    expect(width).toBe(21);
    source.remove();
  });

  it("calibrates whitespace glyphs at their advance width for tabular auto measurement", () => {
    stubCanvasMeasurement(5);
    // A flex container drops a whitespace-only text run, so a space measured
    // on its own in an inline-flex node reads as 0px in browsers.
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        const text = this.textContent ?? "";
        if (this.style.display.includes("flex") && /^\s+$/.test(text)) return 0;
        return text.length * 7;
      },
    });

    const source = document.createElement("span");
    source.className = "tabular-nums";
    document.body.append(source);

    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "78 × 79" })).toBe(49);
    expect(measureInlineTextWidth({ accuracy: "exact", sourceElement: source, text: " " })).toBe(7);
    source.remove();
  });

  it("reads the glyphs of a tabular style in one layout pass for every number that follows", () => {
    const passes = countMeasuringPasses();
    const { source, measure } = tabularSource();

    for (const text of ["12", "3 450,99", "-67.8%", "+9:05", "(1/2)"]) expect(measure(text)).toBe(text.length * 7);
    expect(passes()).toBe(1);

    // The first letter brings the rest of ASCII, a glyph outside it one pass more.
    for (const text of ["SKU-104", "BW_chr {7}", "zZ~"]) expect(measure(text)).toBe(text.length * 7);
    expect(passes()).toBe(2);
    for (const text of ["12 €", "€7", "3 €"]) expect(measure(text)).toBe(text.length * 7);
    expect(passes()).toBe(3);
    source.remove();
  });

  it("counts letter spacing once per glyph, also a negative one wider than a glyph", () => {
    const { source, measure } = tabularSource();
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() { return Math.max(0, (this.textContent?.length ?? 0) * (7 + (Number.parseFloat(this.style.letterSpacing) || 0))); },
    });
    for (const [letterSpacing, width] of [["2px", 45], ["-2px", 25], ["-6px", 5], ["-9px", 0]] as const) {
      source.style.letterSpacing = letterSpacing;
      expect(measure("1,234")).toBe(width);
    }
    source.remove();
  });

  it("does not lay out letters while a tabular style shows only numbers", () => {
    const append = vi.spyOn(document.body, "appendChild");
    const { source, measure } = tabularSource();

    measure("1 204,50");

    const measured = append.mock.calls.map(([node]) => node.textContent ?? "").join("");
    expect(measured).toContain("3");
    expect(measured).not.toMatch(/[a-z]/i);

    // Signs past the digits are no letters.
    for (const text of ["<10", "=5;", ">2?", "@[7]", "{1|~2}"]) measure(text);
    expect(append.mock.calls.map(([node]) => node.textContent ?? "").join("")).not.toMatch(/[a-z]/i);
    source.remove();
  });

  it("refreshes tabular glyphs when a face loads while the global font set stays loading", async () => {
    const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
    let finish!: () => void;
    let glyphWidth = 7;
    const face = { status: "loading", loaded: new Promise<void>(resolve => { finish = resolve; }) };
    const fonts = Object.assign(new EventTarget(), { status: "loading", ready: new Promise(() => {}),
      forEach: (callback: (face: unknown) => void) => callback(face),
    });
    Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true,
      get() { return (this.textContent?.length ?? 0) * glyphWidth; },
    });
    const source = document.createElement("span");
    source.style.fontVariantNumeric = "tabular-nums";
    document.body.append(source);
    try {
      expect(measureInlineTextWidth({ sourceElement: source, text: "12" })).toBe(14);
      glyphWidth = 9;
      face.status = "loaded";
      finish();
      await face.loaded;
      expect(fonts.status).toBe("loading");
      expect(measureInlineTextWidth({ sourceElement: source, text: "12" })).toBe(18);
    } finally {
      source.remove();
      if (originalFonts) Object.defineProperty(document, "fonts", originalFonts);
      else Reflect.deleteProperty(document, "fonts");
    }
  });

  it("keeps tabular glyph calibration separate across font loading states", () => {
    stubCanvasMeasurement(5);
    const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
    const fonts = { status: "loading" };
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: fonts,
    });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        const widthPerGlyph = fonts.status === "loaded" ? 9 : 7;
        return (this.textContent?.length ?? 0) * widthPerGlyph;
      },
    });

    const source = document.createElement("span");
    source.className = "tabular-nums";
    document.body.append(source);

    try {
      expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "12" })).toBe(14);

      fonts.status = "loaded";

      expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "12" })).toBe(18);
    } finally {
      source.remove();
      if (originalFonts) {
        Object.defineProperty(document, "fonts", originalFonts);
      } else {
        Reflect.deleteProperty(document, "fonts");
      }
    }
  });

  it("resets font stretch instead of assigning unsupported percentage values", () => {
    const fontStretchSetter = vi.fn();
    let stretch = "";
    const context = {
      font: "",
      fontKerning: "normal",
      fontVariantCaps: "normal",
      letterSpacing: "normal",
      measureText: (value: string) => ({ width: value.length * 8 }),
    };
    Object.defineProperty(context, "fontStretch", {
      configurable: true,
      get: () => stretch,
      set: (value: string) => { fontStretchSetter(value); stretch = value; },
    });
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => context,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const measureText = createCanvasTextMeasurer({
      font: "16px Inter",
      fontKerning: "normal",
      fontStretch: "100%",
      fontVariantCaps: "normal",
      letterSpacing: "normal",
    } as CSSStyleDeclaration);

    expect(measureText("Asset")).toBe(40);
    expect(fontStretchSetter).toHaveBeenCalledOnce();
    expect(fontStretchSetter).toHaveBeenCalledWith("normal");
    expect(fontStretchSetter).not.toHaveBeenCalledWith("100%");
  });

  it("builds a canvas font from computed parts when the shorthand is empty", () => {
    const context = {
      font: "",
      fontKerning: "normal",
      fontStretch: "normal",
      fontVariantCaps: "normal",
      letterSpacing: "normal",
      measureText: (value: string) => ({ width: value.length * 8 }),
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => context,
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const measureText = createCanvasTextMeasurer({
      font: "",
      fontFamily: "Inter, sans-serif",
      fontSize: "14px",
      fontStretch: "100%",
      fontStyle: "normal",
      fontVariant: "normal",
      fontKerning: "normal",
      fontVariantCaps: "normal",
      fontWeight: "500",
      letterSpacing: "normal",
    } as CSSStyleDeclaration);

    measureText("Folder");

    expect(context.font).toBe("500 14px Inter, sans-serif");
  });

  it("omits numeric variants that are invalid in a canvas font shorthand", () => {
    let font = "10px sans-serif";
    const context = {
      get font() { return font; },
      set font(value: string) { if (!value.includes("tabular-nums")) font = value; },
      measureText: (value: string) => ({ width: value.length * Number(font.match(/(\d+)px/)?.[1]) }),
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const measure = createCanvasTextMeasurer({
      font: "", fontFamily: "Inter", fontSize: "14px", fontStyle: "normal",
      fontVariant: "tabular-nums", fontWeight: "400", fontStretch: "normal",
      fontKerning: "auto", fontVariantCaps: "normal", letterSpacing: "normal",
    } as CSSStyleDeclaration);
    expect(measure("AB")).toBe(28);
    expect(context.font).toBe("400 14px Inter");
  });

  it.each(["loadingdone", "loading"])("refreshes a cached canvas font after %s", async (event) => {
    const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
    const fonts = new EventTarget();
    const ready = Promise.resolve(fonts);
    Object.defineProperty(fonts, "ready", { value: ready });
    Object.defineProperty(document, "fonts", { configurable: true, value: fonts });
    let loadedWidth = 5;
    const contexts = new WeakMap<HTMLCanvasElement, { font: string; measureText: (value: string) => { width: number } }>();
    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      let context = contexts.get(this);
      if (!context) {
        const resolvedWidth = loadedWidth;
        context = { font: "", measureText: (value: string) => ({ width: value.length * resolvedWidth }) };
        contexts.set(this, context);
      }
      return context;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const measure = createCanvasTextMeasurer("14px Late Font");
    try {
      expect(measure("AB")).toBe(10);
      loadedWidth = 9;
      fonts.dispatchEvent(new Event(event));
      await ready;
      expect(measure("AB")).toBe(18);
    } finally {
      if (originalFonts) Object.defineProperty(document, "fonts", originalFonts);
      else Reflect.deleteProperty(document, "fonts");
    }
  });

  it("preserves shorthand caps and stretch across string and computed-style measurers", () => {
    const values = { font: "10px sans-serif", fontStretch: "normal", fontVariantCaps: "normal" };
    const context = {
      get font() { return values.font; },
      set font(value: string) {
        values.font = value;
        values.fontVariantCaps = value.includes("small-caps") ? "small-caps" : "normal";
        values.fontStretch = value.includes("condensed") ? "condensed" : "normal";
      },
      get fontStretch() { return values.fontStretch; },
      set fontStretch(value: string) { values.fontStretch = value; },
      get fontVariantCaps() { return values.fontVariantCaps; },
      set fontVariantCaps(value: string) { values.fontVariantCaps = value; },
      measureText: (value: string) => ({ width: value.length * (values.fontVariantCaps === "small-caps" ? 9 : 8) * (values.fontStretch === "condensed" ? 0.8 : 1) }),
    };
    HTMLCanvasElement.prototype.getContext = vi.fn(() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const small = createCanvasTextMeasurer("small-caps condensed 20px Georgia");
    const normal = createCanvasTextMeasurer({ font: "small-caps condensed 20px Georgia", fontVariantCaps: "normal", fontStretch: "normal" } as CSSStyleDeclaration);
    expect(small("ab")).toBe(14.4);
    expect(small("ab")).toBe(14.4);
    expect(normal("ab")).toBe(16);
    expect(small("ab")).toBe(14.4);
  });

  it("creates offscreen roots for batched exact measurement", () => {
    const root = createInlineMeasurementRoot();

    expect(root.style.position).toBe("absolute");
    expect(root.style.left).toBe("-9999px");
    expect(root.style.top).toBe("-9999px");
    expect(root.style.visibility).toBe("hidden");
    expect(root.style.pointerEvents).toBe("none");
  });
});

describe("inline-measure exports", () => {
  it("parses CSS pixel values and reads anything unparseable as 0", () => {
    expect(parseCssPixelValue("12.5px")).toBe(12.5);
    expect(parseCssPixelValue("-2px")).toBe(-2);
    expect(parseCssPixelValue("0")).toBe(0);
    expect(parseCssPixelValue("normal")).toBe(0);
    expect(parseCssPixelValue("")).toBe(0);
  });

  it("sums horizontal padding and border, ignoring the vertical ones", () => {
    const source = document.createElement("span");
    source.style.padding = "40px 5px 40px 3px";
    source.style.borderStyle = "solid";
    source.style.borderWidth = "40px 2px 40px 1px";
    document.body.append(source);

    expect(getHorizontalBoxWidth(source)).toBe(11);
    source.remove();
  });

  it("reads an element's rendered width, fractions included", () => {
    const element = document.createElement("span");
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue({ width: 123.5 } as DOMRect);

    expect(measureInlineElementWidth(element)).toBe(123.5);
  });

  it("builds a measurement node with the source's text and inline box styles", () => {
    const source = document.createElement("span");
    source.style.fontSize = "13px";
    source.style.letterSpacing = "1px";
    source.style.textTransform = "uppercase";
    source.style.paddingLeft = "4px";
    source.style.width = "300px";
    source.style.display = "flex";
    document.body.append(source);

    const target = createInlineTextMeasurementNode({ sourceElement: source, text: "Test" });

    // Not inline-flex: a flex container drops a whitespace-only text run (0.2.1).
    expect(target.textContent).toBe("Test");
    expect(target.style.display).toBe("inline-block");
    expect(target.style.whiteSpace).toBe("pre");
    expect(target.style.width).toBe("max-content");
    expect(target.style.maxWidth).toBe("none");
    expect(target.style.boxSizing).toBe("border-box");
    expect(target.style.fontSize).toBe("13px");
    expect(target.style.letterSpacing).toBe("1px");
    expect(target.style.textTransform).toBe("uppercase");
    expect(target.style.paddingLeft).toBe("4px");
    source.remove();
  });

  it("measures exact width from a styled DOM node and removes it afterwards", () => {
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this.textContent?.length ?? 0) * Number.parseFloat(this.style.fontSize || "0");
      },
    });
    const source = document.createElement("span");
    source.style.fontSize = "12px";
    document.body.append(source);
    const bodyChildren = document.body.childElementCount;

    expect(measureInlineTextWidth({ accuracy: "exact", sourceElement: source, text: "Folder" })).toBe(72);
    expect(document.body.childElementCount).toBe(bodyChildren);
    source.remove();
  });

  it("returns the border-box width and does not subtract negative margins", () => {
    stubCanvasMeasurement(8);
    let exactProbeMarginLeft: string | undefined;
    let exactProbeMarginRight: string | undefined;
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        exactProbeMarginLeft = this.style.marginLeft;
        exactProbeMarginRight = this.style.marginRight;
        const padding = (Number.parseFloat(this.style.paddingLeft) || 0)
          + (Number.parseFloat(this.style.paddingRight) || 0);
        const border = (Number.parseFloat(this.style.borderLeftWidth) || 0)
          + (Number.parseFloat(this.style.borderRightWidth) || 0);
        return (this.textContent?.length ?? 0) * 8 + padding + border;
      },
    });
    const source = document.createElement("span");
    source.style.paddingLeft = "1px";
    source.style.paddingRight = "1px";
    source.style.borderStyle = "solid";
    source.style.borderWidth = "0 1px";
    source.style.marginLeft = "-1px";
    source.style.marginRight = "-1px";
    document.body.append(source);

    // 5 chars * 8px + 2px padding + 2px border = 44px; -1px horizontal margins do not cancel padding.
    expect(getHorizontalBoxWidth(source)).toBe(4);
    expect(measureInlineTextWidth({ accuracy: "fast", sourceElement: source, text: "Match" })).toBe(44);
    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "Match" })).toBe(44);
    expect(measureInlineTextWidth({ accuracy: "exact", sourceElement: source, text: "Match" })).toBe(44);
    expect(exactProbeMarginLeft).toBe("");
    expect(exactProbeMarginRight).toBe("");

    // Tabular auto path calibrates glyphs against DOM probes and adds border-box width without margins.
    source.style.fontVariantNumeric = "tabular-nums";
    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "12345" })).toBe(44);
    source.remove();
  });

  it("measures non-tabular text with canvas only in auto accuracy", () => {
    stubCanvasMeasurement(8);
    const offsetWidth = vi.fn(() => 999);
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: offsetWidth });
    const source = document.createElement("span");
    source.style.paddingRight = "2px";
    document.body.append(source);

    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "Asset" })).toBe(42);
    expect(offsetWidth).not.toHaveBeenCalled();
    source.remove();
  });

  it("calibrates tabular numerals set by computed style, not only by class, in auto accuracy", () => {
    stubCanvasMeasurement(5);
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this.textContent?.length ?? 0) * 7;
      },
    });
    const source = document.createElement("span");
    source.style.fontVariantNumeric = "tabular-nums";
    document.body.append(source);

    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "123" })).toBe(21);
    source.remove();
  });

  it("reads computed style only once per non-tabular auto measurement", () => {
    stubCanvasMeasurement(8);
    const source = document.createElement("span");
    document.body.append(source);
    const getComputedStyleSpy = vi.spyOn(window, "getComputedStyle");

    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "Asset" })).toBe(40);
    expect(getComputedStyleSpy).toHaveBeenCalledTimes(1);
    source.remove();
  });

  it("reads computed style only once during cold tabular glyph calibration", () => {
    stubCanvasMeasurement(5);
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this.textContent?.length ?? 0) * 7;
      },
    });
    const source = document.createElement("span");
    source.style.fontVariantNumeric = "tabular-nums";
    document.body.append(source);
    const getComputedStyleSpy = vi.spyOn(window, "getComputedStyle");

    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "$12,345.67" })).toBe(70);
    expect(getComputedStyleSpy).toHaveBeenCalledTimes(1);
    source.remove();
  });

  it("calibrates mixed ASCII, non-ASCII, and surrogate-pair glyphs in tabular auto mode", () => {
    stubCanvasMeasurement(5);
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return Array.from(this.textContent ?? "").length * 8;
      },
    });
    const source = document.createElement("span");
    source.style.fontVariantNumeric = "tabular-nums";
    source.style.letterSpacing = "1px";
    document.body.append(source);

    // 5 code points: "7", "×", "😀", " ", "9" -> 5 * 8 + 5 * 1 = 45
    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "7×😀 9" })).toBe(45);
    // Warm hit with reordered glyphs produces the exact same width
    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "9 😀×7" })).toBe(45);
    source.remove();
  });

  it("bounds detached exact probe allocations while refreshing text and styles", () => {
    const source = document.createElement("span");
    document.body.append(source);
    const children = document.body.childElementCount;
    const createElement = vi.spyOn(document, "createElement");
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this.textContent?.length ?? 0) * Number.parseFloat(this.style.fontSize || "10");
      },
    });

    for (let repeat = 0; repeat < 3; repeat += 1) {
      source.style.fontSize = "12px";
      expect(measureInlineTextWidth({ accuracy: "exact", sourceElement: source, text: "Alpha" })).toBe(60);
      source.style.fontSize = "16px";
      expect(measureInlineTextWidth({ accuracy: "exact", sourceElement: source, text: "Beta" })).toBe(64);
      expect(document.body.childElementCount).toBe(children);
    }

    const probeAllocations = createElement.mock.calls.filter(([tag]) => tag === "span" || tag === "div");
    expect(probeAllocations.length).toBeLessThanOrEqual(2);
    source.remove();
  });

  it("keeps an outer exact measurement intact during a nested call and recovers from errors", () => {
    const outerSource = document.createElement("span");
    outerSource.style.fontSize = "10px";
    const innerSource = document.createElement("span");
    innerSource.style.fontSize = "20px";
    document.body.append(outerSource, innerSource);
    const children = document.body.childElementCount;

    let nestedWidth: number | undefined;
    let inNested = false;
    const offsetSpy = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        if (!inNested && nestedWidth === undefined) {
          inNested = true;
          nestedWidth = measureInlineTextWidth({ accuracy: "exact", sourceElement: innerSource, text: "Hi" });
          inNested = false;
        }
        return (this.textContent?.length ?? 0) * Number.parseFloat(this.style.fontSize || "0");
      });

    expect(measureInlineTextWidth({ accuracy: "exact", sourceElement: outerSource, text: "Hello" })).toBe(50);
    expect(nestedWidth).toBe(40);
    expect(document.body.childElementCount).toBe(children);

    offsetSpy.mockImplementationOnce(() => { throw new Error("exact read failed"); });
    expect(() => measureInlineTextWidth({ accuracy: "exact", sourceElement: outerSource, text: "Fail" }))
      .toThrow("exact read failed");
    expect(document.body.childElementCount).toBe(children);

    offsetSpy.mockImplementation(function (this: HTMLElement) {
      return (this.textContent?.length ?? 0) * Number.parseFloat(this.style.fontSize || "0");
    });
    const createElement = vi.spyOn(document, "createElement");
    expect(measureInlineTextWidth({ accuracy: "exact", sourceElement: outerSource, text: "After" })).toBe(50);
    expect(createElement.mock.calls.filter(([tag]) => tag === "span" || tag === "div")).toHaveLength(0);

    outerSource.remove();
    innerSource.remove();
  });

  it("evicts oldest tabular style signatures when the cache exceeds its bound", () => {
    stubCanvasMeasurement(5);
    const passes = countMeasuringPasses();
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
      configurable: true,
      get() {
        return (this.textContent?.length ?? 0) * 7;
      },
    });
    const source = document.createElement("span");
    source.style.fontVariantNumeric = "tabular-nums";
    document.body.append(source);

    for (let size = 10; size < 80; size += 1) {
      source.style.fontSize = `${size}px`;
      expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "1" })).toBe(7);
    }
    const passesBeforeFirstReuse = passes();
    // The earliest signature (10px) was evicted after >64 distinct signatures.
    source.style.fontSize = "10px";
    expect(measureInlineTextWidth({ accuracy: "auto", sourceElement: source, text: "1" })).toBe(7);
    expect(passes()).toBe(passesBeforeFirstReuse + 1);
    source.remove();
  });

  it("exports only the pinned public API across all entrypoints and documents every export in README.md", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");
    const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")) as {
      exports: Record<string, { types: string; import: string }>;
    };
    const readme = fs.readFileSync(path.join(rootDir, "README.md"), "utf8");
    const expectedExports: Record<string, string[]> = {
      ".": [
        "InlineMeasureAccuracy",
        "InlineMeasureStyleMap",
        "InlineTextMeasureInput",
        "createCanvasTextMeasurer",
        "createInlineMeasurementRoot",
        "createInlineTextMeasurementNode",
        "getHorizontalBoxWidth",
        "measureInlineElementWidth",
        "measureInlineTextWidth",
        "parseCssPixelValue",
      ],
      "./multiline": [
        "InlineTextLineCountInput",
        "InlineTextLineWidthsInput",
        "InlineTextMultilineMeasureInput",
        "countInlineTextLines",
        "measureInlineTextLineWidths",
        "measureInlineTextMultilineWidth",
      ],
      "./testing": [
        "clearInlineMeasurementCacheForTests",
      ],
    };

    const collectVariableExportNames = (declarationHead: string) => {
      const names: string[] = [];
      let depth = 0;
      let segmentStart = 0;
      const segments: string[] = [];
      for (let i = 0; i < declarationHead.length; i += 1) {
        const ch = declarationHead[i]!;
        if (ch === "{" || ch === "[" || ch === "(") depth += 1;
        else if (ch === "}" || ch === "]" || ch === ")") depth -= 1;
        else if (ch === "," && depth === 0) {
          segments.push(declarationHead.slice(segmentStart, i));
          segmentStart = i + 1;
        }
      }
      segments.push(declarationHead.slice(segmentStart));

      for (const segment of segments) {
        const lhs = segment.split("=")[0]!.trim();
        if (!lhs) continue;
        if (lhs.startsWith("{") || lhs.startsWith("[")) {
          for (const binding of lhs.replace(/[{}[\]]/g, ",").split(",")) {
            const cleaned = binding.trim().replace(/^\.\.\./, "");
            if (!cleaned) continue;
            const aliasPart = cleaned.includes(":") ? cleaned.split(":")[1]! : cleaned;
            const ident = aliasPart.split("=")[0]!.trim();
            if (/^[A-Za-z_$][\w$]*$/.test(ident)) names.push(ident);
          }
        } else {
          const ident = lhs.split(":")[0]!.trim();
          if (/^[A-Za-z_$][\w$]*$/.test(ident)) names.push(ident);
        }
      }
      return names;
    };

    const actualExports: Record<string, string[]> = {};
    const allExportedNames: string[] = [];

    for (const [subpath, target] of Object.entries(manifest.exports)) {
      expect(target.types).toBe(target.import.replace(/\.js$/, ".d.ts"));
      const sourceRelPath = target.import.replace(/^\.\/dist\//, "src/").replace(/\.js$/, ".ts");
      const sourcePath = path.join(rootDir, sourceRelPath);
      const sourceText = fs
        .readFileSync(sourcePath, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/[^\n]*/g, "");

      if (/^\s*export\s+\*/m.test(sourceText)) {
        throw new Error(`Wildcard export is not allowed in public entrypoint ${subpath} (${sourceRelPath})`);
      }

      const names: string[] = [];
      if (/^\s*export\s+default\b/m.test(sourceText)) {
        names.push("default");
      }

      for (const match of sourceText.matchAll(
        /^\s*export\s+(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function|class|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)\b/gm,
      )) {
        names.push(match[1]!);
      }

      for (const match of sourceText.matchAll(
        /^\s*export\s+(?:declare\s+)?(?:const|let|var)\s+([^;\n]+)/gm,
      )) {
        names.push(...collectVariableExportNames(match[1]!));
      }

      for (const match of sourceText.matchAll(/^\s*export\s+(?:type\s+)?\{([^}]+)\}/gm)) {
        for (const specifier of match[1]!.split(",")) {
          const cleaned = specifier.trim().replace(/^type\s+/, "");
          if (!cleaned) continue;
          const parts = cleaned.split(/\s+as\s+/);
          names.push((parts[1] ?? parts[0])!.trim());
        }
      }

      actualExports[subpath] = names.toSorted();
      allExportedNames.push(...names);
    }

    expect(actualExports).toEqual(expectedExports);
    const undocumented = allExportedNames.filter((name) => !readme.includes(`\`${name}\``));
    expect(undocumented).toEqual([]);
  });

  it("keeps linebreak out of the transitive import graphs of the root and testing entrypoints", () => {
    const rootDir = path.resolve(import.meta.dirname, "..");

    const collectTransitiveImports = (entryRelPath: string, extension: ".ts" | ".js") => {
      const visited = new Set<string>();
      const specifiers = new Set<string>();
      const queue = [path.join(rootDir, entryRelPath)];

      while (queue.length > 0) {
        const current = queue.pop()!;
        if (visited.has(current) || !fs.existsSync(current)) continue;
        visited.add(current);
        const text = fs.readFileSync(current, "utf8");
        for (const match of text.matchAll(/(?:import|export)\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g)) {
          const specifier = match[1]!;
          specifiers.add(specifier);
          if (specifier.startsWith(".")) {
            const resolved = path.resolve(
              path.dirname(current),
              extension === ".ts" ? specifier.replace(/\.js$/, ".ts") : specifier,
            );
            queue.push(resolved);
          }
        }
      }
      return specifiers;
    };

    for (const entry of ["src/index.ts", "src/testing.ts"]) {
      const imports = collectTransitiveImports(entry, ".ts");
      expect(imports.has("linebreak")).toBe(false);
      expect(imports.has("./multiline-internal.js")).toBe(false);
    }

    for (const distEntry of ["dist/index.js", "dist/testing.js"]) {
      if (!fs.existsSync(path.join(rootDir, distEntry))) continue;
      const imports = collectTransitiveImports(distEntry, ".js");
      expect(imports.has("linebreak")).toBe(false);
      expect(imports.has("./multiline-internal.js")).toBe(false);
    }
  });
});

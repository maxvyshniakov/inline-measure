export interface TabularGlyphCacheEntry {
  ascii: Float64Array;
  other: Map<string, number>;
}

interface CanvasContextState {
  font: string;
  shorthandStretch: string;
  shorthandCaps: string;
  kerning: string;
  stretch: string;
  caps: string;
  letterSpacing: string;
  hasKerning: boolean;
  hasStretch: boolean;
  hasCaps: boolean;
  hasLetterSpacing: boolean;
}

export interface ResolvedCanvasStyle {
  font: string;
  kerning: string;
  stretch: string;
  caps: string;
  letterSpacing: string;
}

const MAX_TABULAR_STYLE_CACHES = 64;
const FIRST_TYPOGRAPHIC_UNIT_RE = /(?!\u0345)[\p{L}\p{N}\p{Cased}]/u;
const LOWERCASE_RE = /\p{Lowercase}/u;
// Approximates UAX #29 word boundaries linearly when `Intl.Segmenter` is unavailable.
const FALLBACK_LETTER_RE = /[\p{L}\p{Cased}]/u;
const FALLBACK_CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const FALLBACK_NUMBER_RE = /\p{N}/u;
const FALLBACK_EXTEND_RE = /[\p{M}\p{Cf}]/u;
const FALLBACK_EXTEND_NUM_LET_RE = /[\p{Pc}\u202f]/u;
const FALLBACK_MID_LETTER_RE = /['\u2018\u2019\u02bc.\u00b7\u0387\u05f4\u2024\u2027\uff07]/;
const FALLBACK_MID_NUM_RE = /[.,;'\u2018\u2019]/;

let cachedSegmenterCtor: typeof Intl.Segmenter | undefined;
let wordSegmenter: Intl.Segmenter | undefined;

// Tabular glyph widths calibrated against the DOM, keyed by text style
// signature. It lives here, outside the public entrypoints, so that the root
// entrypoint and `./testing` share one bounded cache.
const tabularGlyphMeasurementCache = /* @__PURE__ */ new Map<string, TabularGlyphCacheEntry>();
let lastTabularSignature = "";
let lastTabularEntry: TabularGlyphCacheEntry | undefined;

let measurementCanvas: HTMLCanvasElement | null = null;
let measurementContext: CanvasRenderingContext2D | null = null;
let measurementGetContext: typeof HTMLCanvasElement.prototype.getContext | null = null;
let canvasFonts = /* @__PURE__ */ new WeakMap<CanvasRenderingContext2D, CanvasContextState>();
let lastCanvasContext: CanvasRenderingContext2D | null = null;
let lastCanvasState: CanvasContextState | null = null;
const watchedFontSets = /* @__PURE__ */ new WeakSet<FontFaceSet>();
let lastWatchedFontSet: FontFaceSet | undefined;
const watchedPendingFaces = /* @__PURE__ */ new WeakSet<FontFace>();

export function getOrCreateTabularGlyphCache(signature: string): TabularGlyphCacheEntry {
  if (lastTabularEntry !== undefined && lastTabularSignature === signature) {
    return lastTabularEntry;
  }
  let entry = tabularGlyphMeasurementCache.get(signature);
  if (!entry) {
    if (tabularGlyphMeasurementCache.size >= MAX_TABULAR_STYLE_CACHES) {
      const oldestKey = tabularGlyphMeasurementCache.keys().next().value;
      if (oldestKey !== undefined) tabularGlyphMeasurementCache.delete(oldestKey);
    }
    const ascii = new Float64Array(128);
    ascii.fill(-1);
    entry = { ascii, other: new Map<string, number>() };
    tabularGlyphMeasurementCache.set(signature, entry);
  }
  lastTabularSignature = signature;
  lastTabularEntry = entry;
  return entry;
}

export function clearTabularGlyphMeasurementCache() {
  tabularGlyphMeasurementCache.clear();
  lastTabularSignature = "";
  lastTabularEntry = undefined;
}

function invalidateFontMeasurements() {
  // Safari can keep a resolved fallback font in the Canvas context even
  // when the declared string is unchanged. A fresh context resolves again.
  measurementCanvas = null;
  measurementContext = null;
  measurementGetContext = null;
  canvasFonts = new WeakMap();
  lastCanvasContext = null;
  lastCanvasState = null;
  clearTabularGlyphMeasurementCache();
}

export function watchPendingFontFaces(fonts: FontFaceSet | undefined, status = fonts?.status) {
  if (status !== "loading" || !fonts?.forEach) return;
  fonts.forEach((face) => {
    if (face.status === "loaded" || watchedPendingFaces.has(face)) return;
    watchedPendingFaces.add(face);
    // FontFaceSet.ready/loadingdone can wait for unrelated faces. A face's
    // own promise resolves as soon as its fallback metrics become obsolete.
    void face.loaded.then(invalidateFontMeasurements, invalidateFontMeasurements);
  });
}

export function watchFontLoads(fonts: FontFaceSet | undefined) {
  if (!fonts) return;
  if (fonts === lastWatchedFontSet) return;
  if (!fonts.addEventListener || watchedFontSets.has(fonts)) {
    lastWatchedFontSet = fonts;
    return;
  }
  watchedFontSets.add(fonts);
  lastWatchedFontSet = fonts;
  watchPendingFontFaces(fonts);
  fonts.addEventListener("loadingdone", invalidateFontMeasurements);
  fonts.addEventListener("loadingerror", invalidateFontMeasurements);
  // Some WebKit FontFaceSet implementations dispatch loading but omit
  // loadingdone. ready still resolves for that loading cycle.
  fonts.addEventListener("loading", () => {
    watchPendingFontFaces(fonts);
    void fonts.ready.then(invalidateFontMeasurements);
  });
}

export function isCanvasFontStretchValue(value: string) {
  return value === "ultra-condensed"
    || value === "extra-condensed"
    || value === "condensed"
    || value === "semi-condensed"
    || value === "normal"
    || value === "semi-expanded"
    || value === "expanded"
    || value === "extra-expanded"
    || value === "ultra-expanded";
}

function getCanvasFont(computed: CSSStyleDeclaration, fontSize?: number) {
  const overrideSize = typeof fontSize === "number" && Number.isFinite(fontSize) && fontSize > 0
    ? `${fontSize}px`
    : undefined;
  const shorthand = computed.font;
  if (shorthand) {
    if (!overrideSize) return shorthand;
    const baseSize = computed.fontSize;
    if (baseSize && shorthand.includes(baseSize)) {
      return shorthand.replace(baseSize, overrideSize);
    }
  }

  let result = "";
  const style = computed.fontStyle;
  if (style && style !== "normal") result = style;
  // The font shorthand accepts CSS2 small-caps, not numeric variants such as
  // tabular-nums. Passing those makes Canvas silently keep its previous font.
  if (computed.fontVariant === "small-caps") {
    result = result ? `${result} small-caps` : "small-caps";
  }
  const weight = computed.fontWeight;
  if (weight && weight !== "normal") {
    result = result ? `${result} ${weight}` : weight;
  }
  const stretch = computed.fontStretch;
  if (stretch && stretch !== "normal" && isCanvasFontStretchValue(stretch)) {
    result = result ? `${result} ${stretch}` : stretch;
  }
  const size = overrideSize ?? (computed.fontSize || "16px");
  const family = computed.fontFamily || "sans-serif";
  return result ? `${result} ${size} ${family}` : `${size} ${family}`;
}

export function resolveCanvasStyleFromComputed(
  computed: CSSStyleDeclaration,
  fontSize?: number,
): ResolvedCanvasStyle {
  const rawStretch = computed.fontStretch;
  const rawLetterSpacing = computed.letterSpacing;
  return {
    font: getCanvasFont(computed, fontSize),
    kerning: computed.fontKerning || "auto",
    stretch: isCanvasFontStretchValue(rawStretch) ? rawStretch : "normal",
    caps: computed.fontVariantCaps || "normal",
    letterSpacing: !rawLetterSpacing || rawLetterSpacing === "normal" ? "0px" : rawLetterSpacing,
  };
}

function getMeasurementContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (measurementCanvas === null) {
    measurementCanvas = document.createElement("canvas");
    measurementContext = null;
    measurementGetContext = null;
  }
  const getContextFn = measurementCanvas.getContext;
  if (measurementContext !== null && measurementGetContext === getContextFn) {
    return measurementContext;
  }
  measurementGetContext = getContextFn;
  measurementContext = measurementCanvas.getContext("2d");
  return measurementContext;
}

function getCanvasContextState(context: CanvasRenderingContext2D): CanvasContextState {
  if (lastCanvasContext === context && lastCanvasState !== null) {
    return lastCanvasState;
  }
  let state = canvasFonts.get(context);
  if (!state) {
    const hasKerning = "fontKerning" in context;
    const hasStretch = "fontStretch" in context;
    const hasCaps = "fontVariantCaps" in context;
    const hasLetterSpacing = "letterSpacing" in context;
    const props = context as unknown as Record<string, string>;
    state = {
      font: "",
      shorthandStretch: "normal",
      shorthandCaps: "normal",
      kerning: hasKerning ? props.fontKerning! : "",
      stretch: hasStretch ? props.fontStretch! : "",
      caps: hasCaps ? props.fontVariantCaps! : "",
      letterSpacing: hasLetterSpacing ? props.letterSpacing! : "",
      hasKerning,
      hasStretch,
      hasCaps,
      hasLetterSpacing,
    };
    canvasFonts.set(context, state);
  }
  lastCanvasContext = context;
  lastCanvasState = state;
  return state;
}

function applyCanvasFont(context: CanvasRenderingContext2D, state: CanvasContextState, font: string) {
  // Canvas normalizes the shorthand it reads back. Keep the requested string so
  // an equivalent browser serialization does not cause repeated font parsing.
  if (state.font === font) return;
  const props = context as unknown as Record<string, string>;
  if (state.hasStretch && state.stretch !== "normal") {
    props.fontStretch = "normal";
    state.stretch = "normal";
  }
  if (state.hasCaps && state.caps !== "normal") {
    props.fontVariantCaps = "normal";
    state.caps = "normal";
  }
  context.font = font;
  state.font = font;
  const shorthandStretch = state.hasStretch ? (props.fontStretch || "normal") : "normal";
  const shorthandCaps = state.hasCaps ? (props.fontVariantCaps || "normal") : "normal";
  state.shorthandStretch = shorthandStretch;
  state.shorthandCaps = shorthandCaps;
  state.stretch = shorthandStretch;
  state.caps = shorthandCaps;
}

function countCodePoints(value: string) {
  let count = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
    }
    count += 1;
  }
  return count;
}

export function measureCanvasTextWithShorthand(font: string, value: string): number {
  const context = getMeasurementContext();
  if (!context) return value.length;
  const state = getCanvasContextState(context);
  applyCanvasFont(context, state, font);
  const props = context as unknown as Record<string, string>;
  if (state.hasKerning && state.kerning !== "auto") {
    props.fontKerning = "auto";
    state.kerning = "auto";
  }
  if (state.hasStretch && state.stretch !== state.shorthandStretch && isCanvasFontStretchValue(state.shorthandStretch)) {
    props.fontStretch = state.shorthandStretch;
    state.stretch = state.shorthandStretch;
  }
  if (state.hasCaps && state.caps !== state.shorthandCaps) {
    props.fontVariantCaps = state.shorthandCaps;
    state.caps = state.shorthandCaps;
  }
  if (state.hasLetterSpacing && state.letterSpacing !== "0px") {
    props.letterSpacing = "0px";
    state.letterSpacing = "0px";
  }
  return context.measureText(value).width;
}

export function measureCanvasTextWithStyle(style: ResolvedCanvasStyle, value: string): number {
  const context = getMeasurementContext();
  if (!context) return value.length;
  const state = getCanvasContextState(context);
  applyCanvasFont(context, state, style.font);
  const props = context as unknown as Record<string, string>;
  if (state.hasKerning && state.kerning !== style.kerning) {
    props.fontKerning = style.kerning;
    state.kerning = style.kerning;
  }
  if (state.hasStretch && state.stretch !== style.stretch) {
    props.fontStretch = style.stretch;
    state.stretch = style.stretch;
  }
  if (state.hasCaps && state.caps !== style.caps) {
    props.fontVariantCaps = style.caps;
    state.caps = style.caps;
  }
  if (state.hasLetterSpacing) {
    if (state.letterSpacing !== style.letterSpacing) {
      props.letterSpacing = style.letterSpacing;
      state.letterSpacing = style.letterSpacing;
    }
    return context.measureText(value).width;
  }
  const measuredWidth = context.measureText(value).width;
  const letterSpacing = parseCssPixelValue(style.letterSpacing);
  if (letterSpacing === 0) return measuredWidth;
  return measuredWidth + letterSpacing * Math.max(0, countCodePoints(value) - 1);
}

export function measureCanvasTextFromComputed(computed: CSSStyleDeclaration, value: string): number {
  if (typeof document !== "undefined") watchFontLoads(document.fonts);
  const context = getMeasurementContext();
  if (!context) return value.length;
  const state = getCanvasContextState(context);
  const font = getCanvasFont(computed);
  applyCanvasFont(context, state, font);
  const props = context as unknown as Record<string, string>;
  if (state.hasKerning) {
    const kerning = computed.fontKerning || "auto";
    if (state.kerning !== kerning) {
      props.fontKerning = kerning;
      state.kerning = kerning;
    }
  }
  if (state.hasStretch) {
    const rawStretch = computed.fontStretch;
    const stretch = isCanvasFontStretchValue(rawStretch) ? rawStretch : "normal";
    if (state.stretch !== stretch) {
      props.fontStretch = stretch;
      state.stretch = stretch;
    }
  }
  if (state.hasCaps) {
    const caps = computed.fontVariantCaps || "normal";
    if (state.caps !== caps) {
      props.fontVariantCaps = caps;
      state.caps = caps;
    }
  }
  const rawLetterSpacing = computed.letterSpacing;
  const letterSpacing = !rawLetterSpacing || rawLetterSpacing === "normal" ? "0px" : rawLetterSpacing;
  if (state.hasLetterSpacing) {
    if (state.letterSpacing !== letterSpacing) {
      props.letterSpacing = letterSpacing;
      state.letterSpacing = letterSpacing;
    }
    return context.measureText(value).width;
  }
  const measuredWidth = context.measureText(value).width;
  const letterSpacingPx = parseCssPixelValue(letterSpacing);
  if (letterSpacingPx === 0) return measuredWidth;
  return measuredWidth + letterSpacingPx * Math.max(0, countCodePoints(value) - 1);
}

export function parseCssPixelValue(value: string) {
  if (!value || value === "0px" || value === "0" || value === "normal") return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getHorizontalBoxWidthFromComputed(computed: CSSStyleDeclaration) {
  return parseCssPixelValue(computed.paddingLeft)
    + parseCssPixelValue(computed.paddingRight)
    + parseCssPixelValue(computed.borderLeftWidth)
    + parseCssPixelValue(computed.borderRightWidth);
}

function getWordSegmenter(): Intl.Segmenter | null {
  const SegmenterCtor = typeof Intl !== "undefined" ? Intl.Segmenter : undefined;
  if (typeof SegmenterCtor !== "function") return null;
  if (wordSegmenter === undefined || cachedSegmenterCtor !== SegmenterCtor) {
    cachedSegmenterCtor = SegmenterCtor;
    wordSegmenter = new SegmenterCtor("en", { granularity: "word" });
  }
  return wordSegmenter;
}

function toUnicodeTitleCase(unit: string) {
  const cp = unit.codePointAt(0)!;
  if (cp < 0x80) return unit.toUpperCase();
  // Georgian Mkhedruli has Mtavruli uppercase (all-caps) but no titlecase shift.
  if (cp >= 0x10d0 && cp <= 0x10ff) return unit;
  // Latin digraphs (ǆ, ǉ, ǌ, ǳ) map to their adjacent Titlecase_Letter forms (ǅ, ǈ, ǋ, ǲ).
  if (cp === 0x01c6 || cp === 0x01c9 || cp === 0x01cc || cp === 0x01f3) {
    return String.fromCharCode(cp - 1);
  }
  // Polytonic Greek vowels with ypogegrammeni map to prosgegrammeni titlecase forms.
  if (cp >= 0x1f80 && cp <= 0x1faf && (cp & 8) === 0) {
    return String.fromCharCode(cp + 8);
  }
  if (cp === 0x1fb3 || cp === 0x1fc3 || cp === 0x1ff3) {
    return String.fromCharCode(cp + 9);
  }
  const upper = unit.toUpperCase();
  // Multi-letter ligatures (ß, և, ﬀ–ﬆ, ﬓ–ﬗ) uppercase only their leading letter in titlecase.
  if (cp === 0x00df || cp === 0x0587 || (cp >= 0xfb00 && cp <= 0xfb17)) {
    return upper[0]! + upper.slice(1).toLowerCase();
  }
  if (cp >= 0x1fb2 && cp <= 0x1ff7 && upper.length > 1 && upper.endsWith("\u0399")) {
    return `${upper.slice(0, -1)}\u0345`;
  }
  return upper;
}

function isAscii(text: string) {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) >= 0x80) return false;
  }
  return true;
}

function isAsciiLetter(code: number) {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isAsciiDigit(code: number) {
  return code >= 0x30 && code <= 0x39;
}

function capitalizeAscii(text: string) {
  let inWord = false;
  let lastCopied = 0;
  let result = "";
  const len = text.length;
  for (let i = 0; i < len; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x61 && code <= 0x7a) {
      if (!inWord) {
        result += text.slice(lastCopied, i) + String.fromCharCode(code - 32);
        lastCopied = i + 1;
        inWord = true;
      }
    } else if ((code >= 0x41 && code <= 0x5a) || (code >= 0x30 && code <= 0x39)) {
      inWord = true;
    } else if (code === 0x5f) {
      // ExtendNumLet (`_`): continues a word without starting one.
    } else if (inWord && i > 0 && i + 1 < len) {
      const prev = text.charCodeAt(i - 1);
      const next = text.charCodeAt(i + 1);
      if (
        (code === 0x27 || code === 0x2e)
          ? (isAsciiLetter(prev) && isAsciiLetter(next)) || (isAsciiDigit(prev) && isAsciiDigit(next))
          : (code === 0x2c || code === 0x3b) && isAsciiDigit(prev) && isAsciiDigit(next)
      ) {
        continue;
      }
      inWord = false;
    } else {
      inWord = false;
    }
  }
  return lastCopied === 0 ? text : result + text.slice(lastCopied);
}

function isFallbackLetter(ch: string) {
  return FALLBACK_LETTER_RE.test(ch) && !FALLBACK_CJK_RE.test(ch);
}

function nextFallbackNonExtend(text: string, from: number) {
  for (let i = from; i < text.length;) {
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = text.slice(i, i + step);
    if (!FALLBACK_EXTEND_RE.test(ch)) return ch;
    i += step;
  }
  return "";
}

function capitalizeFallback(text: string) {
  let inWord = false;
  let lastBase = 0; // 0 = none, 1 = letter, 2 = number, 3 = extendNumLet
  let lastCopied = 0;
  let result = "";
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = text.slice(i, i + step);
    if (FALLBACK_EXTEND_RE.test(ch)) {
      // Combining marks and format characters are transparent to word state.
    } else if (isFallbackLetter(ch)) {
      if (!inWord) {
        if (LOWERCASE_RE.test(ch)) {
          const next = toUnicodeTitleCase(ch);
          if (next !== ch) {
            result += text.slice(lastCopied, i) + next;
            lastCopied = i + step;
          }
        }
        inWord = true;
      }
      lastBase = 1;
    } else if (FALLBACK_NUMBER_RE.test(ch)) {
      inWord = true;
      lastBase = 2;
    } else if (FALLBACK_EXTEND_NUM_LET_RE.test(ch)) {
      if (inWord) lastBase = 3;
    } else if (inWord && lastBase === 1 && FALLBACK_MID_LETTER_RE.test(ch)) {
      const nextCh = nextFallbackNonExtend(text, i + step);
      if (nextCh && isFallbackLetter(nextCh)) {
        lastBase = 0;
      } else {
        inWord = false;
        lastBase = 0;
      }
    } else if (inWord && lastBase === 2 && FALLBACK_MID_NUM_RE.test(ch)) {
      const nextCh = nextFallbackNonExtend(text, i + step);
      if (nextCh && FALLBACK_NUMBER_RE.test(nextCh)) {
        lastBase = 0;
      } else {
        inWord = false;
        lastBase = 0;
      }
    } else {
      inWord = false;
      lastBase = 0;
    }
    i += step;
  }
  return lastCopied === 0 ? text : result + text.slice(lastCopied);
}

function capitalizeText(text: string) {
  if (!text) return text;
  if (isAscii(text)) return capitalizeAscii(text);
  const segmenter = getWordSegmenter();
  if (!segmenter) return capitalizeFallback(text);

  let lastCopied = 0;
  let result = "";
  for (const { index, isWordLike, segment } of segmenter.segment(text)) {
    if (!isWordLike) continue;
    let subStart = 0;
    for (;;) {
      const colon = segment.indexOf(":", subStart);
      const sub = colon === -1
        ? (subStart === 0 ? segment : segment.slice(subStart))
        : segment.slice(subStart, colon);
      const match = FIRST_TYPOGRAPHIC_UNIT_RE.exec(sub);
      if (match) {
        const unit = match[0];
        if (LOWERCASE_RE.test(unit)) {
          const next = toUnicodeTitleCase(unit);
          if (next !== unit) {
            const unitIndex = index + subStart + match.index;
            result += text.slice(lastCopied, unitIndex) + next;
            lastCopied = unitIndex + unit.length;
          }
        }
      }
      if (colon === -1) break;
      subStart = colon + 1;
    }
  }
  return lastCopied === 0 ? text : result + text.slice(lastCopied);
}

export function applyTextTransform(text: string, textTransform: string) {
  switch (textTransform) {
    case "uppercase":
      return text.toUpperCase();
    case "lowercase":
      return text.toLowerCase();
    case "capitalize":
      return capitalizeText(text);
    default:
      return text;
  }
}

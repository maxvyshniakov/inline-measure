import {
  applyTextTransform,
  measureCanvasTextWithStyle,
  resolveCanvasStyleFromComputed,
  watchFontLoads,
} from "./internal.js";
import { prepareWrapText } from "./multiline-internal.js";

export interface InlineTextLineCountInput {
  /** The element whose font and wrapping styles the text has. */
  sourceElement: HTMLElement;
  text: string;
  /** Width of the text area in pixels, without padding and border. */
  width: number;
  /** Counts as if the element had this font size, in pixels. */
  fontSize?: number;
  /** Stops after this many lines: longer text returns `maxLines + 1`. */
  maxLines?: number;
}

const LINE_BREAK_RE = /\r\n|[\n\r]/;
const COLLAPSIBLE_RE = /[\t ]+/g;
const COLLAPSIBLE_ONLY_RE = /^[\t\n\r ]*$/;

/** How `white-space` treats line breaks, spaces and wrapping. */
function resolveWhiteSpace(computed: CSSStyleDeclaration) {
  switch (computed.whiteSpace) {
    case "pre":
      return { keepBreaks: true, keepSpaces: true, wrap: false };
    case "pre-wrap":
    case "break-spaces":
      return { keepBreaks: true, keepSpaces: true, wrap: true };
    case "pre-line":
      return { keepBreaks: true, keepSpaces: false, wrap: true };
    case "nowrap":
      return { keepBreaks: false, keepSpaces: false, wrap: false };
    default:
      return { keepBreaks: false, keepSpaces: false, wrap: true };
  }
}

function breaksInsideWords(computed: CSSStyleDeclaration) {
  return computed.overflowWrap === "break-word"
    || computed.overflowWrap === "anywhere"
    || computed.wordBreak === "break-word"
    || computed.wordBreak === "break-all";
}

const isCharacterStart = (value: string, position: number) => {
  const code = value.charCodeAt(position);
  return !(code >= 0xdc00 && code <= 0xdfff);
};

/**
 * Start of the spaces and tabs that end `value` before `position`: they hang
 * past the edge of a line. Collapsed text has no tabs left.
 */
function trimTrailingWhiteSpacePosition(value: string, position: number) {
  let trimmed = position;
  while (trimmed > 0) {
    const code = value.charCodeAt(trimmed - 1);
    if (code !== 32 && code !== 9) break;
    trimmed -= 1;
  }
  return trimmed;
}

/**
 * End of the longest part of `value` from `start` that fits; at least one
 * character. Grows from a short part, so that a long word is not measured
 * whole for each of its lines.
 */
function findFittingEnd(
  value: string,
  start: number,
  end: number,
  width: number,
  measure: (value: string) => number,
) {
  const fits = (position: number) => measure(value.slice(start, position)) <= width;

  let low = start;
  let high = start;
  let step = 16;
  while (high < end) {
    high = Math.min(end, high + step);
    if (!fits(high)) break;
    if (high === end) return end;
    low = high;
    step *= 2;
  }
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (fits(middle)) low = middle;
    else high = middle;
  }
  while (low > start && !isCharacterStart(value, low)) low -= 1;
  if (low > start) return low;
  let first = start + 1;
  while (first < end && !isCharacterStart(value, first)) first += 1;
  return first;
}

export interface InlineTextLineWidthsInput extends Omit<InlineTextLineCountInput, "maxLines"> {
  /** Stops after this many lines: longer text returns only their widths. */
  maxLines?: number;
}

/**
 * Lays `text` out at `width` and calls `onLine` with what each line draws, in
 * order: without the white space at its end, with the hyphen of a soft
 * hyphen it ends at. Returns the number of lines, or `maxLines + 1` when it
 * stops early; `onLine` is then called for the first `maxLines` lines.
 */
function layOutInlineTextLines(
  {
    sourceElement,
    text,
    width: givenWidth,
    fontSize,
    maxLines = Number.POSITIVE_INFINITY,
  }: InlineTextLineCountInput,
  onLine?: (line: string, measure: (value: string) => number) => void,
): number {
  // A hidden element gives 0 less its padding.
  const width = givenWidth > 0 ? givenWidth : 0;
  const computed = window.getComputedStyle(sourceElement);
  const { keepBreaks, keepSpaces, wrap } = resolveWhiteSpace(computed);
  const transformed = applyTextTransform(text, computed.textTransform);
  const paragraphs = keepBreaks ? transformed.split(LINE_BREAK_RE) : [transformed];
  // Outside a textarea, nothing stands on the line after the last break.
  if (keepBreaks && sourceElement.localName !== "textarea" && !paragraphs.at(-1)) paragraphs.pop();
  if (!keepBreaks && COLLAPSIBLE_ONLY_RE.test(transformed)) return 0;
  if (!wrap && !onLine) return Math.min(paragraphs.length, maxLines + 1);

  if (typeof document !== "undefined") watchFontLoads(document.fonts);
  const style = resolveCanvasStyleFromComputed(computed);
  if (fontSize !== undefined) style.font = style.font.replace(computed.fontSize, `${fontSize}px`);
  const measure = (value: string) => measureCanvasTextWithStyle(style, value);
  const breakWords = breaksInsideWords(computed);

  let lines = 0;
  for (const paragraph of paragraphs) {
    lines += 1;
    if (lines > maxLines) return lines;
    const { normalized, opportunities } = prepareWrapText(
      keepSpaces ? paragraph : paragraph.replace(COLLAPSIBLE_RE, " "),
      keepSpaces,
    );
    // What a line from `lineStart` draws when it ends at `position`.
    const drawn = (lineStart: number, position: number, softHyphen: boolean) => {
      // White space at the end of a line hangs past its edge.
      const line = normalized.slice(lineStart, Math.max(lineStart, trimTrailingWhiteSpacePosition(normalized, position)));
      return softHyphen && position < normalized.length ? `${line}-` : line;
    };
    if (!wrap) {
      onLine?.(drawn(0, normalized.length, false), measure);
      continue;
    }

    let lineStart = 0;
    let previousEnd = 0;
    let previousSoftHyphen = false;
    for (const { position, softHyphen } of opportunities) {
      if (measure(drawn(lineStart, position, softHyphen)) > width) {
        if (previousEnd > lineStart) {
          onLine?.(drawn(lineStart, previousEnd, previousSoftHyphen), measure);
          lines += 1;
          if (lines > maxLines) return lines;
          lineStart = previousEnd;
        }
        const contentEnd = trimTrailingWhiteSpacePosition(normalized, position);
        while (breakWords && lineStart < contentEnd) {
          let end = findFittingEnd(normalized, lineStart, contentEnd, width, measure);
          if (end >= contentEnd) {
            // The rest fits, but a line that ends at a soft hyphen draws a
            // hyphen too: then its last character goes on the next line.
            if (!softHyphen || measure(drawn(lineStart, position, softHyphen)) <= width) break;
            end = contentEnd - 1;
            while (end > lineStart && !isCharacterStart(normalized, end)) end -= 1;
            if (end <= lineStart) break;
          }
          onLine?.(normalized.slice(lineStart, end), measure);
          lineStart = end;
          lines += 1;
          if (lines > maxLines) return lines;
        }
      }
      previousEnd = position;
      previousSoftHyphen = softHyphen;
    }
    onLine?.(drawn(lineStart, normalized.length, false), measure);
  }
  return lines;
}

/**
 * An estimate of the lines `text` takes at `width`, with the element's font,
 * `white-space` and `overflow-wrap`. Measures with canvas and causes no layout.
 */
export function countInlineTextLines(input: InlineTextLineCountInput): number {
  return layOutInlineTextLines(input);
}

/**
 * The width in pixels of each line `text` takes at `width`, as
 * `countInlineTextLines` lays it out: what the line draws, without the white
 * space at its end, so a blank line is 0. A word that overflow-wrap does
 * not let break keeps its whole width, which can exceed `width`. Measures with
 * canvas and causes no layout.
 */
export function measureInlineTextLineWidths(input: InlineTextLineWidthsInput): number[] {
  const widths: number[] = [];
  layOutInlineTextLines(input, (line, measure) => {
    widths.push(line ? measure(line) : 0);
  });
  return widths;
}

import {
  applyTextTransform,
  measureCanvasTextWithStyle,
  resolveCanvasStyleFromComputed,
  watchFontLoads,
} from "./internal.js";
import {
  collapseWhitespace,
  isCollapsibleWhitespaceOnly,
  prepareWrapText,
  trimTrailingWhiteSpacePosition,
} from "./multiline-internal.js";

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

function needsGraphemeSegmentation(value: string) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0x80 || (code === 13 && value.charCodeAt(i + 1) === 10)) return true;
  }
  return false;
}

const graphemeSegmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : undefined;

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

function createGraphemeStartChecker(value: string): (position: number) => boolean {
  if (!needsGraphemeSegmentation(value)) return () => true;
  if (!graphemeSegmenter) {
    return (position: number) => {
      const code = value.charCodeAt(position);
      return !(code >= 0xdc00 && code <= 0xdfff);
    };
  }
  let starts: Uint8Array | undefined;
  return (position: number) => {
    if (starts === undefined) {
      starts = new Uint8Array(value.length);
      for (const segment of graphemeSegmenter.segment(value)) {
        starts[segment.index] = 1;
      }
    }
    return starts[position] === 1;
  };
}

function normalizeMaxLines(maxLines: number | undefined): number {
  if (maxLines === undefined || Number.isNaN(maxLines)) return Number.POSITIVE_INFINITY;
  if (maxLines <= 0) return 0;
  return Number.isFinite(maxLines) ? Math.floor(maxLines) : Number.POSITIVE_INFINITY;
}

/**
 * End of the longest part of `value` from `start` that fits; at least one
 * grapheme cluster. Grows from a short part, so that a long word is not
 * measured whole for each of its lines.
 */
function findFittingEnd(
  value: string,
  start: number,
  end: number,
  width: number,
  measure: (value: string) => number,
  isGraphemeStart: (position: number) => boolean,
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
  while (low > start && !isGraphemeStart(low)) low -= 1;
  if (low > start) return low;
  let first = start + 1;
  while (first < end && !isGraphemeStart(first)) first += 1;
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
    maxLines: givenMaxLines,
  }: InlineTextLineCountInput,
  onLine?: (line: string, measure: (value: string) => number) => void,
): number {
  // A hidden element gives 0 less its padding.
  const width = givenWidth > 0 ? givenWidth : 0;
  const maxLines = normalizeMaxLines(givenMaxLines);
  const computed = window.getComputedStyle(sourceElement);
  const { keepBreaks, keepSpaces, wrap } = resolveWhiteSpace(computed);
  const transformed = applyTextTransform(text, computed.textTransform);
  const paragraphs = keepBreaks ? transformed.split(LINE_BREAK_RE) : [transformed];
  // Outside a textarea, nothing stands on the line after the last break.
  if (keepBreaks && sourceElement.localName !== "textarea") {
    const last = paragraphs.at(-1);
    if (last !== undefined && (keepSpaces ? !last : isCollapsibleWhitespaceOnly(last))) {
      paragraphs.pop();
    }
  }
  if (!keepBreaks && isCollapsibleWhitespaceOnly(transformed)) return 0;
  if (!wrap && !onLine) return Math.min(paragraphs.length, maxLines + 1);

  if (typeof document !== "undefined") watchFontLoads(document.fonts);
  const style = resolveCanvasStyleFromComputed(computed, fontSize);
  const measure = (value: string) => measureCanvasTextWithStyle(style, value);
  const breakWords = breaksInsideWords(computed);

  let lines = 0;
  for (const paragraph of paragraphs) {
    lines += 1;
    if (lines > maxLines) return lines;
    if (!wrap) {
      const withSoftHyphens = keepSpaces ? paragraph : collapseWhitespace(paragraph);
      const normalized = withSoftHyphens.includes("\u00ad")
        ? withSoftHyphens.replaceAll("\u00ad", "")
        : withSoftHyphens;
      const trimmed = normalized.slice(0, trimTrailingWhiteSpacePosition(normalized, normalized.length, true));
      onLine?.(trimmed, measure);
      continue;
    }

    const { normalized, opportunities } = prepareWrapText(paragraph, keepSpaces);
    const isGraphemeStart = createGraphemeStartChecker(normalized);
    // What a line from `lineStart` draws when it ends at `position`.
    const drawn = (lineStart: number, position: number, softHyphen: boolean) => {
      // White space at the end of a line hangs past its edge.
      const line = normalized.slice(
        lineStart,
        Math.max(lineStart, trimTrailingWhiteSpacePosition(normalized, position, true)),
      );
      return softHyphen && position < normalized.length ? `${line}-` : line;
    };
    // In proportional fonts, a soft hyphen's "-" can be wider than the suffix
    // that follows it; check whether continuing past `index` fits a later
    // opportunity before committing a break.
    const fitsPastSoftHyphen = (lineStart: number, index: number) => {
      const current = opportunities[index]!;
      if (!current.softHyphen || current.position >= normalized.length) return false;
      if (measure(drawn(lineStart, current.position, false)) > width) return false;
      for (let nextIndex = index + 1; nextIndex < opportunities.length; nextIndex += 1) {
        const next = opportunities[nextIndex]!;
        if (measure(drawn(lineStart, next.position, next.softHyphen)) <= width) return true;
        if (!next.softHyphen || measure(drawn(lineStart, next.position, false)) > width) break;
      }
      return false;
    };

    let lineStart = 0;
    let previousEnd = 0;
    let previousSoftHyphen = false;
    for (let index = 0; index < opportunities.length; index += 1) {
      const { position, softHyphen } = opportunities[index]!;
      if (measure(drawn(lineStart, position, softHyphen)) > width) {
        if (fitsPastSoftHyphen(lineStart, index)) continue;
        if (previousEnd > lineStart) {
          onLine?.(drawn(lineStart, previousEnd, previousSoftHyphen), measure);
          lines += 1;
          if (lines > maxLines) return lines;
          lineStart = previousEnd;
          if (measure(drawn(lineStart, position, softHyphen)) > width && fitsPastSoftHyphen(lineStart, index)) {
            continue;
          }
        }
        const contentEnd = trimTrailingWhiteSpacePosition(normalized, position, true);
        let skipSoftHyphen = false;
        while (breakWords && lineStart < contentEnd) {
          let end = findFittingEnd(normalized, lineStart, contentEnd, width, measure, isGraphemeStart);
          if (end >= contentEnd) {
            // The rest fits, but a line that ends at a soft hyphen draws a
            // hyphen too: then its last grapheme goes on the next line unless
            // continuing past the soft hyphen fits.
            if (!softHyphen || measure(drawn(lineStart, position, softHyphen)) <= width) break;
            if (fitsPastSoftHyphen(lineStart, index)) {
              skipSoftHyphen = true;
              break;
            }
            end = contentEnd - 1;
            while (end > lineStart && !isGraphemeStart(end)) end -= 1;
            if (end <= lineStart) break;
          }
          const drawnEnd = Math.max(lineStart, trimTrailingWhiteSpacePosition(normalized, end, true));
          onLine?.(normalized.slice(lineStart, drawnEnd), measure);
          let nextStart = end;
          while (nextStart < contentEnd) {
            const code = normalized.charCodeAt(nextStart);
            if (code !== 32 && code !== 9) break;
            nextStart += 1;
          }
          lineStart = nextStart;
          lines += 1;
          if (lines > maxLines) return lines;
        }
        if (skipSoftHyphen) continue;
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

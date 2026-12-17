import {
  applyTextTransform,
  measureCanvasTextWithStyle,
  resolveCanvasStyleFromComputed,
  watchFontLoads,
} from "./internal.js";
import { prepareWrapText, trimTrailingCollapsibleSpacePosition } from "./multiline-internal.js";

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

/** End of the longest start of the word that fits; at least one character. */
function findFittingEnd(
  value: string,
  start: number,
  end: number,
  width: number,
  measure: (value: string) => number,
) {
  const ends: number[] = [];
  let position = start;
  for (const character of value.slice(start, end)) {
    position += character.length;
    ends.push(position);
  }
  let low = 0;
  let high = ends.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(value.slice(start, ends[middle])) <= width) low = middle;
    else high = middle - 1;
  }
  return ends[low]!;
}

/**
 * How many lines `text` takes at `width`, with the element's font, `white-space`
 * and `overflow-wrap`. Measures with canvas and causes no layout.
 */
export function countInlineTextLines({
  sourceElement,
  text,
  width,
  fontSize,
  maxLines = Number.POSITIVE_INFINITY,
}: InlineTextLineCountInput): number {
  const computed = window.getComputedStyle(sourceElement);
  const { keepBreaks, keepSpaces, wrap } = resolveWhiteSpace(computed);
  const transformed = applyTextTransform(text, computed.textTransform);
  const paragraphs = keepBreaks ? transformed.split(LINE_BREAK_RE) : [transformed];
  if (!keepBreaks && !transformed.trim()) return 0;
  if (!wrap) return Math.min(paragraphs.length, maxLines + 1);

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

    let lineStart = 0;
    let previousEnd = 0;
    for (const { position, softHyphen } of opportunities) {
      // Spaces at the end of a line hang past its edge.
      const contentEnd = trimTrailingCollapsibleSpacePosition(normalized, position);
      const fits = () => {
        const line = normalized.slice(lineStart, Math.max(lineStart, contentEnd));
        return measure(softHyphen && position < normalized.length ? `${line}-` : line) <= width;
      };
      if (!fits()) {
        if (previousEnd > lineStart) {
          lines += 1;
          if (lines > maxLines) return lines;
          lineStart = previousEnd;
        }
        while (breakWords && !fits()) {
          const end = findFittingEnd(normalized, lineStart, contentEnd, width, measure);
          if (end >= contentEnd) break;
          lineStart = end;
          lines += 1;
          if (lines > maxLines) return lines;
        }
      }
      previousEnd = position;
    }
  }
  return lines;
}

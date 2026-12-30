import type { StyledSpan } from './ansi';
import type { LogLevelFilter } from '../types';

export interface LogFilterOptions {
  query: string;
  isRegex: boolean;
  caseSensitive: boolean;
  level: LogLevelFilter;
  mode: 'filter' | 'highlight';
}

export interface CompiledMatcher {
  hasQuery: boolean;
  invalidRegex: boolean;
  test: (text: string) => boolean;
  findRanges: (text: string) => MatchRange[];
}

export interface MatchRange {
  start: number;
  end: number;
}

export interface HighlightedSpan extends StyledSpan {
  highlighted?: boolean;
  activeMatch?: boolean;
}

const LEVEL_PATTERNS: Record<Exclude<LogLevelFilter, 'ALL'>, RegExp> = {
  ERROR: /(?:\b(?:ERR|ERROR|FATAL|CRIT|CRITICAL|PANIC)\b|\[(?:E|ERR|ERROR)\]|<err>)/i,
  WARN: /(?:\b(?:WRN|WARN|WARNING)\b|\[(?:W|WRN|WARN)\]|<wrn>)/i,
  INFO: /(?:\b(?:INF|INFO)\b|\[(?:I|INF|INFO)\]|<inf>)/i,
  DEBUG: /(?:\b(?:DBG|DEBUG|TRACE|VRB|VERBOSE)\b|\[(?:D|DBG|DEBUG|T|TRACE)\]|<dbg>)/i,
};

export function matchesLevel(plainText: string, level: LogLevelFilter): boolean {
  if (level === 'ALL') return true;
  return LEVEL_PATTERNS[level].test(plainText);
}

export function compileMatcher(
  query: string,
  isRegex: boolean,
  caseSensitive: boolean
): CompiledMatcher {
  if (!query) {
    return {
      hasQuery: false,
      invalidRegex: false,
      test: () => true,
      findRanges: () => [],
    };
  }

  if (isRegex) {
    try {
      const flags = caseSensitive ? 'g' : 'gi';
      const re = new RegExp(query, flags);
      return {
        hasQuery: true,
        invalidRegex: false,
        test: (text: string) => {
          re.lastIndex = 0;
          return re.test(text);
        },
        findRanges: (text: string) => {
          const ranges: MatchRange[] = [];
          re.lastIndex = 0;
          let m: RegExpExecArray | null;
          let guard = 0;
          while ((m = re.exec(text)) !== null && guard++ < 500) {
            if (m[0].length === 0) {
              re.lastIndex += 1;
              continue;
            }
            ranges.push({ start: m.index, end: m.index + m[0].length });
          }
          return ranges;
        },
      };
    } catch {
      // Invalid regex safe fallback: treat as literal substring match and flag invalidRegex
      const needle = caseSensitive ? query : query.toLowerCase();
      return {
        hasQuery: true,
        invalidRegex: true,
        test: (text: string) => {
          const haystack = caseSensitive ? text : text.toLowerCase();
          return haystack.includes(needle);
        },
        findRanges: (text: string) => findLiteralRanges(text, needle, caseSensitive),
      };
    }
  }

  const needle = caseSensitive ? query : query.toLowerCase();
  return {
    hasQuery: true,
    invalidRegex: false,
    test: (text: string) => {
      const haystack = caseSensitive ? text : text.toLowerCase();
      return haystack.includes(needle);
    },
    findRanges: (text: string) => findLiteralRanges(text, needle, caseSensitive),
  };
}

function findLiteralRanges(
  text: string,
  needle: string,
  caseSensitive: boolean
): MatchRange[] {
  if (!needle) return [];
  const haystack = caseSensitive ? text : text.toLowerCase();
  const ranges: MatchRange[] = [];
  let from = 0;
  let guard = 0;
  while (from <= haystack.length - needle.length && guard++ < 500) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) break;
    ranges.push({ start: idx, end: idx + needle.length });
    from = idx + Math.max(1, needle.length);
  }
  return ranges;
}

export function shouldShowLine(
  plainText: string,
  options: LogFilterOptions,
  matcher: CompiledMatcher
): boolean {
  if (!matchesLevel(plainText, options.level)) {
    return false;
  }
  if (options.mode === 'filter' && matcher.hasQuery) {
    return matcher.test(plainText);
  }
  return true;
}

/**
 * Splits ANSI-styled spans against plain-text match ranges without breaking ANSI styling.
 */
export function applyHighlightsToSpans(
  spans: StyledSpan[],
  ranges: MatchRange[],
  isActiveLine = false
): HighlightedSpan[] {
  if (!ranges.length || !spans.length) {
    return spans;
  }

  const result: HighlightedSpan[] = [];
  let cursor = 0;
  let rangeIdx = 0;

  for (const span of spans) {
    const spanStart = cursor;
    const spanEnd = cursor + span.text.length;
    let pos = spanStart;

    while (rangeIdx < ranges.length && ranges[rangeIdx].end <= pos) {
      rangeIdx++;
    }

    while (rangeIdx < ranges.length && ranges[rangeIdx].start < spanEnd) {
      const r = ranges[rangeIdx];
      const matchStart = Math.max(pos, r.start);
      const matchEnd = Math.min(spanEnd, r.end);

      if (matchStart > pos) {
        result.push({
          ...span,
          text: span.text.slice(pos - spanStart, matchStart - spanStart),
        });
      }

      if (matchEnd > matchStart) {
        result.push({
          ...span,
          text: span.text.slice(matchStart - spanStart, matchEnd - spanStart),
          highlighted: true,
          activeMatch: isActiveLine,
        });
      }

      pos = matchEnd;
      if (r.end <= spanEnd) {
        rangeIdx++;
      } else {
        break;
      }
    }

    if (pos < spanEnd) {
      result.push({
        ...span,
        text: span.text.slice(pos - spanStart),
      });
    }

    cursor = spanEnd;
  }

  return result;
}

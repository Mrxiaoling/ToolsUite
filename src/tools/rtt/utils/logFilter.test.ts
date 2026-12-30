import { describe, expect, it } from 'vitest';
import {
  applyHighlightsToSpans,
  compileMatcher,
  matchesLevel,
  shouldShowLine,
} from './logFilter';
import { parseAnsi } from './ansi';

describe('logFilter utils', () => {
  it('filters by quick log level', () => {
    expect(matchesLevel('[ERR] bus fault', 'ERROR')).toBe(true);
    expect(matchesLevel('INFO boot ok', 'ERROR')).toBe(false);
    expect(matchesLevel('WRN low voltage', 'WARN')).toBe(true);
    expect(matchesLevel('[I] sensor ready', 'INFO')).toBe(true);
    expect(matchesLevel('DBG tick=42', 'DEBUG')).toBe(true);
    expect(matchesLevel('anything goes', 'ALL')).toBe(true);
  });

  it('supports case-sensitive and case-insensitive keyword matching', () => {
    const ci = compileMatcher('spi', false, false);
    expect(ci.invalidRegex).toBe(false);
    expect(ci.test('SPI0 ready')).toBe(true);
    expect(ci.findRanges('spi0 and SPI1')).toEqual([
      { start: 0, end: 3 },
      { start: 9, end: 12 },
    ]);

    const cs = compileMatcher('SPI', false, true);
    expect(cs.test('spi0 ready')).toBe(false);
    expect(cs.test('SPI0 ready')).toBe(true);
  });

  it('supports regex matching and safely falls back on invalid regex', () => {
    const re = compileMatcher('ch[0-9]+', true, false);
    expect(re.invalidRegex).toBe(false);
    expect(re.test('data on CH12')).toBe(true);
    expect(re.findRanges('ch0 ch12')).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 8 },
    ]);

    const bad = compileMatcher('[unclosed', true, false);
    expect(bad.invalidRegex).toBe(true);
    expect(bad.test('literal [unclosed value')).toBe(true);
    expect(bad.test('no match')).toBe(false);
  });

  it('distinguishes filter mode vs highlight mode', () => {
    const matcher = compileMatcher('motor', false, false);
    expect(
      shouldShowLine(
        'INFO sensor ok',
        { query: 'motor', isRegex: false, caseSensitive: false, level: 'ALL', mode: 'filter' },
        matcher
      )
    ).toBe(false);
    expect(
      shouldShowLine(
        'INFO sensor ok',
        {
          query: 'motor',
          isRegex: false,
          caseSensitive: false,
          level: 'ALL',
          mode: 'highlight',
        },
        matcher
      )
    ).toBe(true);
  });

  it('applies match highlights across ANSI-styled spans without losing styling', () => {
    const spans = parseAnsi('\x1b[32mINFO\x1b[0m motor_ctrl ready');
    const matcher = compileMatcher('FO mot', false, false);
    const ranges = matcher.findRanges('INFO motor_ctrl ready');
    const highlighted = applyHighlightsToSpans(spans, ranges, true);

    const hlTexts = highlighted.filter((s) => s.highlighted).map((s) => s.text);
    expect(hlTexts.join('')).toBe('FO mot');
    expect(highlighted.find((s) => s.text === 'FO')?.activeMatch).toBe(true);
    expect(highlighted.find((s) => s.text === 'IN')?.fg).toContain('--ansi-green');
  });
});

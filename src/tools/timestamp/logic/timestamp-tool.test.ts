import { describe, expect, it } from 'vitest';
import {
  convertDateTimeToTimestamp,
  convertTimestampBatch,
  convertTimestampToDateTime,
  formatDateTimeInTimeZone,
  getCurrentTimestampValue,
  listTimeZones,
  normalizeTimestampUnit,
  parseDateTimeInput,
  parseTimestampInput,
} from './index';

describe('timestamp-tool', () => {
  it('lists common time zones with UTC and Asia/Shanghai', () => {
    const zones = listTimeZones();
    expect(zones).toContain('UTC');
    expect(zones).toContain('Asia/Shanghai');
  });

  it('normalizes timestamp units', () => {
    expect(normalizeTimestampUnit('sec')).toBe('seconds');
    expect(normalizeTimestampUnit('milliseconds')).toBe('milliseconds');
    expect(normalizeTimestampUnit('unknown')).toBeUndefined();
  });

  it('returns the current timestamp for seconds and milliseconds', () => {
    expect(getCurrentTimestampValue('seconds', 1773892864123)).toBe('1773892864');
    expect(getCurrentTimestampValue('milliseconds', 1773892864123)).toBe('1773892864123');
  });

  it('parses timestamp and datetime inputs', () => {
    expect(parseTimestampInput('1773892667', 'seconds')).toEqual({ ok: true, data: 1773892667000 });
    expect(parseTimestampInput('abc', 'seconds').ok).toBe(false);

    const dateTimeResult = parseDateTimeInput('2026-03-19 11:57:47.125');
    expect(dateTimeResult.ok).toBe(true);
    expect(dateTimeResult.data).toMatchObject({
      year: 2026,
      month: 3,
      day: 19,
      hour: 11,
      minute: 57,
      second: 47,
      millisecond: 125,
    });
    expect(parseDateTimeInput('2026-02-31 00:00:00').ok).toBe(false);
  });

  it('formats timestamps in a target time zone', () => {
    expect(formatDateTimeInTimeZone(0, 'UTC')).toEqual({ ok: true, data: '1970-01-01 00:00:00' });
    expect(formatDateTimeInTimeZone(0, 'Asia/Shanghai')).toEqual({
      ok: true,
      data: '1970-01-01 08:00:00',
    });
  });

  it('converts timestamps to date time strings', () => {
    expect(convertTimestampToDateTime('0', 'seconds', 'UTC')).toEqual({
      ok: true,
      data: '1970-01-01 00:00:00',
    });
    expect(convertTimestampToDateTime('250', 'milliseconds', 'UTC')).toEqual({
      ok: true,
      data: '1970-01-01 00:00:00.250',
    });
  });

  it('converts date time strings to timestamps', () => {
    expect(convertDateTimeToTimestamp('1970-01-01 08:00:00', 'seconds', 'Asia/Shanghai')).toEqual({
      ok: true,
      data: '0',
    });
    expect(
      convertDateTimeToTimestamp('1970-01-01 08:00:00.250', 'milliseconds', 'Asia/Shanghai')
    ).toEqual({
      ok: true,
      data: '250',
    });
    expect(
      convertDateTimeToTimestamp('1970-01-01 08:00:00.250', 'seconds', 'Asia/Shanghai')
    ).toEqual({
      ok: true,
      data: '0.25',
    });
  });

  it('batch converts timestamp lines', () => {
    const result = convertTimestampBatch(
      '0\n250\ninvalid',
      'timestamp-to-datetime',
      'milliseconds',
      'UTC'
    );
    expect(result.ok).toBe(true);
    expect(result.data?.successCount).toBe(2);
    expect(result.data?.failureCount).toBe(1);
    expect(result.data?.outputText).toContain('1970-01-01 00:00:00.250');
    expect(result.data?.outputText).toContain('第3行错误');
  });

  it('batch converts date time lines', () => {
    const result = convertTimestampBatch(
      '1970-01-01 08:00:00\n1970-01-01 08:00:00.250',
      'datetime-to-timestamp',
      'milliseconds',
      'Asia/Shanghai'
    );

    expect(result.ok).toBe(true);
    expect(result.data?.outputText).toBe('0\n250');
  });
});

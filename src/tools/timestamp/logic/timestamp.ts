import type {
  BatchConversionDirection,
  BatchConversionResult,
  BatchConversionRow,
  ParsedDateTime,
  Result,
  TimestampUnit,
} from './types';

const fallbackTimeZones = [
  'Asia/Shanghai',
  'UTC',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
];

const dateTimeFormatterCache = new Map<string, Intl.DateTimeFormat>();

function pad(value: number, length = 2) {
  return String(value).padStart(length, '0');
}

function getSupportedTimeZoneValues() {
  const intlWithSupportedValues = Intl as typeof Intl & {
    supportedValuesOf?: (key: 'timeZone') => string[];
  };

  if (typeof intlWithSupportedValues.supportedValuesOf === 'function') {
    try {
      return intlWithSupportedValues.supportedValuesOf('timeZone');
    } catch {
      return [];
    }
  }

  return [];
}

function buildTimeZoneList() {
  const detectedTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const priorities = [detectedTimeZone, 'Asia/Shanghai', 'UTC'].filter((value): value is string =>
    Boolean(value)
  );
  const prioritySet = new Set(priorities);
  const extraZones = [...getSupportedTimeZoneValues(), ...fallbackTimeZones].filter(
    (value) => !prioritySet.has(value)
  );

  return [
    ...priorities,
    ...Array.from(new Set(extraZones)).sort((left, right) => left.localeCompare(right)),
  ];
}

function getDateTimeFormatter(timeZone: string) {
  let formatter = dateTimeFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hour12: false,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    dateTimeFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

function validateTimeZone(timeZone: string): Result<string> {
  const normalized = timeZone.trim();
  if (!normalized) {
    return { ok: false, error: '请选择时区。' };
  }

  try {
    getDateTimeFormatter(normalized).format(new Date(0));
    return { ok: true, data: normalized };
  } catch {
    return { ok: false, error: '时区无效或当前环境不支持该时区。' };
  }
}

function getZonedParts(timestampMs: number, timeZone: string): ParsedDateTime {
  const parts = getDateTimeFormatter(timeZone).formatToParts(new Date(timestampMs));
  const values: Record<string, number> = {
    year: 0,
    month: 0,
    day: 0,
    hour: 0,
    minute: 0,
    second: 0,
  };

  for (const part of parts) {
    if (part.type in values) {
      values[part.type] = Number.parseInt(part.value, 10);
    }
  }

  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour === 24 ? 0 : values.hour,
    minute: values.minute,
    second: values.second,
    millisecond: ((timestampMs % 1000) + 1000) % 1000,
  };
}

function formatParsedDateTime(value: ParsedDateTime, includeMilliseconds = false) {
  const formatted = `${pad(value.year, 4)}-${pad(value.month)}-${pad(value.day)} ${pad(value.hour)}:${pad(
    value.minute
  )}:${pad(value.second)}`;

  if (includeMilliseconds) {
    return `${formatted}.${pad(value.millisecond, 3)}`;
  }

  return formatted;
}

function getTimeZoneOffsetMs(timeZone: string, timestampMs: number) {
  const truncated = timestampMs - (timestampMs % 1000);
  const parts = getZonedParts(truncated, timeZone);
  const zonedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0
  );
  return zonedAsUtc - truncated;
}

function sameDateTime(left: ParsedDateTime, right: ParsedDateTime) {
  return (
    left.year === right.year &&
    left.month === right.month &&
    left.day === right.day &&
    left.hour === right.hour &&
    left.minute === right.minute &&
    left.second === right.second &&
    left.millisecond === right.millisecond
  );
}

export function listTimeZones() {
  return buildTimeZoneList();
}

export function getCurrentTimestampValue(unit: TimestampUnit, nowMs = Date.now()) {
  return unit === 'milliseconds' ? String(nowMs) : String(Math.floor(nowMs / 1000));
}

export function normalizeTimestampUnit(input: string): TimestampUnit | undefined {
  const normalized = input.trim().toLowerCase();

  switch (normalized) {
    case 's':
    case 'sec':
    case 'second':
    case 'seconds':
      return 'seconds';
    case 'ms':
    case 'msec':
    case 'millisecond':
    case 'milliseconds':
      return 'milliseconds';
    default:
      return undefined;
  }
}

export function parseTimestampInput(input: string | number, unit: TimestampUnit): Result<number> {
  const value = typeof input === 'number' ? String(input) : input.trim();
  if (!value) {
    return { ok: false, error: '请输入时间戳。' };
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) {
    return { ok: false, error: '时间戳格式无效。' };
  }

  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return { ok: false, error: '时间戳超出可处理范围。' };
  }

  const timestampMs = unit === 'milliseconds' ? Math.trunc(numeric) : Math.round(numeric * 1000);
  return { ok: true, data: timestampMs };
}

export function parseDateTimeInput(input: string): Result<ParsedDateTime> {
  const normalized = input.trim();
  if (!normalized) {
    return { ok: false, error: '请输入日期时间。' };
  }

  const match = normalized.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2})(?::(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,3}))?)?)?)?$/
  );
  if (!match) {
    return { ok: false, error: '日期时间格式无效，请使用 YYYY-MM-DD HH:mm:ss。' };
  }

  const parsed: ParsedDateTime = {
    year: Number.parseInt(match[1] ?? '0', 10),
    month: Number.parseInt(match[2] ?? '0', 10),
    day: Number.parseInt(match[3] ?? '0', 10),
    hour: Number.parseInt(match[4] ?? '0', 10),
    minute: Number.parseInt(match[5] ?? '0', 10),
    second: Number.parseInt(match[6] ?? '0', 10),
    millisecond: Number.parseInt((match[7] ?? '0').padEnd(3, '0'), 10),
  };

  if (parsed.month < 1 || parsed.month > 12) {
    return { ok: false, error: '月份必须在 1 到 12 之间。' };
  }
  if (parsed.day < 1 || parsed.day > 31) {
    return { ok: false, error: '日期必须在 1 到 31 之间。' };
  }
  if (parsed.hour < 0 || parsed.hour > 23) {
    return { ok: false, error: '小时必须在 0 到 23 之间。' };
  }
  if (parsed.minute < 0 || parsed.minute > 59) {
    return { ok: false, error: '分钟必须在 0 到 59 之间。' };
  }
  if (parsed.second < 0 || parsed.second > 59) {
    return { ok: false, error: '秒必须在 0 到 59 之间。' };
  }
  if (parsed.millisecond < 0 || parsed.millisecond > 999) {
    return { ok: false, error: '毫秒必须在 0 到 999 之间。' };
  }

  const verification = new Date(
    Date.UTC(
      parsed.year,
      parsed.month - 1,
      parsed.day,
      parsed.hour,
      parsed.minute,
      parsed.second,
      parsed.millisecond
    )
  );

  if (
    verification.getUTCFullYear() !== parsed.year ||
    verification.getUTCMonth() + 1 !== parsed.month ||
    verification.getUTCDate() !== parsed.day ||
    verification.getUTCHours() !== parsed.hour ||
    verification.getUTCMinutes() !== parsed.minute ||
    verification.getUTCSeconds() !== parsed.second ||
    verification.getUTCMilliseconds() !== parsed.millisecond
  ) {
    return { ok: false, error: '日期时间不存在，请检查输入。' };
  }

  return { ok: true, data: parsed };
}

export function formatDateTimeInTimeZone(
  timestampMs: number,
  timeZone: string,
  includeMilliseconds = false
): Result<string> {
  const timeZoneResult = validateTimeZone(timeZone);
  if (!timeZoneResult.ok || !timeZoneResult.data) {
    return { ok: false, error: timeZoneResult.error };
  }

  if (!Number.isFinite(timestampMs)) {
    return { ok: false, error: '时间戳超出可处理范围。' };
  }

  const parts = getZonedParts(timestampMs, timeZoneResult.data);
  return { ok: true, data: formatParsedDateTime(parts, includeMilliseconds) };
}

export function convertTimestampToDateTime(
  input: string | number,
  unit: TimestampUnit,
  timeZone: string
): Result<string> {
  const timestampResult = parseTimestampInput(input, unit);
  if (!timestampResult.ok || timestampResult.data === undefined) {
    return { ok: false, error: timestampResult.error };
  }

  const includeMilliseconds = unit === 'milliseconds' || timestampResult.data % 1000 !== 0;
  return formatDateTimeInTimeZone(timestampResult.data, timeZone, includeMilliseconds);
}

function formatTimestampOutput(timestampMs: number, unit: TimestampUnit) {
  if (unit === 'milliseconds') {
    return String(timestampMs);
  }

  const seconds = timestampMs / 1000;
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(3).replace(/\.?0+$/, '');
}

export function convertDateTimeToTimestamp(
  input: string,
  unit: TimestampUnit,
  timeZone: string
): Result<string> {
  const parsedResult = parseDateTimeInput(input);
  if (!parsedResult.ok || !parsedResult.data) {
    return { ok: false, error: parsedResult.error };
  }

  const timeZoneResult = validateTimeZone(timeZone);
  if (!timeZoneResult.ok || !timeZoneResult.data) {
    return { ok: false, error: timeZoneResult.error };
  }

  const parsed = parsedResult.data;
  const utcGuess = Date.UTC(
    parsed.year,
    parsed.month - 1,
    parsed.day,
    parsed.hour,
    parsed.minute,
    parsed.second,
    parsed.millisecond
  );

  let offset = getTimeZoneOffsetMs(timeZoneResult.data, utcGuess);
  let resolvedTimestamp = utcGuess - offset;
  const nextOffset = getTimeZoneOffsetMs(timeZoneResult.data, resolvedTimestamp);
  if (nextOffset !== offset) {
    offset = nextOffset;
    resolvedTimestamp = utcGuess - offset;
  }

  const verification = getZonedParts(resolvedTimestamp, timeZoneResult.data);
  if (!sameDateTime(parsed, verification)) {
    return { ok: false, error: '该时区下不存在这个本地时间，或输入存在歧义。' };
  }

  return { ok: true, data: formatTimestampOutput(resolvedTimestamp, unit) };
}

export function convertTimestampBatch(
  input: string,
  direction: BatchConversionDirection,
  unit: TimestampUnit,
  timeZone: string
): Result<BatchConversionResult> {
  const lines = input.replace(/\r\n/g, '\n').split('\n');
  if (lines.every((line) => !line.trim())) {
    return { ok: false, error: '请输入需要批量转换的内容。' };
  }

  const rows: BatchConversionRow[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? '';
    const trimmed = rawLine.trim();

    if (!trimmed) {
      rows.push({
        lineNumber: index + 1,
        input: rawLine,
        ok: true,
        output: '',
      });
      continue;
    }

    const result =
      direction === 'timestamp-to-datetime'
        ? convertTimestampToDateTime(trimmed, unit, timeZone)
        : convertDateTimeToTimestamp(trimmed, unit, timeZone);

    rows.push({
      lineNumber: index + 1,
      input: rawLine,
      ok: result.ok,
      output: result.data ?? `第${index + 1}行错误：${result.error ?? '转换失败。'}`,
      error: result.error,
    });
  }

  const successCount = rows.filter((row) => row.ok && row.input.trim()).length;
  const failureCount = rows.filter((row) => !row.ok).length;

  return {
    ok: true,
    data: {
      rows,
      outputText: rows.map((row) => row.output).join('\n'),
      successCount,
      failureCount,
    },
  };
}

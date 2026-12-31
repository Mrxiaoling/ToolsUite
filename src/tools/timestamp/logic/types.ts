export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export type TimestampUnit = 'seconds' | 'milliseconds';

export type BatchConversionDirection = 'timestamp-to-datetime' | 'datetime-to-timestamp';

export interface ParsedDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

export interface BatchConversionRow {
  lineNumber: number;
  input: string;
  ok: boolean;
  output: string;
  error?: string;
}

export interface BatchConversionResult {
  rows: BatchConversionRow[];
  outputText: string;
  successCount: number;
  failureCount: number;
}

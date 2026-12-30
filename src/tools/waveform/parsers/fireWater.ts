import { MAX_WAVEFORM_CHANNELS, type WaveformParsedSample } from '../types';

const MAX_LINE_BYTES = 8 * 1024;
const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_.-]*$/;

function parseFiniteNumber(token: string): number | null {
  const trimmed = token.trim();
  if (!trimmed || !NUMBER_RE.test(trimmed)) {
    return null;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse a single FireWater line into channel values and optional dynamic names.
 * Supported formats:
 * - CSV: `1.2, 3.4, -5.6`
 * - Prefixed CSV: `motor: 1.2, 3.4` or `pid=1.2, 3.4`
 * - KV pairs: `temp=25.4, pwm=800` or `a:1.2, b:3.4`
 * Drops NaN/Inf tokens and returns null if no valid finite numbers exist.
 */
export function parseFireWaterLine(rawLine: string): WaveformParsedSample | null {
  let line = rawLine.trim();
  if (!line) return null;

  let prefix: string | null = null;
  let body = line;

  // Check for prefixed CSV: e.g. "motor: 1.2, 3.4" (only if the rest isn't a KV pair)
  const firstComma = line.indexOf(',');
  const sepMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_.-]*)\s*([:=])\s*(.+)$/);
  if (sepMatch) {
    const [, lhs, , rhs] = sepMatch;
    if (firstComma === -1) {
      // Single KV pair: "temp=25.4" or "a:1.2"
      const v = parseFiniteNumber(rhs);
      if (v === null) return null;
      return { values: [v], names: [lhs] };
    }
    // Multiple comma-separated parts: decide if "motor: 1.2, 3.4" vs "a:1.2, b:3.4"
    const rhsParts = rhs.split(',');
    const secondPart = rhsParts[1]?.trim() ?? '';
    const secondIsKv =
      secondPart.includes('=') ||
      (secondPart.includes(':') && IDENT_RE.test(secondPart.slice(0, secondPart.indexOf(':')).trim()));
    if (!secondIsKv) {
      prefix = lhs;
      body = rhs;
    }
  }

  const parts = body.split(',');
  const values: (number | null)[] = [];
  const names: string[] = [];
  let hasNames = false;
  let finiteCount = 0;

  for (let i = 0; i < parts.length && values.length < MAX_WAVEFORM_CHANNELS; i++) {
    const part = parts[i].trim();
    if (!part) continue;

    // KV token: "temp=25.4" or "a:1.2"
    const eqIdx = part.indexOf('=');
    const colIdx = part.indexOf(':');
    let kvIdx = -1;
    if (eqIdx > 0 && (colIdx === -1 || eqIdx < colIdx)) {
      kvIdx = eqIdx;
    } else if (colIdx > 0) {
      kvIdx = colIdx;
    }

    if (kvIdx > 0) {
      const key = part.slice(0, kvIdx).trim();
      const valStr = part.slice(kvIdx + 1).trim();
      if (IDENT_RE.test(key)) {
        const val = parseFiniteNumber(valStr);
        if (val === null) continue;
        values.push(val);
        names.push(key);
        hasNames = true;
        finiteCount++;
        continue;
      }
    }

    const val = parseFiniteNumber(part);
    if (val === null) continue;
    values.push(val);
    if (prefix) {
      names.push(parts.length === 1 ? prefix : `${prefix}_${values.length - 1}`);
      hasNames = true;
    } else {
      names.push(`ch${values.length - 1}`);
    }
    finiteCount++;
  }

  if (finiteCount === 0) {
    return null;
  }

  return hasNames ? { values, names } : { values };
}

/**
 * Streaming line parser for VOFA+ FireWater protocol.
 * Drops lines > 8 KiB without buffering unbounded memory.
 */
export class FireWaterParser {
  private buffer = '';
  private droppingLine = false;
  private lastWasCr = false;
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });

  reset(): void {
    this.buffer = '';
    this.droppingLine = false;
    this.lastWasCr = false;
  }

  pushBytes(chunk: Uint8Array): WaveformParsedSample[] {
    if (chunk.length === 0) return [];
    const text = this.decoder.decode(chunk, { stream: true });
    return this.pushText(text);
  }

  pushText(text: string): WaveformParsedSample[] {
    if (!text) return [];
    const out: WaveformParsedSample[] = [];

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      if (ch === '\n' && this.lastWasCr) {
        this.lastWasCr = false;
        continue;
      }
      this.lastWasCr = false;

      if (ch === '\r' || ch === '\n') {
        if (ch === '\r') {
          this.lastWasCr = true;
        }
        if (!this.droppingLine && this.buffer.length > 0) {
          const parsed = parseFireWaterLine(this.buffer);
          if (parsed) {
            out.push(parsed);
          }
        }
        this.buffer = '';
        this.droppingLine = false;
        continue;
      }

      if (this.droppingLine) {
        continue;
      }

      if (this.buffer.length >= MAX_LINE_BYTES) {
        this.buffer = '';
        this.droppingLine = true;
        continue;
      }

      this.buffer += ch;
    }

    return out;
  }
}

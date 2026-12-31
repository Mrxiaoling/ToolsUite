import type { RttEncoding } from '../types';

export interface RttEncodingOption {
  id: RttEncoding;
  label: string;
}

export const RTT_ENCODINGS: RttEncodingOption[] = [
  { id: 'utf-8', label: 'UTF-8' },
  { id: 'gbk', label: 'GBK' },
  { id: 'gb18030', label: 'GB18030' },
  { id: 'big5', label: 'Big5' },
  { id: 'shift_jis', label: 'Shift-JIS' },
  { id: 'euc-kr', label: 'EUC-KR' },
  { id: 'windows-1252', label: 'Windows-1252' },
];

const ENCODING_IDS = new Set<string>(RTT_ENCODINGS.map((e) => e.id));
export const DEFAULT_RTT_ENCODING_STORAGE_KEY = 'toolsuite.rtt.encoding';

export function isRttEncoding(value: unknown): value is RttEncoding {
  return typeof value === 'string' && ENCODING_IDS.has(value);
}

export function loadStoredRttEncoding(
  storageKey: string = DEFAULT_RTT_ENCODING_STORAGE_KEY
): RttEncoding {
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(storageKey);
      if (isRttEncoding(stored)) return stored;
    }
  } catch {
    // Ignore storage failures (private mode, tests, etc.)
  }
  return 'utf-8';
}

export function storeRttEncoding(
  encoding: RttEncoding,
  storageKey: string = DEFAULT_RTT_ENCODING_STORAGE_KEY
): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(storageKey, encoding);
    }
  } catch {
    // Ignore storage failures
  }
}

/**
 * Streaming decoders are kept per (session, channel, encoding) so that a
 * multi-byte character split across two RTT reads is decoded correctly.
 */
const decoders = new Map<string, TextDecoder>();

function decoderKey(sessionId: string, channel: number, encoding: RttEncoding): string {
  return `${sessionId}\u0000${channel}\u0000${encoding}`;
}

export function decodeRttChunkText(
  sessionId: string,
  channel: number,
  encoding: RttEncoding,
  bytes: Uint8Array | number[],
  fallbackText: string
): string {
  if (!bytes || bytes.length === 0) return fallbackText;

  const key = decoderKey(sessionId, channel, encoding);
  let decoder = decoders.get(key);
  if (!decoder) {
    try {
      decoder = new TextDecoder(encoding);
    } catch {
      decoder = new TextDecoder('utf-8');
    }
    decoders.set(key, decoder);
  }

  try {
    const view = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    return decoder.decode(view, { stream: true });
  } catch {
    return fallbackText;
  }
}

/** Drop cached streaming decoders for a session, a single channel, or everything. */
export function resetRttDecoders(sessionId?: string, channel?: number): void {
  if (sessionId === undefined) {
    decoders.clear();
    return;
  }
  const sessionPrefix = `${sessionId}\u0000`;
  const channelPrefix =
    channel === undefined ? null : `${sessionId}\u0000${channel}\u0000`;
  for (const key of Array.from(decoders.keys())) {
    if (!key.startsWith(sessionPrefix)) continue;
    if (channelPrefix === null || key.startsWith(channelPrefix)) {
      decoders.delete(key);
    }
  }
}

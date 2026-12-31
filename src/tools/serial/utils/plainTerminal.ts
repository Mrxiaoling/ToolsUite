import type { RttEncoding } from '@/tools/rtt/types';
import type { PlainTimestampMode, SerialFrame } from '../types';
import { bytesToHex } from './checksum';

export interface PlainTerminalData {
  /** Decoded/HEX payload for each frame, in the same order as `frames`. */
  rows: string[];
  /** Actual serial data for clipboard copy (no tool-added columns). */
  copyText: string;
}

/**
 * Build the plain terminal output for every frame. Text frames are decoded
 * per (client, direction) stream so multi-byte characters split across frames
 * stay intact.
 */
export function buildPlainTerminalData(
  frames: SerialFrame[],
  format: 'text' | 'hex',
  encoding: RttEncoding
): PlainTerminalData {
  const rows: string[] = [];

  if (format === 'hex') {
    for (const frame of frames) {
      rows.push(bytesToHex(frame.bytes));
    }
    return { rows, copyText: rows.filter(Boolean).join(' ') };
  }

  const decoders = new Map<string, TextDecoder>();
  for (const frame of frames) {
    if (!frame.bytes || frame.bytes.length === 0) {
      rows.push(frame.text ?? '');
      continue;
    }
    const streamKey = `${frame.client_id ?? ''}|${frame.direction}`;
    let decoder = decoders.get(streamKey);
    if (!decoder) {
      try {
        decoder = new TextDecoder(encoding);
      } catch {
        decoder = new TextDecoder('utf-8');
      }
      decoders.set(streamKey, decoder);
    }
    try {
      rows.push(decoder.decode(Uint8Array.from(frame.bytes), { stream: true }));
    } catch {
      rows.push(frame.text ?? '');
    }
  }
  return { rows, copyText: rows.join('') };
}

/** Whether a frame should show a timestamp in the plain terminal view. */
export function shouldStampPlainFrame(
  mode: PlainTimestampMode,
  direction: SerialFrame['direction']
): boolean {
  switch (mode) {
    case 'all':
      return true;
    case 'rx':
      return direction === 'rx';
    case 'tx':
      return direction === 'tx';
    default:
      return false;
  }
}

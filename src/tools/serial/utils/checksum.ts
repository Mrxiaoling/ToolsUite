import type { FrameChecksumMode, QuickSendEol, QuickSendMode } from '../types';

export function crc16Modbus(bytes: Uint8Array | number[]): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x0001) !== 0) {
        crc = ((crc >>> 1) ^ 0xa001) & 0xffff;
      } else {
        crc = (crc >>> 1) & 0xffff;
      }
    }
  }
  return crc & 0xffff;
}

export function crc16CcittFalse(bytes: Uint8Array | number[]): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc & 0xffff;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array | number[]): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC32_TABLE[(crc ^ (bytes[i] & 0xff)) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function checksum8(bytes: Uint8Array | number[]): number {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) {
    sum = (sum + (bytes[i] & 0xff)) & 0xff;
  }
  return sum;
}

export function xor8(bytes: Uint8Array | number[]): number {
  let acc = 0;
  for (let i = 0; i < bytes.length; i++) {
    acc = (acc ^ (bytes[i] & 0xff)) & 0xff;
  }
  return acc;
}

export function appendChecksum(
  bytes: Uint8Array | number[],
  mode: FrameChecksumMode,
  skipBytes = 0
): Uint8Array {
  const src = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const skip = Math.max(0, Math.floor(skipBytes) || 0);
  if (mode === 'none' || src.length <= skip) {
    return src.slice();
  }
  const target = skip > 0 ? src.subarray(skip) : src;

  let tail: number[];
  switch (mode) {
    case 'crc16_modbus_le': {
      const c = crc16Modbus(target);
      tail = [c & 0xff, (c >>> 8) & 0xff];
      break;
    }
    case 'crc16_modbus_be': {
      const c = crc16Modbus(target);
      tail = [(c >>> 8) & 0xff, c & 0xff];
      break;
    }
    case 'crc16_ccitt_be': {
      const c = crc16CcittFalse(target);
      tail = [(c >>> 8) & 0xff, c & 0xff];
      break;
    }
    case 'crc32_le': {
      const c = crc32(target);
      tail = [c & 0xff, (c >>> 8) & 0xff, (c >>> 16) & 0xff, (c >>> 24) & 0xff];
      break;
    }
    case 'crc32_be': {
      const c = crc32(target);
      tail = [(c >>> 24) & 0xff, (c >>> 16) & 0xff, (c >>> 8) & 0xff, c & 0xff];
      break;
    }
    case 'checksum8': {
      tail = [checksum8(target)];
      break;
    }
    case 'xor8': {
      tail = [xor8(target)];
      break;
    }
  }

  const out = new Uint8Array(src.length + tail.length);
  out.set(src, 0);
  out.set(tail, src.length);
  return out;
}

export function parseHexInput(input: string): { bytes: Uint8Array; error: string | null } {
  const cleaned = input.replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
  if (!cleaned) {
    return { bytes: new Uint8Array(0), error: null };
  }
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) {
    return { bytes: new Uint8Array(0), error: 'Invalid hexadecimal characters' };
  }
  if (cleaned.length % 2 !== 0) {
    return { bytes: new Uint8Array(0), error: 'Hex string must have an even number of digits' };
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return { bytes: out, error: null };
}

export function bytesToHex(bytes: Uint8Array | number[], separator = ' '): string {
  const len = bytes.length;
  if (len === 0) return '';
  const parts = new Array<string>(len);
  for (let i = 0; i < len; i++) {
    parts[i] = (bytes[i] & 0xff).toString(16).toUpperCase().padStart(2, '0');
  }
  return parts.join(separator);
}

export function bytesToAscii(bytes: Uint8Array | number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] & 0xff;
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
  }
  return out;
}

export function eolToString(eol: QuickSendEol): string {
  switch (eol) {
    case 'cr_lf':
      return '\r\n';
    case 'lf':
      return '\n';
    case 'cr':
      return '\r';
    case 'none':
      return '';
  }
}

export function buildTxPayload(
  mode: QuickSendMode,
  payload: string,
  eol: QuickSendEol,
  checksumMode: FrameChecksumMode,
  skipBytes = 0
): { bytes: Uint8Array; error: string | null } {
  let base: Uint8Array;
  if (mode === 'hex') {
    const parsed = parseHexInput(payload);
    if (parsed.error) {
      return { bytes: new Uint8Array(0), error: parsed.error };
    }
    base = parsed.bytes;
    if (eol !== 'none' && base.length > 0) {
      const eolBytes = new TextEncoder().encode(eolToString(eol));
      const merged = new Uint8Array(base.length + eolBytes.length);
      merged.set(base, 0);
      merged.set(eolBytes, base.length);
      base = merged;
    }
  } else {
    const textWithEol = payload + eolToString(eol);
    base = new TextEncoder().encode(textWithEol);
  }

  if (base.length === 0) {
    return { bytes: base, error: null };
  }

  const skip = Math.max(0, Math.floor(skipBytes) || 0);
  if (checksumMode !== 'none' && base.length <= skip) {
    return {
      bytes: new Uint8Array(0),
      error: `Payload too short for checksum skip (${skip}B)`,
    };
  }

  return { bytes: appendChecksum(base, checksumMode, skip), error: null };
}

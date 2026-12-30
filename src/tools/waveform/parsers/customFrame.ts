import type { FrameChecksumMode } from '@/tools/serial/types';
import {
  getCustomFrameFieldSize,
  MAX_WAVEFORM_CHANNELS,
  type CustomFrameConfig,
  type CustomFrameFieldType,
  type WaveformParsedSample,
} from '../types';

const MAX_PENDING_BYTES = 4096;

export function parseHeaderHex(input: string): Uint8Array | null {
  const cleaned = input.replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
  if (!cleaned || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return null;
  }
  const len = cleaned.length / 2;
  if (len < 1 || len > 32) {
    return null;
  }
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = Number.parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function crc16Modbus(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 1) !== 0 ? ((crc >>> 1) ^ 0xa001) & 0xffff : (crc >>> 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

function crc16CcittFalse(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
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

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function getChecksumTrailerLength(mode: FrameChecksumMode): number {
  switch (mode) {
    case 'none':
      return 0;
    case 'checksum8':
    case 'xor8':
      return 1;
    case 'crc16_modbus_le':
    case 'crc16_modbus_be':
    case 'crc16_ccitt_be':
      return 2;
    case 'crc32_le':
    case 'crc32_be':
      return 4;
  }
}

export function verifyFrameChecksum(
  frame: Uint8Array,
  mode: FrameChecksumMode,
  skipBytes: number
): boolean {
  if (mode === 'none') return true;
  const trailerLen = getChecksumTrailerLength(mode);
  const skip = Math.max(0, Math.floor(skipBytes));
  if (frame.length <= skip + trailerLen) {
    return false;
  }

  const payload = frame.subarray(skip, frame.length - trailerLen);
  const tail = frame.subarray(frame.length - trailerLen);

  switch (mode) {
    case 'checksum8': {
      let sum = 0;
      for (let i = 0; i < payload.length; i++) sum = (sum + payload[i]) & 0xff;
      return tail[0] === sum;
    }
    case 'xor8': {
      let acc = 0;
      for (let i = 0; i < payload.length; i++) acc = (acc ^ payload[i]) & 0xff;
      return tail[0] === acc;
    }
    case 'crc16_modbus_le': {
      const c = crc16Modbus(payload);
      return tail[0] === (c & 0xff) && tail[1] === ((c >>> 8) & 0xff);
    }
    case 'crc16_modbus_be': {
      const c = crc16Modbus(payload);
      return tail[0] === ((c >>> 8) & 0xff) && tail[1] === (c & 0xff);
    }
    case 'crc16_ccitt_be': {
      const c = crc16CcittFalse(payload);
      return tail[0] === ((c >>> 8) & 0xff) && tail[1] === (c & 0xff);
    }
    case 'crc32_le': {
      const c = crc32(payload);
      return (
        tail[0] === (c & 0xff) &&
        tail[1] === ((c >>> 8) & 0xff) &&
        tail[2] === ((c >>> 16) & 0xff) &&
        tail[3] === ((c >>> 24) & 0xff)
      );
    }
    case 'crc32_be': {
      const c = crc32(payload);
      return (
        tail[0] === ((c >>> 24) & 0xff) &&
        tail[1] === ((c >>> 16) & 0xff) &&
        tail[2] === ((c >>> 8) & 0xff) &&
        tail[3] === (c & 0xff)
      );
    }
  }
}

function readTypedField(view: DataView, offset: number, type: CustomFrameFieldType): number {
  switch (type) {
    case 'u8':
      return view.getUint8(offset);
    case 'i8':
      return view.getInt8(offset);
    case 'u16_le':
      return view.getUint16(offset, true);
    case 'u16_be':
      return view.getUint16(offset, false);
    case 'i16_le':
      return view.getInt16(offset, true);
    case 'i16_be':
      return view.getInt16(offset, false);
    case 'u32_le':
      return view.getUint32(offset, true);
    case 'i32_le':
      return view.getInt32(offset, true);
    case 'f32_le':
      return view.getFloat32(offset, true);
    case 'f32_be':
      return view.getFloat32(offset, false);
  }
}

export function validateCustomFrameConfig(config: CustomFrameConfig): string | null {
  const header = parseHeaderHex(config.headerHex);
  if (!header) {
    return 'Header must be 1-32 valid hex bytes';
  }
  if (!Number.isInteger(config.totalLength) || config.totalLength < header.length || config.totalLength > 256) {
    return `Total length must be ${header.length}-256 bytes`;
  }
  const trailerLen = getChecksumTrailerLength(config.checksumMode);
  if (config.checksumMode !== 'none' && config.totalLength <= config.checksumSkipBytes + trailerLen) {
    return 'Total length too short for checksum mode and skip bytes';
  }
  if (config.fields.length === 0 || config.fields.length > MAX_WAVEFORM_CHANNELS) {
    return `Field count must be 1-${MAX_WAVEFORM_CHANNELS}`;
  }
  for (const field of config.fields) {
    const size = getCustomFrameFieldSize(field.type);
    if (field.offset < 0 || field.offset + size > config.totalLength) {
      return `Field "${field.name}" exceeds frame length`;
    }
  }
  return null;
}

/**
 * Streaming parser for fixed-length binary frames with Hex header, optional checksum,
 * and typed field definitions with scale & bias.
 */
export class CustomFrameParser {
  private pending = new Uint8Array(0);
  private config: CustomFrameConfig;
  private header: Uint8Array | null;

  constructor(config: CustomFrameConfig) {
    this.config = config;
    this.header = parseHeaderHex(config.headerHex);
  }

  updateConfig(config: CustomFrameConfig): void {
    this.config = config;
    this.header = parseHeaderHex(config.headerHex);
    this.reset();
  }

  reset(): void {
    this.pending = new Uint8Array(0);
  }

  pushBytes(chunk: Uint8Array): WaveformParsedSample[] {
    if (chunk.length === 0) return [];
    const header = this.header;
    const totalLen = this.config.totalLength;
    if (!header || totalLen < header.length || totalLen > 256) {
      return [];
    }

    let buf: Uint8Array;
    if (this.pending.length === 0) {
      buf = chunk;
    } else {
      buf = new Uint8Array(this.pending.length + chunk.length);
      buf.set(this.pending, 0);
      buf.set(chunk, this.pending.length);
    }

    const out: WaveformParsedSample[] = [];
    const fields = this.config.fields.slice(0, MAX_WAVEFORM_CHANNELS);
    let idx = 0;

    while (idx + header.length <= buf.length) {
      // Scan for header match
      let matched = true;
      for (let h = 0; h < header.length; h++) {
        if (buf[idx + h] !== header[h]) {
          matched = false;
          break;
        }
      }

      if (!matched) {
        idx++;
        continue;
      }

      // Wait for full frame
      if (idx + totalLen > buf.length) {
        break;
      }

      const frame = buf.subarray(idx, idx + totalLen);
      if (
        !verifyFrameChecksum(
          frame,
          this.config.checksumMode,
          this.config.checksumSkipBytes
        )
      ) {
        // Resync from next byte after current header start
        idx++;
        continue;
      }

      const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      const values: (number | null)[] = [];
      const names: string[] = [];
      let finiteCount = 0;

      for (let f = 0; f < fields.length; f++) {
        const def = fields[f];
        const size = getCustomFrameFieldSize(def.type);
        names.push(def.name || `ch${f}`);
        if (def.offset < 0 || def.offset + size > frame.length) {
          values.push(null);
          continue;
        }
        const raw = readTypedField(view, def.offset, def.type);
        const scaled = raw * def.scale + def.bias;
        if (Number.isFinite(scaled)) {
          values.push(scaled);
          finiteCount++;
        } else {
          values.push(null);
        }
      }

      if (finiteCount > 0) {
        out.push({ values, names });
      }

      idx += totalLen;
    }

    const remaining = buf.length - idx;
    if (remaining <= 0) {
      this.pending = new Uint8Array(0);
    } else if (remaining > MAX_PENDING_BYTES) {
      this.pending = buf.slice(buf.length - totalLen);
    } else {
      this.pending = buf.slice(idx);
    }

    return out;
  }
}

import base32 from 'hi-base32';
import type { HexConvertOptions, HexDataFormat, HexOutputStyle, Result } from './types';

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function normalizeHexString(input: string): Result<string> {
  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: true, data: '' };
  }

  const cppMatches = trimmed.match(/0x[0-9a-fA-F]{1,2}/g);
  if (cppMatches && cppMatches.length > 0) {
    const remainder = trimmed.replace(/0x[0-9a-fA-F]{1,2}/g, '').replace(/[\s,{}[\]]/g, '');
    if (remainder) {
      return { ok: false, error: 'HEX 输入包含无法识别的字符' };
    }

    const joined = cppMatches.map((token) => token.slice(2).padStart(2, '0')).join('');
    return { ok: true, data: joined };
  }

  const normalized = trimmed.replace(/[\s,]/g, '');
  if (!normalized) {
    return { ok: true, data: '' };
  }
  if (!/^[0-9a-fA-F]+$/.test(normalized)) {
    return { ok: false, error: 'HEX 输入包含非十六进制字符' };
  }
  if (normalized.length % 2 !== 0) {
    return { ok: false, error: 'HEX 输入长度必须为偶数' };
  }

  return { ok: true, data: normalized };
}

function validateBase64(input: string): Result<string> {
  const normalized = input.replace(/\s+/g, '');
  if (!normalized) {
    return { ok: true, data: '' };
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    return { ok: false, error: 'Base64 输入不符合规范' };
  }
  return { ok: true, data: normalized };
}

function validateBase32(input: string): Result<string> {
  const normalized = input.replace(/\s+/g, '').toUpperCase();
  if (!normalized) {
    return { ok: true, data: '' };
  }
  if (!/^[A-Z2-7]+=*$/.test(normalized)) {
    return { ok: false, error: 'Base32 输入不符合规范' };
  }
  return { ok: true, data: normalized };
}

function encodeUtf16(input: string, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array(input.length * 4);
  let offset = 0;

  for (let index = 0; index < input.length; index += 1) {
    const unit = input.charCodeAt(index);
    if (littleEndian) {
      bytes[offset] = unit & 0xff;
      bytes[offset + 1] = (unit >> 8) & 0xff;
    } else {
      bytes[offset] = (unit >> 8) & 0xff;
      bytes[offset + 1] = unit & 0xff;
    }
    offset += 2;
  }

  return bytes.slice(0, offset);
}

function decodeUtf16(bytes: Uint8Array, littleEndian: boolean): Result<string> {
  if (bytes.length % 2 !== 0) {
    return { ok: false, error: `UTF-16 ${littleEndian ? 'LE' : 'BE'} 字节长度必须为偶数` };
  }

  const units: number[] = [];
  for (let index = 0; index < bytes.length; index += 2) {
    units.push(
      littleEndian
        ? bytes[index] | (bytes[index + 1] << 8)
        : (bytes[index] << 8) | bytes[index + 1]
    );
  }

  try {
    let output = '';
    const chunkSize = 8192;
    for (let index = 0; index < units.length; index += chunkSize) {
      output += String.fromCharCode(...units.slice(index, index + chunkSize));
    }
    return { ok: true, data: output };
  } catch {
    return { ok: false, error: '输入内容无法按当前格式解析' };
  }
}

function parseHexBytes(input: string): Result<Uint8Array> {
  const normalized = normalizeHexString(input);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }

  const hex = normalized.data ?? '';
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < hex.length; index += 2) {
    bytes[index / 2] = Number.parseInt(hex.slice(index, index + 2), 16);
  }
  return { ok: true, data: bytes };
}

function formatHex(bytes: Uint8Array, style: HexOutputStyle): string {
  const pairs = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0').toUpperCase());
  switch (style) {
    case 'cpp':
      return `{ ${pairs.map((pair) => `0x${pair}`).join(', ')} }`;
    case 'space':
      return pairs.join(' ');
    default:
      return pairs.join('');
  }
}

function getNodeBuffer() {
  return (
    globalThis as {
      Buffer?: {
        from(
          input: string | Uint8Array,
          encoding?: string
        ): { values(): IterableIterator<number>; toString(encoding?: string): string };
      };
    }
  ).Buffer;
}

function decodeBase64ToBytes(input: string): Result<Uint8Array> {
  const normalized = validateBase64(input);
  if (!normalized.ok) {
    return { ok: false, error: normalized.error };
  }

  const value = normalized.data ?? '';
  try {
    if (typeof atob === 'function') {
      const binary = atob(value);
      return { ok: true, data: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
    }

    const nodeBuffer = getNodeBuffer();
    if (nodeBuffer) {
      return { ok: true, data: Uint8Array.from(nodeBuffer.from(value, 'base64').values()) };
    }
  } catch {
    return { ok: false, error: 'Base64 输入不符合规范' };
  }

  return { ok: false, error: '当前环境不支持 Base64 解码' };
}

function encodeBase64FromBytes(bytes: Uint8Array): Result<string> {
  try {
    let binary = '';
    const chunkSize = 8192;
    for (let index = 0; index < bytes.length; index += chunkSize) {
      binary += String.fromCharCode(...bytes.slice(index, index + chunkSize));
    }

    if (typeof btoa === 'function') {
      return { ok: true, data: btoa(binary) };
    }

    const nodeBuffer = getNodeBuffer();
    if (nodeBuffer) {
      return { ok: true, data: nodeBuffer.from(bytes).toString('base64') };
    }
  } catch {
    return { ok: false, error: '输出内容无法按当前格式生成' };
  }

  return { ok: false, error: '当前环境不支持 Base64 编码' };
}

export function encodeToBytes(input: string, format: HexDataFormat): Result<Uint8Array> {
  try {
    switch (format) {
      case 'utf8':
        return { ok: true, data: utf8Encoder.encode(input) };
      case 'utf16le':
        return { ok: true, data: encodeUtf16(input, true) };
      case 'utf16be':
        return { ok: true, data: encodeUtf16(input, false) };
      case 'gbk':
        return { ok: false, error: 'GBK 转换仅支持桌面环境' };
      case 'hex':
        return parseHexBytes(input);
      case 'base64':
        return decodeBase64ToBytes(input);
      case 'base32': {
        const normalized = validateBase32(input);
        if (!normalized.ok) {
          return { ok: false, error: normalized.error };
        }
        return { ok: true, data: Uint8Array.from(base32.decode.asBytes(normalized.data ?? '')) };
      }
    }
  } catch {
    return { ok: false, error: '输入内容无法按当前格式解析' };
  }
}

export function decodeFromBytes(
  bytes: Uint8Array,
  format: HexDataFormat,
  options?: HexConvertOptions
): Result<string> {
  try {
    switch (format) {
      case 'utf8':
        return { ok: true, data: utf8Decoder.decode(bytes) };
      case 'utf16le':
        return decodeUtf16(bytes, true);
      case 'utf16be':
        return decodeUtf16(bytes, false);
      case 'gbk':
        return { ok: false, error: 'GBK 转换仅支持桌面环境' };
      case 'hex':
        return { ok: true, data: formatHex(bytes, options?.hexStyle ?? 'compact') };
      case 'base64':
        return encodeBase64FromBytes(bytes);
      case 'base32':
        return { ok: true, data: base32.encode(bytes).replace(/=+$/g, '') };
    }
  } catch {
    return { ok: false, error: '输出内容无法按当前格式生成' };
  }
}

export function convertValue(
  input: string,
  sourceFormat: HexDataFormat,
  targetFormat: HexDataFormat,
  options?: HexConvertOptions
): Result<string> {
  const bytes = encodeToBytes(input, sourceFormat);
  if (!bytes.ok || !bytes.data) {
    return { ok: false, error: bytes.error };
  }

  return decodeFromBytes(bytes.data, targetFormat, options);
}

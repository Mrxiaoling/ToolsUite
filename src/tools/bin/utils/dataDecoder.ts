export interface BitEntry {
  index: number;
  value: 0 | 1;
}

export interface DecodedBytesResult {
  u8: number | null;
  i8: number | null;
  u16: number | null;
  i16: number | null;
  u32: number | null;
  i32: number | null;
  u64: bigint | null;
  i64: bigint | null;
  f32: number | null;
  f64: number | null;
  bits32: BitEntry[];
  ascii: string;
  utf8: string;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

/**
 * Decodes the leading bytes of a Uint8Array in little- or big-endian order.
 * Missing fields (insufficient bytes) are returned as null.
 * `bits32` contains 32 entries ordered MSB (index 31) down to LSB (index 0)
 * computed from the decoded u32 (or zero-padded bytes when length < 4).
 */
export function decodeBytes(
  bytes: Uint8Array,
  endian: 'little' | 'big'
): DecodedBytesResult {
  const le = endian === 'little';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = bytes.byteLength;

  const u8 = len >= 1 ? view.getUint8(0) : null;
  const i8 = len >= 1 ? view.getInt8(0) : null;
  const u16 = len >= 2 ? view.getUint16(0, le) : null;
  const i16 = len >= 2 ? view.getInt16(0, le) : null;
  const u32 = len >= 4 ? view.getUint32(0, le) : null;
  const i32 = len >= 4 ? view.getInt32(0, le) : null;
  const u64 = len >= 8 ? view.getBigUint64(0, le) : null;
  const i64 = len >= 8 ? view.getBigInt64(0, le) : null;
  const f32 = len >= 4 ? view.getFloat32(0, le) : null;
  const f64 = len >= 8 ? view.getFloat64(0, le) : null;

  // Build 32-bit word for bits32 even when only 1-3 bytes are selected
  let word32 = 0;
  if (u32 !== null) {
    word32 = u32;
  } else if (len > 0) {
    const padded = new Uint8Array(4);
    if (le) {
      padded.set(bytes.subarray(0, Math.min(4, len)), 0);
    } else {
      padded.set(bytes.subarray(0, Math.min(4, len)), 4 - Math.min(4, len));
    }
    const padView = new DataView(padded.buffer);
    word32 = padView.getUint32(0, le);
  }

  const bits32: BitEntry[] = [];
  for (let i = 31; i >= 0; i--) {
    bits32.push({
      index: i,
      value: ((word32 >>> i) & 1) as 0 | 1,
    });
  }

  let ascii = '';
  for (let i = 0; i < Math.min(len, 64); i++) {
    const b = bytes[i];
    ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
  }

  const utf8 = len > 0 ? utf8Decoder.decode(bytes.subarray(0, Math.min(len, 64))) : '';

  return {
    u8,
    i8,
    u16,
    i16,
    u32,
    i32,
    u64,
    i64,
    f32,
    f64,
    bits32,
    ascii,
    utf8,
  };
}

import { describe, expect, it } from 'vitest';
import { decodeBytes } from './dataDecoder';

describe('decodeBytes', () => {
  it('handles empty buffer gracefully', () => {
    const res = decodeBytes(new Uint8Array([]), 'little');
    expect(res.u8).toBeNull();
    expect(res.u16).toBeNull();
    expect(res.u32).toBeNull();
    expect(res.u64).toBeNull();
    expect(res.f32).toBeNull();
    expect(res.f64).toBeNull();
    expect(res.bits32).toHaveLength(32);
    expect(res.bits32.every((b) => b.value === 0)).toBe(true);
    expect(res.ascii).toBe('');
    expect(res.utf8).toBe('');
  });

  it('decodes little-endian integers and bits32 accurately', () => {
    const bytes = new Uint8Array([0x01, 0x02, 0x03, 0x80, 0x00, 0x00, 0x00, 0x00]);
    const res = decodeBytes(bytes, 'little');
    expect(res.u8).toBe(0x01);
    expect(res.i8).toBe(1);
    expect(res.u16).toBe(0x0201);
    expect(res.i16).toBe(0x0201);
    expect(res.u32).toBe(0x80030201);
    expect(res.i32).toBe(-2147286527);
    expect(res.u64).toBe(0x0000000080030201n);
    expect(res.i64).toBe(0x0000000080030201n);

    expect(res.bits32).toHaveLength(32);
    // MSB first: index 31 -> 1, index 0 -> 1, index 1 -> 0
    expect(res.bits32[0]).toEqual({ index: 31, value: 1 });
    expect(res.bits32[31]).toEqual({ index: 0, value: 1 });
    expect(res.bits32[30]).toEqual({ index: 1, value: 0 });
  });

  it('decodes big-endian integers accurately', () => {
    const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0x01]);
    const res = decodeBytes(bytes, 'big');
    expect(res.u8).toBe(0xff);
    expect(res.i8).toBe(-1);
    expect(res.u16).toBe(0xfffe);
    expect(res.i16).toBe(-2);
    expect(res.u32).toBe(0xfffe0001);
    expect(res.u64).toBeNull();
    expect(res.f64).toBeNull();
  });

  it('decodes IEEE 754 f32 and f64', () => {
    const buf = new ArrayBuffer(8);
    const dv = new DataView(buf);
    dv.setFloat32(0, 3.5, true);
    const r32 = decodeBytes(new Uint8Array(buf, 0, 4), 'little');
    expect(r32.f32).toBeCloseTo(3.5, 5);
    expect(r32.f64).toBeNull();

    dv.setFloat64(0, -12.25, false);
    const r64 = decodeBytes(new Uint8Array(buf), 'big');
    expect(r64.f64).toBeCloseTo(-12.25, 10);
  });

  it('decodes ASCII and UTF-8 strings', () => {
    const bytes = new Uint8Array([0x48, 0x69, 0x00, 0xe4, 0xb8, 0xad]);
    const res = decodeBytes(bytes, 'little');
    expect(res.ascii).toBe('Hi....');
    expect(res.utf8).toBe('Hi\u0000中');
  });
});

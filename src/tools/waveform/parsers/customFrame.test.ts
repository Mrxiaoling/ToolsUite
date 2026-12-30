import { describe, expect, it } from 'vitest';
import {
  CustomFrameParser,
  validateCustomFrameConfig,
  verifyFrameChecksum,
} from './customFrame';
import type { CustomFrameConfig } from '../types';

describe('CustomFrame parser', () => {
  it('parses fixed-length binary frame with typed fields, scale, bias, and checksum skip', () => {
    // Frame layout (10 bytes):
    // [0..1] AA 55 header (skipped from checksum)
    // [2]    u8 status (10)
    // [3..4] i16_le temp * 10 (-235 -> -23.5)
    // [5..8] f32_be voltage (3.3)
    // [9]    checksum8 over [2..8]
    const frame = new Uint8Array(10);
    const view = new DataView(frame.buffer);
    frame[0] = 0xaa;
    frame[1] = 0x55;
    view.setUint8(2, 10);
    view.setInt16(3, -235, true);
    view.setFloat32(5, 3.3, false);
    let sum = 0;
    for (let i = 2; i < 9; i++) sum = (sum + frame[i]) & 0xff;
    frame[9] = sum;

    const config: CustomFrameConfig = {
      headerHex: 'AA 55',
      totalLength: 10,
      checksumMode: 'checksum8',
      checksumSkipBytes: 2,
      fields: [
        { id: '1', name: 'status', offset: 2, type: 'u8', scale: 1, bias: 0 },
        { id: '2', name: 'temp', offset: 3, type: 'i16_le', scale: 0.1, bias: 0 },
        { id: '3', name: 'vbus', offset: 5, type: 'f32_be', scale: 1, bias: 0.2 },
      ],
    };

    expect(validateCustomFrameConfig(config)).toBeNull();
    expect(verifyFrameChecksum(frame, 'checksum8', 2)).toBe(true);

    const parser = new CustomFrameParser(config);
    // Feed with leading noise + split frame
    const noise = new Uint8Array([0x00, 0xaa, 0x01, 0xff]);
    const stream = new Uint8Array(noise.length + frame.length);
    stream.set(noise, 0);
    stream.set(frame, noise.length);

    const r1 = parser.pushBytes(stream.subarray(0, 7));
    const r2 = parser.pushBytes(stream.subarray(7));
    const all = [...r1, ...r2];

    expect(all).toHaveLength(1);
    expect(all[0].names).toEqual(['status', 'temp', 'vbus']);
    expect(all[0].values[0]).toBe(10);
    expect(all[0].values[1]).toBeCloseTo(-23.5, 4);
    expect(all[0].values[2]).toBeCloseTo(3.5, 4);
  });

  it('resyncs past bad checksum frame containing header bytes inside payload', () => {
    const config: CustomFrameConfig = {
      headerHex: 'AA 55',
      totalLength: 5,
      checksumMode: 'xor8',
      checksumSkipBytes: 0,
      fields: [{ id: '1', name: 'val', offset: 2, type: 'u16_be', scale: 1, bias: 0 }],
    };

    // Valid frame embedded at offset 2 of a corrupted frame
    const good = new Uint8Array([0xaa, 0x55, 0x01, 0x02, 0xaa ^ 0x55 ^ 0x01 ^ 0x02]);
    const stream = new Uint8Array([0xaa, 0x55, ...good]);
    const parser = new CustomFrameParser(config);
    const out = parser.pushBytes(stream);

    expect(out).toHaveLength(1);
    expect(out[0].values[0]).toBe(0x0102);
  });

  it('validates invalid configs cleanly', () => {
    expect(
      validateCustomFrameConfig({
        headerHex: 'ZZ',
        totalLength: 8,
        checksumMode: 'none',
        checksumSkipBytes: 0,
        fields: [{ id: '1', name: 'a', offset: 0, type: 'u8', scale: 1, bias: 0 }],
      })
    ).not.toBeNull();

    expect(
      validateCustomFrameConfig({
        headerHex: 'AA 55',
        totalLength: 4,
        checksumMode: 'none',
        checksumSkipBytes: 0,
        fields: [{ id: '1', name: 'a', offset: 2, type: 'f32_le', scale: 1, bias: 0 }],
      })
    ).not.toBeNull();
  });
});

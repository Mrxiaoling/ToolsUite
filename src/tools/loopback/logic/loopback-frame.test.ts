import { describe, expect, it } from 'vitest';
import {
  FRAME_OVERHEAD,
  LoopbackFrameDecoder,
  MAX_PAYLOAD_BYTES,
  bytesToHex,
  encodeFrame,
  equalBytes,
  parseHexInput,
} from './loopback-frame';

const payload = new TextEncoder().encode('Hello, Loopback!');

describe('loopback frame codec', () => {
  it('encodes a frame with head, sequence, length and checksum', () => {
    const frame = encodeFrame(0x1234, payload);
    expect(frame.length).toBe(FRAME_OVERHEAD + payload.length);
    expect([frame[0], frame[1]]).toEqual([0xaa, 0x55]);
    expect([frame[2], frame[3]]).toEqual([0x12, 0x34]);
    expect([frame[4], frame[5]]).toEqual([0x00, payload.length]);
  });

  it('decodes a frame written in one chunk', () => {
    const decoder = new LoopbackFrameDecoder();
    const frames = decoder.push(encodeFrame(7, payload));
    expect(frames).toHaveLength(1);
    expect(frames[0].seq).toBe(7);
    expect(frames[0].checksumOk).toBe(true);
    expect(equalBytes(frames[0].payload, payload)).toBe(true);
  });

  it('reassembles a frame split across arbitrary chunks', () => {
    const decoder = new LoopbackFrameDecoder();
    const frame = encodeFrame(1, payload);
    const collected = [];
    for (let index = 0; index < frame.length; index += 1) {
      collected.push(...decoder.push(frame.subarray(index, index + 1)));
    }
    expect(collected).toHaveLength(1);
    expect(equalBytes(collected[0].payload, payload)).toBe(true);
  });

  it('splits coalesced frames from a single read', () => {
    const decoder = new LoopbackFrameDecoder();
    const first = encodeFrame(1, payload);
    const second = encodeFrame(2, new Uint8Array([0x01, 0x02]));
    const merged = new Uint8Array(first.length + second.length);
    merged.set(first, 0);
    merged.set(second, first.length);

    const frames = decoder.push(merged);
    expect(frames.map((item) => item.seq)).toEqual([1, 2]);
    expect(frames[1].payload).toEqual(new Uint8Array([0x01, 0x02]));
  });

  it('resynchronises after garbage bytes', () => {
    const decoder = new LoopbackFrameDecoder();
    const garbage = new Uint8Array([0x00, 0xff, 0xaa, 0x11]);
    const frames = decoder.push(garbage);
    expect(frames).toHaveLength(0);
    expect(decoder.push(encodeFrame(3, payload)).map((item) => item.seq)).toEqual([3]);
  });

  it('flags a broken checksum instead of dropping the frame silently', () => {
    const decoder = new LoopbackFrameDecoder();
    const frame = encodeFrame(9, payload);
    frame[frame.length - 1] ^= 0xff;
    const frames = decoder.push(frame);
    expect(frames).toHaveLength(1);
    expect(frames[0].checksumOk).toBe(false);
  });

  it('recovers from an illegal length header', () => {
    const decoder = new LoopbackFrameDecoder();
    const bogus = new Uint8Array([0xaa, 0x55, 0x00, 0x01, 0xff, 0xff, 0x00]);
    expect(decoder.push(bogus)).toHaveLength(0);
    expect(decoder.push(encodeFrame(4, payload)).map((item) => item.seq)).toEqual([4]);
  });

  it('rejects payloads larger than the frame limit', () => {
    expect(() => encodeFrame(1, new Uint8Array(MAX_PAYLOAD_BYTES + 1))).toThrow();
  });

  it('parses hex input and formats bytes to hex', () => {
    const parsed = parseHexInput('0x48, 0x65 6C 6C 6F');
    expect(parsed).toEqual(new Uint8Array([0x48, 0x65, 0x6c, 0x6c, 0x6f]));
    expect(bytesToHex(parsed!)).toBe('48 65 6C 6C 6F');
    expect(parseHexInput('486')).toBeNull();
    expect(parseHexInput('GG')).toBeNull();
  });
});

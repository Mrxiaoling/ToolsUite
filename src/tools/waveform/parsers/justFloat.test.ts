import { describe, expect, it } from 'vitest';
import { JUSTFLOAT_TAIL, JustFloatParser } from './justFloat';

function encodeFrame(values: number[]): Uint8Array {
  const buf = new Uint8Array(values.length * 4 + 4);
  const view = new DataView(buf.buffer);
  values.forEach((v, idx) => view.setFloat32(idx * 4, v, true));
  buf.set(JUSTFLOAT_TAIL, values.length * 4);
  return buf;
}

describe('JustFloat parser', () => {
  it('decodes single and multiple float32 LE frames across arbitrary chunk splits', () => {
    const parser = new JustFloatParser();
    const f1 = encodeFrame([1.5, -2.25, 3.75]);
    const f2 = encodeFrame([10.0, 20.0]);
    const combined = new Uint8Array(f1.length + f2.length);
    combined.set(f1, 0);
    combined.set(f2, f1.length);

    // Feed 3 bytes at a time
    const results = [];
    for (let i = 0; i < combined.length; i += 3) {
      results.push(...parser.pushBytes(combined.subarray(i, i + 3)));
    }

    expect(results).toHaveLength(2);
    expect(results[0].values).toEqual([1.5, -2.25, 3.75]);
    expect(results[1].values).toEqual([10.0, 20.0]);
  });

  it('rejects frames with non-multiple-of-4 length and resyncs on next valid frame', () => {
    const parser = new JustFloatParser();
    const bad = new Uint8Array([0x01, 0x02, 0x03, ...JUSTFLOAT_TAIL]);
    const good = encodeFrame([42.0]);
    const stream = new Uint8Array(bad.length + good.length);
    stream.set(bad, 0);
    stream.set(good, bad.length);

    const results = parser.pushBytes(stream);
    expect(results).toEqual([{ values: [42.0] }]);
  });

  it('rejects NaN / Infinity payloads and resyncs cleanly', () => {
    const parser = new JustFloatParser();
    const bad = encodeFrame([1.0, Number.NaN, 3.0]);
    const inf = encodeFrame([Number.NEGATIVE_INFINITY]);
    const good = encodeFrame([7.5, -8.5]);
    const stream = new Uint8Array(bad.length + inf.length + good.length);
    stream.set(bad, 0);
    stream.set(inf, bad.length);
    stream.set(good, bad.length + inf.length);

    expect(parser.pushBytes(stream)).toEqual([{ values: [7.5, -8.5] }]);
  });

  it('rejects frames with > 16 channels', () => {
    const parser = new JustFloatParser();
    const tooMany = encodeFrame(Array.from({ length: 17 }, (_, i) => i));
    const good = encodeFrame([9.25]);
    const stream = new Uint8Array(tooMany.length + good.length);
    stream.set(tooMany, 0);
    stream.set(good, tooMany.length);

    expect(parser.pushBytes(stream)).toEqual([{ values: [9.25] }]);
  });
});

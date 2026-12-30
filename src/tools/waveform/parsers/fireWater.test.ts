import { describe, expect, it } from 'vitest';
import { FireWaterParser, parseFireWaterLine } from './fireWater';

describe('FireWater parser', () => {
  it('parses pure CSV values including negative and scientific notation', () => {
    const res = parseFireWaterLine('1.2, -3.4, +5, 2.5e-2');
    expect(res).not.toBeNull();
    expect(res!.values).toEqual([1.2, -3.4, 5, 0.025]);
    expect(res!.names).toBeUndefined();
  });

  it('parses prefixed CSV and generates prefixed channel names', () => {
    const res = parseFireWaterLine('motor: 10.5, 20.25, -5.0');
    expect(res).not.toBeNull();
    expect(res!.values).toEqual([10.5, 20.25, -5.0]);
    expect(res!.names).toEqual(['motor_0', 'motor_1', 'motor_2']);
  });

  it('parses KV pairs with = and :', () => {
    const eq = parseFireWaterLine('temp=25.4, pwm=800, err=-0.12');
    expect(eq).toEqual({
      values: [25.4, 800, -0.12],
      names: ['temp', 'pwm', 'err'],
    });

    const col = parseFireWaterLine('a:1.2, b:3.4');
    expect(col).toEqual({
      values: [1.2, 3.4],
      names: ['a', 'b'],
    });

    const single = parseFireWaterLine('voltage=3.31');
    expect(single).toEqual({
      values: [3.31],
      names: ['voltage'],
    });
  });

  it('drops NaN, Infinity, and garbage tokens', () => {
    expect(parseFireWaterLine('NaN, inf, -Infinity, abc')).toBeNull();
    const mixed = parseFireWaterLine('1.5, NaN, 2.5, Infinity, 3.5');
    expect(mixed).toEqual({ values: [1.5, 2.5, 3.5] });
  });

  it('caps at 16 channels', () => {
    const line = Array.from({ length: 24 }, (_, i) => String(i)).join(',');
    const res = parseFireWaterLine(line);
    expect(res?.values).toHaveLength(16);
    expect(res?.values[15]).toBe(15);
  });

  it('handles streaming split chunks across CRLF and LF', () => {
    const parser = new FireWaterParser();
    const enc = new TextEncoder();
    expect(parser.pushBytes(enc.encode('temp=24.'))).toEqual([]);
    expect(parser.pushBytes(enc.encode('5, hum=50\r'))).toEqual([
      { values: [24.5, 50], names: ['temp', 'hum'] },
    ]);
    // Trailing \n from CRLF must not emit empty line
    expect(parser.pushBytes(enc.encode('\n1.0, 2.0\n'))).toEqual([
      { values: [1.0, 2.0] },
    ]);
  });

  it('drops oversized lines > 8 KiB cleanly and recovers on next line', () => {
    const parser = new FireWaterParser();
    const huge = '1,'.repeat(5000) + '99\n';
    expect(parser.pushText(huge)).toEqual([]);
    expect(parser.pushText('3.14, 2.71\n')).toEqual([
      { values: [3.14, 2.71] },
    ]);
  });
});

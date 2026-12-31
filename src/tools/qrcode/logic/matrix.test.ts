import { describe, expect, it } from 'vitest';
import jsQR from 'jsqr';
import { buildQrMatrix, hexStringToBytes, type QrMatrix } from './matrix';
import { generateQRCodeSvg } from './generator';

function renderToRgba(matrix: QrMatrix, scale = 4, quiet = 4) {
  const total = matrix.size + quiet * 2;
  const width = total * scale;
  const data = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const row = Math.floor(y / scale) - quiet;
      const col = Math.floor(x / scale) - quiet;
      const inside = row >= 0 && col >= 0 && row < matrix.size && col < matrix.size;
      const dark = inside && matrix.modules[row][col];
      const value = dark ? 0 : 255;
      const index = (y * width + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  return { data, width };
}

function hasFinderPattern(matrix: QrMatrix, top: number, left: number) {
  for (let row = 0; row < 7; row += 1) {
    for (let col = 0; col < 7; col += 1) {
      const onEdge = row === 0 || row === 6 || col === 0 || col === 6;
      const inCore = row >= 2 && row <= 4 && col >= 2 && col <= 4;
      if (matrix.modules[top + row][left + col] !== (onEdge || inCore)) return false;
    }
  }
  return true;
}

describe('hexStringToBytes', () => {
  it('ignores whitespace and 0x prefixes', () => {
    expect(Array.from(hexStringToBytes('0xAB cd 01'))).toEqual([0xab, 0xcd, 0x01]);
    expect(Array.from(hexStringToBytes('48656c6c6f'))).toEqual([0x48, 0x65, 0x6c, 0x6c, 0x6f]);
  });

  it('rejects invalid input', () => {
    expect(() => hexStringToBytes('abc')).toThrow(/偶数/);
    expect(() => hexStringToBytes('')).toThrow(/为空/);
    expect(() => hexStringToBytes('zz')).toThrow(/非法字符/);
  });
});

describe('buildQrMatrix', () => {
  it('matches version size and has all three finder patterns', () => {
    const matrix = buildQrMatrix('Hello, Tools-Unite', false, 'M');
    expect(matrix.size).toBe(17 + 4 * matrix.version);
    expect(matrix.modules).toHaveLength(matrix.size);
    expect(matrix.modules.every((row) => row.length === matrix.size)).toBe(true);

    expect(hasFinderPattern(matrix, 0, 0)).toBe(true);
    expect(hasFinderPattern(matrix, 0, matrix.size - 7)).toBe(true);
    expect(hasFinderPattern(matrix, matrix.size - 7, 0)).toBe(true);
  });

  it('uses higher or equal version for higher error correction', () => {
    const text = 'https://example.com/firmware/map-file-tool';
    const low = buildQrMatrix(text, false, 'L');
    const high = buildQrMatrix(text, false, 'H');
    expect(high.version).toBeGreaterThanOrEqual(low.version);
  });

  it('round-trips UTF-8 text via jsQR', () => {
    const text = 'F4Reader v1.2.3 map 分析 · 中文也能编';
    const matrix = buildQrMatrix(text, false, 'M');
    const { data, width } = renderToRgba(matrix);
    const decoded = jsQR(data, width, width);
    expect(decoded?.data).toBe(text);
  });

  it('encodes raw bytes in HEX mode', () => {
    const bytes = [0x00, 0x01, 0x7f, 0x80, 0xff, 0x41];
    const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join(' ');
    const matrix = buildQrMatrix(hex, true, 'M');
    const { data, width } = renderToRgba(matrix);
    const decoded = jsQR(data, width, width);
    expect(decoded).not.toBeNull();
    expect(decoded?.binaryData).toEqual(bytes);
  });

  it('throws readable errors for invalid inputs', () => {
    expect(() => buildQrMatrix('abc', true, 'M')).toThrow(/偶数/);
    expect(() => buildQrMatrix('0xZZ', true, 'M')).toThrow(/非法字符/);
    expect(() => buildQrMatrix('', false, 'M')).toThrow();
  });

  it('generates valid SVG markup with eye patterns', () => {
    const res = generateQRCodeSvg({
      text: 'EmbeddedUtils',
      isHex: false,
      foregroundColor: '#000000',
      backgroundColor: '#FFFFFF',
      errorCorrectionLevel: 'M',
      size: 300,
      logoSizeRatio: 0.2,
      eyePattern: 'rounded',
      margin: 4,
    });
    expect(res.ok).toBe(true);
    expect(res.svg).toContain('<svg ');
    expect(res.svg).toContain('</svg>');
  });
});

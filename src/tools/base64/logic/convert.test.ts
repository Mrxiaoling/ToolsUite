import { describe, expect, test } from 'vitest';
import { decodeBase64, encodeBase64, stripDataUrlPrefix } from './convert';

describe('base64-tool', () => {
  test('encodeBase64 should encode text correctly', () => {
    const result = encodeBase64('Hello World');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('SGVsbG8gV29ybGQ=');
  });

  test('decodeBase64 should decode base64 correctly', () => {
    const result = decodeBase64('SGVsbG8gV29ybGQ=');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('Hello World');
  });

  test('decodeBase64 should handle whitespace', () => {
    const result = decodeBase64('SGVs bG8g V29ybGQ=\n');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('Hello World');
  });

  test('decodeBase64 should handle data URL format', () => {
    const result = decodeBase64('data:text/plain;base64,SGVsbG8gV29ybGQ=');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('Hello World');
  });

  test('encodeBase64 should handle unicode', () => {
    const result = encodeBase64('你好世界');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('5L2g5aW95LiW55WM');
  });

  test('decodeBase64 should handle unicode', () => {
    const result = decodeBase64('5L2g5aW95LiW55WM');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('你好世界');
  });

  test('supports URL-safe base64 encode and decode', () => {
    const source = 'subjects?_d=1>>>??';
    const encoded = encodeBase64(source, { urlSafe: true });
    expect(encoded.ok).toBe(true);
    expect(encoded.data).not.toMatch(/[+/=]/);
    const decoded = decodeBase64(encoded.data!, { urlSafe: true });
    expect(decoded.ok).toBe(true);
    expect(decoded.data).toBe(source);
  });

  test('stripDataUrlPrefix strips image data url header', () => {
    expect(stripDataUrlPrefix('data:image/png;base64,iVBORw==')).toBe('iVBORw==');
  });
});

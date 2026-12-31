import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearHexHistory,
  convertValue,
  createHexHistoryEntry,
  loadHexHistory,
  removeHexHistory,
  saveHexHistory,
} from './index';

describe('hex-tool', () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
  });

  it('converts utf8 text to compact hex', () => {
    const result = convertValue('OpenAI', 'utf8', 'hex', { hexStyle: 'compact' });
    expect(result.ok).toBe(true);
    expect(result.data).toBe('4F70656E4149');
  });

  it('converts utf16 text to hex', () => {
    const littleEndian = convertValue('OpenAI', 'utf16le', 'hex', { hexStyle: 'compact' });
    const bigEndian = convertValue('OpenAI', 'utf16be', 'hex', { hexStyle: 'compact' });
    expect(littleEndian.ok).toBe(true);
    expect(bigEndian.ok).toBe(true);
    expect(littleEndian.data).toBe('4F00700065006E0041004900');
    expect(bigEndian.data).toBe('004F00700065006E00410049');
  });

  it('converts hex to utf8 text', () => {
    const result = convertValue('4F70656E4149', 'hex', 'utf8');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('OpenAI');
  });

  it('supports hex output styles and C++ array input', () => {
    const spaced = convertValue('OpenAI', 'utf8', 'hex', { hexStyle: 'space' });
    const cpp = convertValue('OpenAI', 'utf8', 'hex', { hexStyle: 'cpp' });
    expect(spaced.data).toBe('4F 70 65 6E 41 49');
    expect(cpp.data).toBe('{ 0x4F, 0x70, 0x65, 0x6E, 0x41, 0x49 }');

    const backFromCpp = convertValue(cpp.data!, 'hex', 'utf8');
    expect(backFromCpp.ok).toBe(true);
    expect(backFromCpp.data).toBe('OpenAI');
  });

  it('converts base64 and base32', () => {
    const base64 = convertValue('OpenAI', 'utf8', 'base64');
    const base32 = convertValue('OpenAI', 'utf8', 'base32');
    expect(base64.data).toBe('T3BlbkFJ');
    expect(base32.data).toBeTruthy();
    const back = convertValue(base64.data!, 'base64', 'utf8');
    expect(back.data).toBe('OpenAI');
    const backFromB32 = convertValue(base32.data!, 'base32', 'utf8');
    expect(backFromB32.data).toBe('OpenAI');
  });

  it('rejects invalid hex and base64', () => {
    expect(convertValue('GG', 'hex', 'utf8').ok).toBe(false);
    expect(convertValue('!@#', 'base64', 'utf8').ok).toBe(false);
  });

  it('persists hex history locally', () => {
    const entry = createHexHistoryEntry('4F70656E4149', 'hex');
    const entries = saveHexHistory(entry);
    expect(entries).toHaveLength(1);
    expect(loadHexHistory()).toHaveLength(1);
    expect(removeHexHistory(entry.id)).toHaveLength(0);
    expect(clearHexHistory()).toHaveLength(0);
  });
});

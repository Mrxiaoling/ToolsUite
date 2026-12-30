import { describe, expect, it } from 'vitest';
import {
  formatBytes,
  formatHexAddr,
  formatHexByte,
  parseOffsetOrSize,
} from './format';

describe('bin format utils', () => {
  it('parseOffsetOrSize parses hex, decimal, and unit suffixes', () => {
    expect(parseOffsetOrSize('0x08001000')).toBe(0x08001000);
    expect(parseOffsetOrSize('0X100')).toBe(256);
    expect(parseOffsetOrSize('65536')).toBe(65536);
    expect(parseOffsetOrSize('64KB')).toBe(65536);
    expect(parseOffsetOrSize('4K')).toBe(4096);
    expect(parseOffsetOrSize('4k')).toBe(4096);
    expect(parseOffsetOrSize('1MB')).toBe(1048576);
    expect(parseOffsetOrSize('1M')).toBe(1048576);
    expect(parseOffsetOrSize('1.5KB')).toBe(1536);
    expect(parseOffsetOrSize(' 2 KiB ')).toBe(2048);
    expect(parseOffsetOrSize('0')).toBe(0);
    expect(parseOffsetOrSize('1_024')).toBe(1024);
    expect(parseOffsetOrSize('')).toBeNull();
    expect(parseOffsetOrSize('abc')).toBeNull();
    expect(parseOffsetOrSize('-4')).toBeNull();
    expect(parseOffsetOrSize('12.5')).toBeNull();
    expect(parseOffsetOrSize('10ZB')).toBeNull();
  });

  it('formatHexAddr pads to given width in uppercase', () => {
    expect(formatHexAddr(0)).toBe('0x00000000');
    expect(formatHexAddr(0x1a2b, 8)).toBe('0x00001A2B');
    expect(formatHexAddr(0x1a, 4)).toBe('0x001A');
    expect(formatHexAddr(0x08004000)).toBe('0x08004000');
  });

  it('formatHexByte formats single byte cleanly', () => {
    expect(formatHexByte(0)).toBe('00');
    expect(formatHexByte(10)).toBe('0A');
    expect(formatHexByte(255)).toBe('FF');
    expect(formatHexByte(0x1ab)).toBe('AB');
  });

  it('formatBytes formats sizes concisely', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(4096)).toBe('4 KB');
    expect(formatBytes(1536)).toBe('1.50 KB');
    expect(formatBytes(1024 * 1024)).toBe('1 MB');
    expect(formatBytes(1.5 * 1024 * 1024)).toBe('1.50 MB');
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2 GB');
  });
});

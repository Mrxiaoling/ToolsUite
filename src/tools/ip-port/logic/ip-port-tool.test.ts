import { describe, expect, it } from 'vitest';
import { expandIPv4Range, expandPortRange, isIPv4, parseIPv4Range, parsePortRange } from './index';

describe('ip-port-tool', () => {
  it('parses single port and port range', () => {
    expect(parsePortRange('8080')).toEqual({ ok: true, data: { start: 8080, end: 8080 } });
    expect(parsePortRange('8000-8010')).toEqual({ ok: true, data: { start: 8000, end: 8010 } });
  });

  it('rejects invalid port range', () => {
    expect(parsePortRange('0').ok).toBe(false);
    expect(parsePortRange('9000-8000').ok).toBe(false);
  });

  it('expands ports with limit', () => {
    expect(expandPortRange({ start: 80, end: 82 }).data).toEqual([80, 81, 82]);
    expect(expandPortRange({ start: 1, end: 3000 }, 10).ok).toBe(false);
  });

  it('parses single ip and hyphen range', () => {
    expect(parseIPv4Range('192.168.1.10')).toEqual({
      ok: true,
      data: { start: '192.168.1.10', end: '192.168.1.10' },
    });
    expect(parseIPv4Range('192.168.1.10-192.168.1.12')).toEqual({
      ok: true,
      data: { start: '192.168.1.10', end: '192.168.1.12' },
    });
  });

  it('parses cidr range', () => {
    expect(parseIPv4Range('192.168.1.10/30')).toEqual({
      ok: true,
      data: { start: '192.168.1.8', end: '192.168.1.11' },
    });
  });

  it('expands ip range with limit', () => {
    expect(expandIPv4Range({ start: '192.168.1.1', end: '192.168.1.3' }).data).toEqual([
      '192.168.1.1',
      '192.168.1.2',
      '192.168.1.3',
    ]);
    expect(expandIPv4Range({ start: '10.0.0.1', end: '10.0.4.1' }, 10).ok).toBe(false);
  });

  it('checks ipv4 values', () => {
    expect(isIPv4('8.8.8.8')).toBe(true);
    expect(isIPv4('999.1.1.1')).toBe(false);
  });
});

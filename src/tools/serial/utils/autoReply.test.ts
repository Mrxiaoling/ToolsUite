import { describe, expect, it } from 'vitest';
import type { AutoReplyRule } from '../types';
import { matchAutoReplyRule } from './autoReply';

function makeRule(overrides: Partial<AutoReplyRule>): AutoReplyRule {
  return {
    id: 'r1',
    name: 'Test Rule',
    enabled: true,
    match_mode: 'text',
    pattern: '',
    case_sensitive: false,
    reply_mode: 'ascii',
    reply_payload: 'OK',
    reply_eol: 'cr_lf',
    reply_checksum_mode: 'none',
    delay_ms: 0,
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('matchAutoReplyRule', () => {
  it('matches hex patterns with wildcard bytes', () => {
    const frame = new Uint8Array([0xaa, 0x55, 0x12, 0x03, 0xff]);
    expect(
      matchAutoReplyRule(makeRule({ match_mode: 'hex', pattern: 'AA 55 ?? 03' }), frame, '')
    ).toBe(true);
    expect(
      matchAutoReplyRule(makeRule({ match_mode: 'hex', pattern: '55 ?? 04' }), frame, '')
    ).toBe(false);
    expect(
      matchAutoReplyRule(makeRule({ match_mode: 'hex', pattern: '0x12, ?? 0xff' }), frame, '')
    ).toBe(true);
    expect(
      matchAutoReplyRule(makeRule({ match_mode: 'hex', pattern: 'AA 55 12 03 FF 00' }), frame, '')
    ).toBe(false);
  });

  it('matches text patterns respecting case sensitivity', () => {
    const bytes = new Uint8Array([]);
    expect(
      matchAutoReplyRule(
        makeRule({ match_mode: 'text', pattern: 'ping', case_sensitive: false }),
        bytes,
        'HOST: PING\r\n'
      )
    ).toBe(true);
    expect(
      matchAutoReplyRule(
        makeRule({ match_mode: 'text', pattern: 'ping', case_sensitive: true }),
        bytes,
        'HOST: PING\r\n'
      )
    ).toBe(false);
    expect(
      matchAutoReplyRule(
        makeRule({ match_mode: 'text', pattern: 'PING', case_sensitive: true }),
        bytes,
        'HOST: PING\r\n'
      )
    ).toBe(true);
  });

  it('matches regex patterns and fails safely on invalid regex', () => {
    const bytes = new Uint8Array([]);
    expect(
      matchAutoReplyRule(
        makeRule({ match_mode: 'regex', pattern: '^\\+ver:\\d+\\.\\d+', case_sensitive: false }),
        bytes,
        '+VER:1.2.0'
      )
    ).toBe(true);
    expect(
      matchAutoReplyRule(
        makeRule({ match_mode: 'regex', pattern: '[unclosed(', case_sensitive: false }),
        bytes,
        'anything'
      )
    ).toBe(false);
  });

  it('returns false when disabled or pattern is empty', () => {
    expect(
      matchAutoReplyRule(makeRule({ enabled: false, pattern: 'OK' }), new Uint8Array([]), 'OK')
    ).toBe(false);
    expect(
      matchAutoReplyRule(makeRule({ enabled: true, pattern: '   ' }), new Uint8Array([]), 'OK')
    ).toBe(false);
  });
});

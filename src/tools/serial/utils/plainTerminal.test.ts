import { describe, expect, it } from 'vitest';
import type { SerialFrame } from '../types';
import { buildPlainTerminalData, shouldStampPlainFrame } from './plainTerminal';

function frame(overrides: Partial<SerialFrame>): SerialFrame {
  return {
    seq: 1,
    timestamp_ms: 1000,
    direction: 'rx',
    bytes: [],
    text: '',
    client_id: null,
    checksum_valid: null,
    checksum_detail: null,
    protocol_summary: null,
    decoded_fields: null,
    ...overrides,
  };
}

describe('plainTerminal helpers', () => {
  it('decodes text with the selected encoding per frame', () => {
    const data = buildPlainTerminalData(
      [
        frame({ seq: 1, direction: 'rx', bytes: [0xd6, 0xd0, 0xce, 0xc4], text: '����' }),
        frame({ seq: 2, direction: 'tx', bytes: [0x4f, 0x4b], text: 'OK' }),
      ],
      'text',
      'gbk'
    );
    expect(data.rows).toEqual(['中文', 'OK']);
    expect(data.copyText).toBe('中文OK');
  });

  it('builds HEX rows and space-separated copy text', () => {
    const data = buildPlainTerminalData(
      [
        frame({ seq: 1, bytes: [0xd6, 0xd0, 0xce, 0xc4] }),
        frame({ seq: 2, bytes: [0x4f, 0x4b] }),
      ],
      'hex',
      'utf-8'
    );
    expect(data.rows).toEqual(['D6 D0 CE C4', '4F 4B']);
    expect(data.copyText).toBe('D6 D0 CE C4 4F 4B');
  });

  it('decides which directions get a timestamp column value', () => {
    expect(shouldStampPlainFrame('off', 'rx')).toBe(false);
    expect(shouldStampPlainFrame('all', 'tx')).toBe(true);
    expect(shouldStampPlainFrame('rx', 'rx')).toBe(true);
    expect(shouldStampPlainFrame('rx', 'tx')).toBe(false);
    expect(shouldStampPlainFrame('tx', 'tx')).toBe(true);
    expect(shouldStampPlainFrame('tx', 'rx')).toBe(false);
  });
});

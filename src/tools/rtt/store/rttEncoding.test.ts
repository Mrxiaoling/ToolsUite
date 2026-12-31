import { beforeEach, describe, expect, it } from 'vitest';
import { useRttSessionStore } from './rttSessionStore';
import { resetRttDecoders } from '../utils/encoding';

// GBK: "中文\n" = D6 D0 CE C4 0A
const GBK_ZHONGWEN = [0xd6, 0xd0, 0xce, 0xc4, 0x0a];

describe('rttSessionStore encoding', () => {
  beforeEach(() => {
    localStorage.clear();
    resetRttDecoders();
    useRttSessionStore.setState({ sessions: {} });
  });

  it('decodes GBK payloads according to the selected encoding', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');
    store.setEncoding('s1', 'gbk');

    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [
          {
            channel: 0,
            timestamp_ms: 10,
            text: '����\n', // backend lossy UTF-8 fallback
            bytes: GBK_ZHONGWEN,
          },
        ],
      },
    });

    const buf = useRttSessionStore.getState().sessions.s1.channelBuffers[0];
    expect(buf.lines.map((l) => l.plain)).toEqual(['中文']);
  });

  it('keeps multi-byte GBK characters split across two chunks intact', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');
    store.setEncoding('s1', 'gbk');

    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [
          { channel: 0, timestamp_ms: 1, text: '�', bytes: [0xd6] },
          { channel: 0, timestamp_ms: 2, text: '��\n', bytes: [0xd0, 0xce, 0xc4, 0x0a] },
        ],
      },
    });

    const buf = useRttSessionStore.getState().sessions.s1.channelBuffers[0];
    expect(buf.lines.map((l) => l.plain)).toEqual(['中文']);
  });

  it('re-decodes buffered history when switching encoding mid-stream', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');

    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [
          { channel: 0, timestamp_ms: 42, text: '����\n', bytes: GBK_ZHONGWEN },
        ],
      },
    });
    expect(
      useRttSessionStore.getState().sessions.s1.channelBuffers[0].lines.map((l) => l.plain)
    ).toEqual(['����']);

    store.setEncoding('s1', 'gbk');
    const buf = useRttSessionStore.getState().sessions.s1.channelBuffers[0];
    expect(buf.lines.map((l) => l.plain)).toEqual(['中文']);
    expect(buf.lines[0].timestamp_ms).toBe(42);
  });
});

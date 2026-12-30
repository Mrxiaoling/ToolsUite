import { beforeEach, describe, expect, it } from 'vitest';
import { subscribeStreamData, type StreamRxPacket } from '@/core/stream-bus';
import {
  MAX_COMMAND_HISTORY,
  MAX_LINES_PER_CHANNEL,
  useRttSessionStore,
} from './rttSessionStore';

describe('rttSessionStore', () => {
  beforeEach(() => {
    useRttSessionStore.setState({ sessions: {} });
  });

  it('isolates state across multiple concurrent sessions', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');
    store.ensureSession('s2');

    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [{ channel: 0, timestamp_ms: 100, text: 'from s1\n', bytes: [65] }],
      },
    });
    store.handleStreamEvent('s2', {
      event: 'data_batch',
      data: {
        session_id: 's2',
        chunks: [{ channel: 0, timestamp_ms: 101, text: 'from s2\n', bytes: [66] }],
      },
    });

    const { sessions } = useRttSessionStore.getState();
    expect(sessions.s1.channelBuffers[0].lines.map((l) => l.plain)).toEqual(['from s1']);
    expect(sessions.s2.channelBuffers[0].lines.map((l) => l.plain)).toEqual(['from s2']);
    expect(Array.from(sessions.s1.rawHexChunks[0].bytes)).toEqual([65]);
    expect(Array.from(sessions.s2.rawHexChunks[0].bytes)).toEqual([66]);
  });

  it('frames lines across split CRLF chunks and strips ANSI for plain text', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');

    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [
          {
            channel: 0,
            timestamp_ms: 1,
            text: '\x1b[31mHEL',
            bytes: [],
          },
          {
            channel: 0,
            timestamp_ms: 2,
            text: 'LO\x1b[0m\r',
            bytes: [],
          },
          {
            channel: 0,
            timestamp_ms: 3,
            text: '\nWORLD\r\nPART',
            bytes: [],
          },
        ],
      },
    });

    const buf = useRttSessionStore.getState().sessions.s1.channelBuffers[0];
    expect(buf.lines.map((l) => l.plain)).toEqual(['HELLO', 'WORLD']);
    expect(buf.lines[0].text).toBe('\x1b[31mHELLO\x1b[0m');
    expect(buf.partialLine?.plain).toBe('PART');
  });

  it('bounds ring buffer to MAX_LINES_PER_CHANNEL and tracks evictedCount', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');

    const overflow = 15;
    const total = MAX_LINES_PER_CHANNEL + overflow;
    const text = Array.from({ length: total }, (_, i) => `line-${i}\n`).join('');

    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [{ channel: 0, timestamp_ms: 1, text, bytes: [] }],
      },
    });

    const buf = useRttSessionStore.getState().sessions.s1.channelBuffers[0];
    expect(buf.lines).toHaveLength(MAX_LINES_PER_CHANNEL);
    expect(buf.evictedCount).toBe(overflow);
    expect(buf.lines[0].plain).toBe(`line-${overflow}`);
    expect(buf.lines[buf.lines.length - 1].plain).toBe(`line-${total - 1}`);
  });

  it('tracks unread activity for inactive channels and clears on switch', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');
    store.handleStreamEvent('s1', {
      event: 'connected',
      data: {
        session_id: 's1',
        target_label: 'Mock',
        up_channels: [
          { number: 0, name: 'Terminal', buffer_size: 1024 },
          { number: 1, name: 'Telemetry', buffer_size: 1024 },
        ],
        down_channels: [{ number: 0, name: 'CLI', buffer_size: 64 }],
        control_block_addr: 0x20000000,
      },
    });

    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [{ channel: 1, timestamp_ms: 10, text: 't=1\nt=2\n', bytes: [] }],
      },
    });

    expect(useRttSessionStore.getState().sessions.s1.channelBuffers[1].unreadActivity).toBe(2);

    store.setActiveChannel('s1', 1);
    expect(useRttSessionStore.getState().sessions.s1.channelBuffers[1].unreadActivity).toBe(0);
  });

  it('deduplicates and bounds command history to MAX_COMMAND_HISTORY', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');
    for (let i = 0; i < MAX_COMMAND_HISTORY + 10; i++) {
      store.addCommandHistory('s1', `cmd-${i}`);
    }
    store.addCommandHistory('s1', 'cmd-105');

    const history = useRttSessionStore.getState().sessions.s1.commandHistory;
    expect(history).toHaveLength(MAX_COMMAND_HISTORY);
    expect(history[history.length - 1]).toBe('cmd-105');
  });

  it('clears channel and removes sessions cleanly', () => {
    const store = useRttSessionStore.getState();
    store.ensureSession('s1');
    store.handleStreamEvent('s1', {
      event: 'data_batch',
      data: {
        session_id: 's1',
        chunks: [{ channel: 0, timestamp_ms: 1, text: 'hi\n', bytes: [1, 2] }],
      },
    });

    store.clearChannel('s1', 0);
    const buf = useRttSessionStore.getState().sessions.s1.channelBuffers[0];
    expect(buf.lines).toHaveLength(0);
    expect(useRttSessionStore.getState().sessions.s1.rawHexChunks[0].bytes.length).toBe(0);

    store.removeSession('s1');
    expect(useRttSessionStore.getState().sessions.s1).toBeUndefined();
  });

  it('publishes RX data_batch chunks to stream-bus when listeners exist', () => {
    const received: StreamRxPacket[] = [];
    const unsubscribe = subscribeStreamData((pkt) => received.push(pkt));
    try {
      const store = useRttSessionStore.getState();
      store.ensureSession('s-bus');
      store.handleStreamEvent('s-bus', {
        event: 'data_batch',
        data: {
          session_id: 's-bus',
          chunks: [
            { channel: 1, timestamp_ms: 42, text: '1.5,2.5\n', bytes: [49, 46, 53] },
          ],
        },
      });
      expect(received).toHaveLength(1);
      expect(received[0].sourceType).toBe('rtt');
      expect(received[0].sessionId).toBe('s-bus');
      expect(received[0].channel).toBe(1);
      expect(received[0].timestampMs).toBe(42);
      expect(Array.from(received[0].bytes)).toEqual([49, 46, 53]);
      expect(received[0].text).toBe('1.5,2.5\n');
    } finally {
      unsubscribe();
    }
  });
});

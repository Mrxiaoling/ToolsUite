import { beforeEach, describe, expect, it } from 'vitest';
import { subscribeStreamData } from '@/core/stream-bus';
import type { SerialFrame } from '../types';
import {
  formatSerialTargetLabel,
  MAX_FRAMES,
  MAX_HISTORY,
  MAX_SCRIPT_LOGS,
  useSerialSessionStore,
} from './serialSessionStore';

function makeFrame(seq: number, direction: 'rx' | 'tx' = 'rx'): SerialFrame {
  return {
    seq,
    timestamp_ms: 1000 + seq,
    direction,
    bytes: [0xaa, seq & 0xff],
    text: `frame-${seq}`,
    client_id: null,
    checksum_valid: true,
    checksum_detail: null,
    protocol_summary: null,
    decoded_fields: null,
  };
}

describe('useSerialSessionStore', () => {
  beforeEach(() => {
    useSerialSessionStore.setState({ sessions: {} });
  });

  it('isolates multiple sessions independently', () => {
    const store = useSerialSessionStore.getState();
    store.ensureSession('s1');
    store.ensureSession('s2');

    store.handleStreamEvent('s1', {
      event: 'connected',
      data: {
        session_id: 's1',
        target_label: 'COM3 @ 115200',
        is_server: false,
        dtr: true,
        rts: false,
      },
    });
    store.handleStreamEvent('s2', {
      event: 'connected',
      data: {
        session_id: 's2',
        target_label: 'TCP Server 0.0.0.0:9000',
        is_server: true,
        dtr: false,
        rts: false,
      },
    });

    store.handleStreamEvent('s1', {
      event: 'frame_batch',
      data: { session_id: 's1', frames: [makeFrame(1)] },
    });

    const s1 = useSerialSessionStore.getState().sessions['s1'];
    const s2 = useSerialSessionStore.getState().sessions['s2'];

    expect(s1.status).toBe('connected');
    expect(s1.dtr).toBe(true);
    expect(s1.frames).toHaveLength(1);

    expect(s2.status).toBe('listening');
    expect(s2.isServer).toBe(true);
    expect(s2.frames).toHaveLength(0);

    store.removeSession('s1');
    expect(useSerialSessionStore.getState().sessions['s1']).toBeUndefined();
    expect(useSerialSessionStore.getState().sessions['s2']).toBeDefined();
  });

  it('bounds frame ring buffer at MAX_FRAMES and counts evictions', () => {
    const store = useSerialSessionStore.getState();
    store.ensureSession('s1');

    const batch = Array.from({ length: MAX_FRAMES + 25 }, (_, i) => makeFrame(i + 1));
    store.handleStreamEvent('s1', {
      event: 'frame_batch',
      data: { session_id: 's1', frames: batch },
    });

    const session = useSerialSessionStore.getState().sessions['s1'];
    expect(session.frames).toHaveLength(MAX_FRAMES);
    expect(session.evictedFrames).toBe(25);
    expect(session.frames[0].seq).toBe(26);
    expect(session.frames[MAX_FRAMES - 1].seq).toBe(MAX_FRAMES + 25);
  });

  it('updates client list, signals, stats, and clears frames/selection', () => {
    const store = useSerialSessionStore.getState();
    store.ensureSession('s1');

    store.handleStreamEvent('s1', {
      event: 'client_list_changed',
      data: {
        session_id: 's1',
        clients: [{ id: 'c1', addr: '127.0.0.1:50000', connected_at_ms: 100 }],
      },
    });
    store.handleStreamEvent('s1', {
      event: 'signals_changed',
      data: { session_id: 's1', dtr: true, rts: true },
    });
    store.handleStreamEvent('s1', {
      event: 'stats',
      data: {
        session_id: 's1',
        rx_bytes_per_sec: 1200,
        tx_bytes_per_sec: 300,
        total_rx_bytes: 5000,
        total_tx_bytes: 1000,
        rx_frames: 42,
        tx_frames: 10,
      },
    });
    store.handleStreamEvent('s1', {
      event: 'frame_batch',
      data: { session_id: 's1', frames: [makeFrame(10)] },
    });
    store.setSelectedFrame('s1', 10);

    let s = useSerialSessionStore.getState().sessions['s1'];
    expect(s.clients).toHaveLength(1);
    expect(s.dtr).toBe(true);
    expect(s.rts).toBe(true);
    expect(s.stats.rx_bytes_per_sec).toBe(1200);
    expect(s.selectedFrameSeq).toBe(10);

    store.clearFrames('s1');
    s = useSerialSessionStore.getState().sessions['s1'];
    expect(s.frames).toHaveLength(0);
    expect(s.selectedFrameSeq).toBeNull();
  });

  it('deduplicates and bounds send history', () => {
    const store = useSerialSessionStore.getState();
    store.ensureSession('s1');

    for (let i = 0; i < MAX_HISTORY + 10; i++) {
      store.addSendHistory('s1', `cmd-${i}`);
    }
    store.addSendHistory('s1', 'cmd-105');

    const history = useSerialSessionStore.getState().sessions['s1'].sendHistory;
    expect(history).toHaveLength(MAX_HISTORY);
    expect(history[history.length - 1]).toBe('cmd-105');
    expect(history.filter((c) => c === 'cmd-105')).toHaveLength(1);
  });

  it('bounds script logs and tracks auto-reply hits', () => {
    const store = useSerialSessionStore.getState();
    store.ensureSession('s1');

    for (let i = 0; i < MAX_SCRIPT_LOGS + 20; i++) {
      store.appendScriptLog('s1', 'info', `msg-${i}`);
    }

    let s = useSerialSessionStore.getState().sessions['s1'];
    expect(s.scriptLogs).toHaveLength(MAX_SCRIPT_LOGS);
    expect(s.scriptLogs[0].message).toBe('msg-20');

    store.clearScriptLogs('s1');
    expect(useSerialSessionStore.getState().sessions['s1'].scriptLogs).toHaveLength(0);

    store.setAutoReplyEnabled('s1', true);
    store.incrementAutoReplyHit('s1', 'rule-a');
    store.incrementAutoReplyHit('s1', 'rule-a');
    store.incrementAutoReplyHit('s1', 'rule-b');

    s = useSerialSessionStore.getState().sessions['s1'];
    expect(s.autoReplyEnabled).toBe(true);
    expect(s.autoReplyHits).toEqual({ 'rule-a': 2, 'rule-b': 1 });

    store.resetAutoReplyHits('s1');
    expect(useSerialSessionStore.getState().sessions['s1'].autoReplyHits).toEqual({});
  });

  it('enforces TX task mutex, auto-releases on file_send terminal state, and publishes RX to stream-bus', () => {
    const store = useSerialSessionStore.getState();
    store.ensureSession('s1');

    expect(store.tryAcquireTxTask('s1', 'cyclic')).toBe(true);
    expect(store.tryAcquireTxTask('s1', 'modbus')).toBe(false);
    store.releaseTxTask('s1', 'modbus'); // wrong owner does not release
    expect(useSerialSessionStore.getState().sessions['s1'].activeTxTask).toBe('cyclic');
    store.releaseTxTask('s1', 'cyclic');
    expect(useSerialSessionStore.getState().sessions['s1'].activeTxTask).toBeNull();

    expect(store.tryAcquireTxTask('s1', 'file_send')).toBe(true);
    store.handleStreamEvent('s1', {
      event: 'file_send_progress',
      data: {
        session_id: 's1',
        file_name: 'fw.bin',
        bytes_sent: 256,
        total_bytes: 512,
        chunks_sent: 1,
        total_chunks: 2,
        eta_ms: 100,
        state: 'running',
        error: null,
      },
    });
    expect(useSerialSessionStore.getState().sessions['s1'].activeTxTask).toBe('file_send');

    store.handleStreamEvent('s1', {
      event: 'file_send_progress',
      data: {
        session_id: 's1',
        file_name: 'fw.bin',
        bytes_sent: 512,
        total_bytes: 512,
        chunks_sent: 2,
        total_chunks: 2,
        eta_ms: 0,
        state: 'completed',
        error: null,
      },
    });
    expect(useSerialSessionStore.getState().sessions['s1'].activeTxTask).toBeNull();

    const received: Array<{ sourceType: string; sessionId: string; len: number }> = [];
    const unsub = subscribeStreamData((pkt) => {
      received.push({
        sourceType: pkt.sourceType,
        sessionId: pkt.sessionId,
        len: pkt.bytes.length,
      });
    });
    try {
      store.handleStreamEvent('s1', {
        event: 'frame_batch',
        data: { session_id: 's1', frames: [makeFrame(1, 'rx'), makeFrame(2, 'tx')] },
      });
      expect(received).toEqual([{ sourceType: 'serial', sessionId: 's1', len: 2 }]);
    } finally {
      unsub();
    }

    expect(
      formatSerialTargetLabel({
        kind: 'udp',
        bind_host: '0.0.0.0',
        bind_port: 9001,
        remote_host: '127.0.0.1',
        remote_port: 9002,
      })
    ).toBe('UDP 9001 ↔ 127.0.0.1:9002');
  });
});

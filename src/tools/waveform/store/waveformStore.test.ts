import { beforeEach, describe, expect, it } from 'vitest';
import {
  extractRowsForExport,
  readSampleAt,
  readTimestampAt,
  useWaveformStore,
} from './waveformStore';

describe('waveformStore', () => {
  const sid = 'wf-test-1';

  beforeEach(() => {
    useWaveformStore.getState().removeSession(sid);
    useWaveformStore.getState().ensureSession(sid);
  });

  it('tracks multi-channel samples, dynamic names, and min/max/avg/last stats', () => {
    const store = useWaveformStore.getState();
    store.pushSample(sid, [10, -5], 1000, ['temp', 'err']);
    store.pushSample(sid, [20, 5], 1020, ['temp', 'err']);
    store.pushSample(sid, [30, 0], 1040, ['temp', 'err']);

    const s = useWaveformStore.getState().sessions[sid];
    expect(s.sampleCount).toBe(3);
    expect(s.channels[0].name).toBe('temp');
    expect(s.channels[0].min).toBe(10);
    expect(s.channels[0].max).toBe(30);
    expect(s.channels[0].avg).toBeCloseTo(20, 5);
    expect(s.channels[0].last).toBe(30);

    expect(s.channels[1].min).toBe(-5);
    expect(s.channels[1].max).toBe(5);
    expect(s.channels[1].avg).toBeCloseTo(0, 5);
    expect(s.channels[1].last).toBe(0);
  });

  it('wraps ring buffer cleanly at maxPoints and preserves chronological export order', () => {
    const store = useWaveformStore.getState();
    store.setMaxPoints(sid, 2000);

    const batch = Array.from({ length: 2005 }, (_, i) => ({
      values: [i],
      timestampMs: 1000 + i * 10,
      names: ['seq'],
    }));
    store.pushSamplesBatch(sid, batch);

    const s = useWaveformStore.getState().sessions[sid];
    expect(s.sampleCount).toBe(2000);
    expect(s.totalReceived).toBe(2005);
    expect(readSampleAt(s, 0, 0)).toBe(5);
    expect(readSampleAt(s, 0, 1999)).toBe(2004);
    expect(readTimestampAt(s, 0)).toBe(1050);
    // Rolling avg of 5..2004 is 1004.5
    expect(s.channels[0].avg).toBeCloseTo(1004.5, 4);

    const exp = extractRowsForExport(s);
    expect(exp.headers).toEqual(['seq']);
    expect(exp.rows).toHaveLength(2000);
    expect(exp.rows[0]).toEqual([5]);
    expect(exp.rows[1999]).toEqual([2004]);
  });

  it('ignores pushes while paused and supports clear/rename/visibility', () => {
    const store = useWaveformStore.getState();
    store.pushSample(sid, [1, 2], 100);
    store.setPaused(sid, true);
    store.pushSample(sid, [99, 99], 200);
    expect(useWaveformStore.getState().sessions[sid].sampleCount).toBe(1);

    store.renameChannel(sid, 0, 'Speed');
    store.toggleChannelVisible(sid, 1);
    const s = useWaveformStore.getState().sessions[sid];
    expect(s.channels[0].name).toBe('Speed');
    expect(s.channels[1].visible).toBe(false);

    // Custom name sticks even when incoming sample supplies names
    store.setPaused(sid, false);
    store.pushSample(sid, [3, 4], 300, ['raw_ch0', 'raw_ch1']);
    expect(useWaveformStore.getState().sessions[sid].channels[0].name).toBe('Speed');

    store.clearData(sid);
    const cleared = useWaveformStore.getState().sessions[sid];
    expect(cleared.sampleCount).toBe(0);
    expect(cleared.channels[0].hasData).toBe(false);
    expect(cleared.channels[0].name).toBe('CH0');
  });

  it('supports dual cursor initialization and bounds clamping', () => {
    const store = useWaveformStore.getState();
    for (let i = 0; i < 100; i++) {
      store.pushSample(sid, [Math.sin(i * 0.1)], i * 20);
    }
    store.setCursorEnabled(sid, true);
    let s = useWaveformStore.getState().sessions[sid];
    expect(s.cursorEnabled).toBe(true);
    expect(s.cursorA).toBeLessThan(s.cursorB);

    store.setCursorPositions(sid, -10, 999);
    s = useWaveformStore.getState().sessions[sid];
    expect(s.cursorA).toBe(0);
    expect(s.cursorB).toBe(99);
  });
});

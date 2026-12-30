import { describe, expect, it, vi } from 'vitest';
import { SerialScriptRunner } from './scriptRunner';

describe('SerialScriptRunner', () => {
  it('gracefully reports error when Web Worker is unavailable in jsdom', () => {
    const originalWorker = globalThis.Worker;
    // @ts-expect-error simulating missing Worker in jsdom
    globalThis.Worker = undefined;

    try {
      const runner = new SerialScriptRunner();
      const onLog = vi.fn();
      const onStateChange = vi.fn();

      runner.start('log("hello")', {
        sendBytes: vi.fn(async () => undefined),
        onLog,
        onStateChange,
      });

      expect(runner.isRunning).toBe(false);
      expect(onLog).toHaveBeenCalledWith(
        'error',
        expect.stringContaining('unavailable')
      );
      expect(onStateChange).toHaveBeenCalledWith(false);
    } finally {
      globalThis.Worker = originalWorker;
    }
  });

  it('can be safely stopped when idle and delegates messages when Worker exists', () => {
    const terminate = vi.fn();
    const postMessage = vi.fn();
    const createObjectURL = vi.fn(() => 'blob:mock-worker');
    const revokeObjectURL = vi.fn();

    let instance: {
      onmessage: ((e: MessageEvent) => void) | null;
      onerror: ((e: ErrorEvent) => void) | null;
      postMessage: typeof postMessage;
      terminate: typeof terminate;
    } | null = null;

    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: ErrorEvent) => void) | null = null;
      postMessage = postMessage;
      terminate = terminate;
      constructor() {
        instance = this;
      }
    }

    const originalWorker = globalThis.Worker;
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;

    globalThis.Worker = MockWorker as unknown as typeof Worker;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    try {
      const runner = new SerialScriptRunner();
      const sendBytes = vi.fn(async () => undefined);
      const onLog = vi.fn();
      const onStateChange = vi.fn();

      runner.start('log("hi")', { sendBytes, onLog, onStateChange });
      expect(runner.isRunning).toBe(true);
      expect(onStateChange).toHaveBeenCalledWith(true);
      expect(postMessage).toHaveBeenCalledWith({ type: 'run', code: 'log("hi")' });

      // Simulate RX frame forwarding
      runner.feedRxFrame({
        seq: 1,
        timestamp_ms: 1000,
        direction: 'rx',
        bytes: [0x01, 0x03],
        text: 'OK',
        client_id: null,
        checksum_valid: true,
        checksum_detail: null,
        protocol_summary: null,
        decoded_fields: null,
      });
      expect(postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'rx_frame' })
      );

      // Simulate worker log
      instance!.onmessage?.({
        data: { type: 'log', level: 'info', message: 'hi' },
      } as MessageEvent);
      expect(onLog).toHaveBeenCalledWith('info', 'hi');

      // Stop terminates worker immediately
      runner.stop();
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-worker');
      expect(runner.isRunning).toBe(false);
      expect(onStateChange).toHaveBeenCalledWith(false);
    } finally {
      globalThis.Worker = originalWorker;
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});

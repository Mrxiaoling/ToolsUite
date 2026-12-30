export interface StreamRxPacket {
  sourceType: 'serial' | 'rtt';
  sessionId: string;
  channel?: number;
  peerId?: string | null;
  timestampMs: number;
  bytes: Uint8Array;
  text?: string;
}

type StreamListener = (packet: StreamRxPacket) => void;

const listeners = new Set<StreamListener>();

export function hasStreamListeners(): boolean {
  return listeners.size > 0;
}

export function publishStreamData(packet: StreamRxPacket): void {
  if (listeners.size === 0) {
    return;
  }
  for (const listener of listeners) {
    try {
      listener(packet);
    } catch {
      // Never let a subscriber error disrupt upstream RX pipelines
    }
  }
}

export function subscribeStreamData(listener: StreamListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

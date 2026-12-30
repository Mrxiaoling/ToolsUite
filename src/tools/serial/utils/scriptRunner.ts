import type { ScriptLogLevel, SerialFrame } from '../types';

export interface SerialScriptBridge {
  sendBytes: (bytes: Uint8Array) => Promise<void>;
  onLog: (level: ScriptLogLevel, message: string) => void;
  onStateChange?: (running: boolean) => void;
}

interface PendingWaiter {
  id: number;
  pattern: string | null;
  timeoutId: ReturnType<typeof setTimeout> | null;
}

interface WorkerOutboundMessage {
  type: 'log' | 'send' | 'wait_register' | 'wait_cancel' | 'done' | 'error';
  level?: ScriptLogLevel;
  message?: string;
  bytes?: number[];
  reqId?: number;
  waitId?: number;
  pattern?: string | null;
  timeoutMs?: number;
}

const WORKER_SOURCE = `
"use strict";

function crc16Modbus(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 1) !== 0) crc = ((crc >>> 1) ^ 0xa001) & 0xffff;
      else crc = (crc >>> 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

function crc16Ccitt(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= (bytes[i] & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    }
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC32_TABLE[(crc ^ (bytes[i] & 0xff)) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function checksum8(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum = (sum + (bytes[i] & 0xff)) & 0xff;
  return sum;
}

function xor8(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input);
  let acc = 0;
  for (let i = 0; i < bytes.length; i++) acc = (acc ^ (bytes[i] & 0xff)) & 0xff;
  return acc;
}

function hexToBytes(hex) {
  const cleaned = String(hex || "").replace(/0x/gi, "").replace(/[\\s,:-]+/g, "");
  if (!cleaned) return new Uint8Array(0);
  if (!/^[0-9a-fA-F]+$/.test(cleaned) || cleaned.length % 2 !== 0) {
    throw new Error("Invalid hex string: " + hex);
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(input, sep) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input || []);
  const s = sep === undefined ? " " : sep;
  const parts = [];
  for (let i = 0; i < bytes.length; i++) {
    parts.push((bytes[i] & 0xff).toString(16).toUpperCase().padStart(2, "0"));
  }
  return parts.join(s);
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: false });

function utf8ToBytes(str) {
  return textEncoder.encode(String(str ?? ""));
}

function bytesToUtf8(input) {
  const bytes = input instanceof Uint8Array ? input : Uint8Array.from(input || []);
  return textDecoder.decode(bytes);
}

function sleep(ms) {
  const duration = Math.max(0, Number(ms) || 0);
  return new Promise((resolve) => setTimeout(resolve, duration));
}

let nextReqId = 1;
let nextWaitId = 1;
const sendPending = new Map();
const waiters = new Map();
const vars = {};

function formatLogArg(val) {
  if (typeof val === "string") return val;
  if (val instanceof Uint8Array) return bytesToHex(val);
  try { return JSON.stringify(val); } catch { return String(val); }
}

function log(msg, level) {
  const lvl = (level === "tx" || level === "rx" || level === "warn" || level === "error" || level === "info")
    ? level
    : "info";
  self.postMessage({ type: "log", level: lvl, message: formatLogArg(msg) });
}

function send(textOrBytes) {
  let bytes;
  if (textOrBytes instanceof Uint8Array) {
    bytes = Array.from(textOrBytes);
  } else if (Array.isArray(textOrBytes)) {
    bytes = textOrBytes.map((b) => Number(b) & 0xff);
  } else {
    bytes = Array.from(utf8ToBytes(String(textOrBytes ?? "")));
  }
  const reqId = nextReqId++;
  return new Promise((resolve, reject) => {
    sendPending.set(reqId, { resolve, reject });
    self.postMessage({ type: "send", reqId, bytes });
  });
}

function sendHex(hexStr) {
  return send(hexToBytes(hexStr));
}

function matchesHexPattern(bytes, pattern) {
  const tokens = String(pattern || "")
    .trim()
    .replace(/0x/gi, "")
    .replace(/[,:-]+/g, " ")
    .split(/\\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;
  const needle = [];
  for (const tok of tokens) {
    if (tok === "??" || tok === "**" || tok === "?") {
      needle.push(null);
      continue;
    }
    if (tok.length % 2 !== 0) return false;
    for (let i = 0; i < tok.length; i += 2) {
      const pair = tok.slice(i, i + 2);
      if (pair === "??" || pair === "**") needle.push(null);
      else if (/^[0-9a-fA-F]{2}$/.test(pair)) needle.push(parseInt(pair, 16));
      else return false;
    }
  }
  if (needle.length > bytes.length) return false;
  const limit = bytes.length - needle.length;
  for (let i = 0; i <= limit; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (needle[j] !== null && (bytes[i + j] & 0xff) !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function waitFor(patternOrPredicate, timeoutMs) {
  const timeout = Math.max(10, Number(timeoutMs) || 3000);
  const waitId = nextWaitId++;
  return new Promise((resolve, reject) => {
    const isFn = typeof patternOrPredicate === "function";
    const isRegex = patternOrPredicate instanceof RegExp;
    const strPattern = (!isFn && !isRegex && patternOrPredicate !== undefined && patternOrPredicate !== null)
      ? String(patternOrPredicate)
      : null;

    const timer = setTimeout(() => {
      waiters.delete(waitId);
      self.postMessage({ type: "wait_cancel", waitId });
      reject(new Error("waitFor timeout after " + timeout + "ms"));
    }, timeout);

    waiters.set(waitId, {
      timer,
      resolve,
      reject,
      matcher: (frame) => {
        if (isFn) return Boolean(patternOrPredicate(frame));
        if (isRegex) return patternOrPredicate.test(frame.text || "");
        if (strPattern === null) return true;
        if ((frame.text || "").includes(strPattern)) return true;
        return matchesHexPattern(frame.bytes, strPattern);
      },
    });

    self.postMessage({
      type: "wait_register",
      waitId,
      pattern: isFn || isRegex ? null : strPattern,
      timeoutMs: timeout,
    });
  });
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "send_ack") {
    const pending = sendPending.get(msg.reqId);
    if (pending) {
      sendPending.delete(msg.reqId);
      if (msg.error) pending.reject(new Error(msg.error));
      else pending.resolve();
    }
    return;
  }

  if (msg.type === "rx_frame") {
    const raw = msg.frame;
    const frame = {
      seq: raw.seq,
      timestamp_ms: raw.timestamp_ms,
      bytes: Uint8Array.from(raw.bytes || []),
      hex: bytesToHex(raw.bytes || []),
      text: raw.text || "",
      checksum_valid: raw.checksum_valid ?? null,
      protocol_summary: raw.protocol_summary ?? null,
    };
    for (const [waitId, w] of Array.from(waiters.entries())) {
      try {
        if (w.matcher(frame)) {
          clearTimeout(w.timer);
          waiters.delete(waitId);
          self.postMessage({ type: "wait_cancel", waitId });
          w.resolve(frame);
        }
      } catch (err) {
        clearTimeout(w.timer);
        waiters.delete(waitId);
        w.reject(err);
      }
    }
    return;
  }

  if (msg.type === "run") {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    try {
      const fn = new AsyncFunction(
        "send",
        "sendHex",
        "waitFor",
        "sleep",
        "crc16Modbus",
        "crc16Ccitt",
        "crc32",
        "checksum8",
        "xor8",
        "hexToBytes",
        "bytesToHex",
        "utf8ToBytes",
        "bytesToUtf8",
        "log",
        "vars",
        String(msg.code || "")
      );
      await fn(
        send,
        sendHex,
        waitFor,
        sleep,
        crc16Modbus,
        crc16Ccitt,
        crc32,
        checksum8,
        xor8,
        hexToBytes,
        bytesToHex,
        utf8ToBytes,
        bytesToUtf8,
        log,
        vars
      );
      self.postMessage({ type: "done" });
    } catch (err) {
      self.postMessage({
        type: "error",
        message: err && err.message ? err.message : String(err),
      });
    }
  }
};
`;

export class SerialScriptRunner {
  private worker: Worker | null = null;
  private workerUrl: string | null = null;
  private bridge: SerialScriptBridge | null = null;
  private waiters = new Map<number, PendingWaiter>();
  private running = false;

  get isRunning(): boolean {
    return this.running;
  }

  start(code: string, bridge: SerialScriptBridge): void {
    this.stop();

    if (
      typeof Worker === 'undefined' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      bridge.onLog(
        'error',
        'Web Worker sandbox is unavailable in this environment.'
      );
      bridge.onStateChange?.(false);
      return;
    }

    this.bridge = bridge;
    try {
      const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      const worker = new Worker(url);
      this.workerUrl = url;
      this.worker = worker;
      this.running = true;
      bridge.onStateChange?.(true);

      worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
        this.handleWorkerMessage(event.data);
      };

      worker.onerror = (event) => {
        this.bridge?.onLog('error', event.message || 'Worker runtime error');
        this.cleanup();
      };

      worker.postMessage({ type: 'run', code });
    } catch (err) {
      bridge.onLog(
        'error',
        err instanceof Error ? err.message : String(err)
      );
      this.cleanup();
    }
  }

  feedRxFrame(frame: SerialFrame): void {
    if (!this.worker || !this.running) return;
    if (frame.direction !== 'rx') return;
    this.worker.postMessage({
      type: 'rx_frame',
      frame: {
        seq: frame.seq,
        timestamp_ms: frame.timestamp_ms,
        bytes: frame.bytes,
        text: frame.text,
        checksum_valid: frame.checksum_valid,
        protocol_summary: frame.protocol_summary,
      },
    });
  }

  stop(): void {
    if (!this.worker && !this.running) return;
    this.cleanup();
  }

  private handleWorkerMessage(msg: WorkerOutboundMessage): void {
    if (!msg || !this.bridge) return;

    switch (msg.type) {
      case 'log': {
        this.bridge.onLog(msg.level ?? 'info', msg.message ?? '');
        break;
      }

      case 'send': {
        const bytes = Uint8Array.from(msg.bytes ?? []);
        const reqId = msg.reqId;
        this.bridge
          .sendBytes(bytes)
          .then(() => {
            this.worker?.postMessage({ type: 'send_ack', reqId });
          })
          .catch((err) => {
            this.worker?.postMessage({
              type: 'send_ack',
              reqId,
              error: err instanceof Error ? err.message : String(err),
            });
          });
        break;
      }

      case 'wait_register': {
        if (typeof msg.waitId === 'number') {
          this.waiters.set(msg.waitId, {
            id: msg.waitId,
            pattern: msg.pattern ?? null,
            timeoutId: null,
          });
        }
        break;
      }

      case 'wait_cancel': {
        if (typeof msg.waitId === 'number') {
          const w = this.waiters.get(msg.waitId);
          if (w?.timeoutId) clearTimeout(w.timeoutId);
          this.waiters.delete(msg.waitId);
        }
        break;
      }

      case 'done': {
        this.bridge.onLog('info', 'Script finished.');
        this.cleanup();
        break;
      }

      case 'error': {
        this.bridge.onLog('error', msg.message ?? 'Script execution failed');
        this.cleanup();
        break;
      }
    }
  }

  private cleanup(): void {
    const bridge = this.bridge;
    const wasRunning = this.running;

    for (const waiter of this.waiters.values()) {
      if (waiter.timeoutId) clearTimeout(waiter.timeoutId);
    }
    this.waiters.clear();

    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // Ignore termination errors
      }
      this.worker = null;
    }

    if (this.workerUrl) {
      try {
        URL.revokeObjectURL(this.workerUrl);
      } catch {
        // Ignore revoke errors
      }
      this.workerUrl = null;
    }

    this.running = false;
    this.bridge = null;

    if (wasRunning) {
      bridge?.onStateChange?.(false);
    }
  }
}

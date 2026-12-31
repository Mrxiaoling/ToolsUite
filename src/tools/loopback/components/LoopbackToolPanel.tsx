import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  Activity,
  AlertCircle,
  Cable,
  Network,
  Play,
  Plug,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Trash2,
  Unplug,
} from 'lucide-react';
import { useI18nStore } from '@/core/i18n';
import {
  LoopbackFrameDecoder,
  MAX_PAYLOAD_BYTES,
  bytesToHex,
  encodeFrame,
  equalBytes,
  parseHexInput,
} from '../logic';

export interface LoopbackToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type TransportType = 'serial' | 'tcp';
type DataFormat = 'str' | 'hex';
type MatchResult = 'match' | 'corrupt' | null;

interface SerialPortInfo {
  name: string;
  portType: string;
}

interface LoopbackEvent {
  eventType: string;
  data?: number[] | null;
  error?: string | null;
  bytesWritten?: number | null;
  bytesRead?: number | null;
}

interface LogEntry {
  id: number;
  timestamp: number;
  seq: number | null;
  direction: 'send' | 'recv';
  data: Uint8Array;
  result: MatchResult;
  latencyMs: number | null;
}

interface PendingFrame {
  payload: Uint8Array;
  sentAt: number;
}

interface LoopbackStats {
  sentBytes: number;
  receivedBytes: number;
  sentPackets: number;
  receivedPackets: number;
  matchedPackets: number;
  corruptPackets: number;
  lostPackets: number;
  inFlightPackets: number;
  lastLatencyMs: number | null;
  minLatencyMs: number | null;
  maxLatencyMs: number | null;
  totalLatencyMs: number;
  latencySamples: number;
}

const INITIAL_STATS: LoopbackStats = {
  sentBytes: 0,
  receivedBytes: 0,
  sentPackets: 0,
  receivedPackets: 0,
  matchedPackets: 0,
  corruptPackets: 0,
  lostPackets: 0,
  inFlightPackets: 0,
  lastLatencyMs: null,
  minLatencyMs: null,
  maxLatencyMs: null,
  totalLatencyMs: 0,
  latencySamples: 0,
};

const SERIAL_BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];
const MAX_LOG_ENTRIES = 500;
const READ_POLL_MS = 5;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function formatLogData(data: Uint8Array, format: DataFormat): string {
  if (format === 'hex') return bytesToHex(data);
  const text = new TextDecoder('utf-8', { fatal: false }).decode(data);
  if (text.length > 0 && /^[\x20-\x7E\u4e00-\u9fff\u3000-\u303f\uff00-\uffef\r\n\t]+$/.test(text)) {
    return text;
  }
  return bytesToHex(data);
}

function formatLatency(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value < 10 ? `${value.toFixed(2)} ms` : `${value.toFixed(1)} ms`;
}

function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const LoopbackToolPanel: React.FC<LoopbackToolPanelProps> = () => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === 'zh-CN';

  // Transport config
  const [transportType, setTransportType] = useState<TransportType>('serial');
  const [serialPorts, setSerialPorts] = useState<SerialPortInfo[]>([]);
  const [selectedPort, setSelectedPort] = useState('');
  const [baudRate, setBaudRate] = useState(115200);
  const [tcpHost, setTcpHost] = useState('127.0.0.1');
  const [tcpPort, setTcpPort] = useState(8080);

  // Connection & test state
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [testRunning, setTestRunning] = useState(false);
  const [error, setError] = useState('');

  // Payload & log config
  const [sendData, setSendData] = useState('Hello, Loopback!');
  const [sendFormat, setSendFormat] = useState<DataFormat>('str');
  const [logFormat, setLogFormat] = useState<DataFormat>('str');
  const [sendInterval, setSendInterval] = useState(100);

  // Metrics & logs
  const [stats, setStats] = useState<LoopbackStats>(INITIAL_STATS);
  const [logEntries, setLogEntries] = useState<LogEntry[]>([]);

  // Refs for async loops
  const mountedRef = useRef(true);
  const connectedRef = useRef(false);
  const testRunningRef = useRef(false);
  const sendLoopRunningRef = useRef(false);
  const readLoopRunningRef = useRef(false);
  const sendIntervalRef = useRef(sendInterval);
  const sendDataRef = useRef(sendData);
  const sendFormatRef = useRef(sendFormat);
  const decoderRef = useRef(new LoopbackFrameDecoder());
  const pendingFramesRef = useRef<Map<number, PendingFrame>>(new Map());
  const nextSeqRef = useRef(0);
  const logIdRef = useRef(0);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);

  sendIntervalRef.current = sendInterval;
  sendDataRef.current = sendData;
  sendFormatRef.current = sendFormat;

  const appendLog = useCallback(
    (
      direction: 'send' | 'recv',
      data: Uint8Array,
      seq: number | null,
      result: MatchResult,
      latencyMs: number | null
    ) => {
      if (!mountedRef.current) return;
      const entry: LogEntry = {
        id: ++logIdRef.current,
        timestamp: Date.now(),
        seq,
        direction,
        data: new Uint8Array(data),
        result,
        latencyMs,
      };
      setLogEntries((prev) => {
        const next = [...prev, entry];
        if (next.length > MAX_LOG_ENTRIES) {
          return next.slice(next.length - MAX_LOG_ENTRIES);
        }
        return next;
      });
    },
    []
  );

  // Sticky auto-scroll for log viewport
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = logContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logEntries]);

  const handleLogScroll = () => {
    const el = logContainerRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
  };

  const stopTest = useCallback(() => {
    testRunningRef.current = false;
    if (mountedRef.current) setTestRunning(false);
  }, []);

  const sweepTimedOutFrames = useCallback(() => {
    const pending = pendingFramesRef.current;
    if (pending.size === 0) return;
    const deadline = Math.max(1000, sendIntervalRef.current * 4);
    const now = performance.now();
    let timedOut = 0;
    for (const [seq, frame] of pending) {
      if (now - frame.sentAt > deadline) {
        pending.delete(seq);
        timedOut += 1;
      }
    }
    if (timedOut > 0 && mountedRef.current) {
      const remaining = pending.size;
      setStats((prev) => ({
        ...prev,
        lostPackets: prev.lostPackets + timedOut,
        inFlightPackets: remaining,
      }));
    }
  }, []);

  const handleReceived = useCallback(
    (chunk: Uint8Array) => {
      const frames = decoderRef.current.push(chunk);
      let recvCount = 0;
      let matchCount = 0;
      let corruptCount = 0;
      let batchLastLatency: number | null = null;
      let batchMinLatency: number | null = null;
      let batchMaxLatency: number | null = null;
      let batchLatencySum = 0;
      let batchLatencySamples = 0;

      const now = performance.now();

      for (const frame of frames) {
        recvCount += 1;
        const pending = pendingFramesRef.current.get(frame.seq);
        let result: MatchResult = null;
        let latencyMs: number | null = null;

        if (pending) {
          pendingFramesRef.current.delete(frame.seq);
          latencyMs = Math.max(0, now - pending.sentAt);
          const identical = frame.checksumOk && equalBytes(frame.payload, pending.payload);
          result = identical ? 'match' : 'corrupt';
          if (identical) {
            matchCount += 1;
            batchLastLatency = latencyMs;
            batchMinLatency =
              batchMinLatency === null ? latencyMs : Math.min(batchMinLatency, latencyMs);
            batchMaxLatency =
              batchMaxLatency === null ? latencyMs : Math.max(batchMaxLatency, latencyMs);
            batchLatencySum += latencyMs;
            batchLatencySamples += 1;
          } else {
            corruptCount += 1;
          }
        } else if (!frame.checksumOk) {
          result = 'corrupt';
          corruptCount += 1;
        }

        appendLog('recv', frame.payload, frame.seq, result, latencyMs);
      }

      if (mountedRef.current) {
        const inFlight = pendingFramesRef.current.size;
        setStats((prev) => ({
          ...prev,
          receivedBytes: prev.receivedBytes + chunk.length,
          receivedPackets: prev.receivedPackets + recvCount,
          matchedPackets: prev.matchedPackets + matchCount,
          corruptPackets: prev.corruptPackets + corruptCount,
          inFlightPackets: inFlight,
          lastLatencyMs: batchLastLatency ?? prev.lastLatencyMs,
          minLatencyMs:
            batchMinLatency === null
              ? prev.minLatencyMs
              : prev.minLatencyMs === null
                ? batchMinLatency
                : Math.min(prev.minLatencyMs, batchMinLatency),
          maxLatencyMs:
            batchMaxLatency === null
              ? prev.maxLatencyMs
              : prev.maxLatencyMs === null
                ? batchMaxLatency
                : Math.max(prev.maxLatencyMs, batchMaxLatency),
          totalLatencyMs: prev.totalLatencyMs + batchLatencySum,
          latencySamples: prev.latencySamples + batchLatencySamples,
        }));
      }
    },
    [appendLog]
  );

  const startReadLoop = useCallback(async () => {
    if (readLoopRunningRef.current) return;
    readLoopRunningRef.current = true;

    while (connectedRef.current && mountedRef.current) {
      try {
        const data = await invoke<number[]>('tu_loopback_read');
        if (data.length > 0) {
          handleReceived(new Uint8Array(data));
        }
      } catch (err) {
        const msg = describeError(err);
        if (!/timed? ?out|WouldBlock|Not connected/i.test(msg) && connectedRef.current && mountedRef.current) {
          setError(msg);
        }
      }
      sweepTimedOutFrames();
      await delay(READ_POLL_MS);
    }

    readLoopRunningRef.current = false;
  }, [handleReceived, sweepTimedOutFrames]);

  const writeAll = useCallback(async (bytes: Uint8Array): Promise<number> => {
    let offset = 0;
    while (offset < bytes.length) {
      const written = await invoke<number>('tu_loopback_write', {
        data: Array.from(bytes.subarray(offset)),
      });
      if (written <= 0) {
        throw new Error('Write returned 0 bytes');
      }
      offset += written;
    }
    return offset;
  }, []);

  const sendOnce = useCallback(async () => {
    if (!connectedRef.current) return;

    const payload =
      sendFormatRef.current === 'hex'
        ? parseHexInput(sendDataRef.current)
        : new TextEncoder().encode(sendDataRef.current);

    if (!payload) {
      setError(
        isZh
          ? 'HEX 内容格式不正确（需要偶数个十六进制字符）'
          : 'Invalid HEX payload (must contain even hex digits)'
      );
      stopTest();
      return;
    }

    if (payload.length === 0) {
      setError(isZh ? '发送内容不能为空' : 'Payload cannot be empty');
      stopTest();
      return;
    }

    if (payload.length > MAX_PAYLOAD_BYTES) {
      setError(
        isZh
          ? `单帧负载不能超过 ${MAX_PAYLOAD_BYTES} 字节`
          : `Payload exceeds ${MAX_PAYLOAD_BYTES} byte limit`
      );
      stopTest();
      return;
    }

    const seq = nextSeqRef.current & 0xffff;
    const frame = encodeFrame(seq, payload);

    pendingFramesRef.current.set(seq, { payload, sentAt: performance.now() });
    if (mountedRef.current) {
      const inFlight = pendingFramesRef.current.size;
      setStats((prev) => ({
        ...prev,
        sentPackets: prev.sentPackets + 1,
        inFlightPackets: inFlight,
      }));
    }

    try {
      const written = await writeAll(frame);
      nextSeqRef.current += 1;
      if (mountedRef.current) {
        setStats((prev) => ({
          ...prev,
          sentBytes: prev.sentBytes + written,
        }));
      }
      appendLog('send', payload, seq, null, null);
    } catch (err) {
      pendingFramesRef.current.delete(seq);
      if (mountedRef.current) {
        const inFlight = pendingFramesRef.current.size;
        setStats((prev) => ({
          ...prev,
          sentPackets: Math.max(0, prev.sentPackets - 1),
          inFlightPackets: inFlight,
        }));
        setError(describeError(err));
      }
      stopTest();
    }
  }, [appendLog, isZh, stopTest, writeAll]);

  const runSendLoop = useCallback(async () => {
    if (sendLoopRunningRef.current) return;
    sendLoopRunningRef.current = true;
    while (testRunningRef.current && connectedRef.current && mountedRef.current) {
      await sendOnce();
      await delay(Math.max(10, sendIntervalRef.current));
    }
    sendLoopRunningRef.current = false;
  }, [sendOnce]);

  const startTest = () => {
    if (testRunningRef.current || !connectedRef.current) return;
    setError('');
    testRunningRef.current = true;
    setTestRunning(true);
    void runSendLoop();
  };

  const refreshPorts = useCallback(async () => {
    if (!isDesktopRuntime()) return;
    try {
      const ports = await invoke<SerialPortInfo[]>('tu_loopback_list_ports');
      if (!mountedRef.current) return;
      setSerialPorts(ports);
      setSelectedPort((prev) => (prev || ports[0]?.name || ''));
    } catch (err) {
      if (mountedRef.current) setError(describeError(err));
    }
  }, []);

  const handleConnect = async () => {
    if (connecting || connectedRef.current) return;
    if (!isDesktopRuntime()) {
      setError(
        isZh
          ? '串口 / TCP 回环测试需要运行在 Tauri 桌面环境中'
          : 'Serial / TCP loopback requires the Tauri desktop runtime'
      );
      return;
    }

    setConnecting(true);
    setError('');
    try {
      if (transportType === 'serial') {
        if (!selectedPort) {
          setError(isZh ? '请选择串口' : 'Please select a serial port');
          setConnecting(false);
          return;
        }
        await invoke('tu_loopback_serial_open', {
          request: {
            portName: selectedPort,
            baudRate,
          },
        });
      } else {
        if (!tcpHost.trim() || !tcpPort) {
          setError(isZh ? '请输入目标主机 IP 和端口' : 'Please enter TCP host and port');
          setConnecting(false);
          return;
        }
        await invoke('tu_loopback_tcp_connect', {
          request: {
            host: tcpHost.trim(),
            port: tcpPort,
          },
        });
      }

      if (!mountedRef.current) return;
      connectedRef.current = true;
      setConnected(true);
      setConnecting(false);
      void startReadLoop();
    } catch (err) {
      if (!mountedRef.current) return;
      setConnecting(false);
      setError(describeError(err));
    }
  };

  const handleDisconnect = useCallback(async () => {
    stopTest();
    connectedRef.current = false;
    if (mountedRef.current) setConnected(false);
    decoderRef.current.reset();
    pendingFramesRef.current.clear();
    if (mountedRef.current) {
      setStats((prev) => ({ ...prev, inFlightPackets: 0 }));
    }
    if (isDesktopRuntime()) {
      try {
        await invoke('tu_loopback_disconnect');
      } catch {
        // Ignore disconnect error on already closed transport
      }
    }
  }, [stopTest]);

  const handleResetStats = () => {
    pendingFramesRef.current.clear();
    decoderRef.current.reset();
    nextSeqRef.current = 0;
    setStats(INITIAL_STATS);
  };

  const handleClearLog = () => {
    setLogEntries([]);
    stickToBottomRef.current = true;
  };

  // Lifecycle: list ports, listen for tu-loopback-event, clean disconnect on unmount
  useEffect(() => {
    mountedRef.current = true;
    void refreshPorts();

    let unlisten: UnlistenFn | null = null;
    if (isDesktopRuntime()) {
      void listen<LoopbackEvent>('tu-loopback-event', (event) => {
        if (!mountedRef.current) return;
        const payload = event.payload;
        if (payload.eventType === 'connected') {
          connectedRef.current = true;
          setConnected(true);
        } else if (payload.eventType === 'disconnected') {
          connectedRef.current = false;
          setConnected(false);
          stopTest();
          decoderRef.current.reset();
          pendingFramesRef.current.clear();
          setStats((prev) => ({ ...prev, inFlightPackets: 0 }));
          if (payload.error) {
            setError(payload.error);
          }
        } else if (payload.eventType === 'error' && payload.error) {
          setError(payload.error);
        }
      }).then((fn) => {
        if (!mountedRef.current) {
          fn();
        } else {
          unlisten = fn;
        }
      });
    }

    return () => {
      mountedRef.current = false;
      testRunningRef.current = false;
      const wasConnected = connectedRef.current;
      connectedRef.current = false;
      if (unlisten) {
        unlisten();
        unlisten = null;
      }
      if (wasConnected && isDesktopRuntime()) {
        invoke('tu_loopback_disconnect').catch(() => {});
      }
    };
  }, [refreshPorts, stopTest]);

  // Derived rates
  const successRate = useMemo(() => {
    if (stats.sentPackets === 0) return '0.00';
    return ((stats.matchedPackets / stats.sentPackets) * 100).toFixed(2);
  }, [stats.matchedPackets, stats.sentPackets]);

  const lossRate = useMemo(() => {
    if (stats.sentPackets === 0) return '0.00';
    return ((stats.lostPackets / stats.sentPackets) * 100).toFixed(2);
  }, [stats.lostPackets, stats.sentPackets]);

  const corruptRate = useMemo(() => {
    if (stats.sentPackets === 0) return '0.00';
    return ((stats.corruptPackets / stats.sentPackets) * 100).toFixed(2);
  }, [stats.corruptPackets, stats.sentPackets]);

  const avgLatencyMs = useMemo(() => {
    if (stats.latencySamples === 0) return null;
    return stats.totalLatencyMs / stats.latencySamples;
  }, [stats.latencySamples, stats.totalLatencyMs]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text-primary)]">
      {/* Top Connection Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Transport switcher */}
          <div className="flex items-center rounded-md border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[12px]">
            <button
              type="button"
              disabled={connected || connecting}
              onClick={() => setTransportType('serial')}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 font-medium transition disabled:opacity-60 ${
                transportType === 'serial'
                  ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Cable className="h-3.5 w-3.5" />
              <span>{isZh ? '串口' : 'Serial'}</span>
            </button>
            <button
              type="button"
              disabled={connected || connecting}
              onClick={() => setTransportType('tcp')}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 font-medium transition disabled:opacity-60 ${
                transportType === 'tcp'
                  ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Network className="h-3.5 w-3.5" />
              <span>TCP</span>
            </button>
          </div>

          {transportType === 'serial' ? (
            <>
              <select
                value={selectedPort}
                disabled={connected || connecting}
                onChange={(e) => setSelectedPort(e.target.value)}
                className="h-8 min-w-[160px] rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)] disabled:opacity-55"
              >
                <option value="" disabled>
                  {isZh ? '选择串口…' : 'Select port…'}
                </option>
                {serialPorts.map((port) => (
                  <option key={port.name} value={port.name}>
                    {port.name}
                    {port.portType ? ` (${port.portType})` : ''}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={connected || connecting}
                onClick={() => void refreshPorts()}
                title={isZh ? '刷新串口列表' : 'Refresh serial ports'}
                className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>

              <select
                aria-label={isZh ? '波特率' : 'Baud rate'}
                value={baudRate}
                disabled={connected || connecting}
                onChange={(e) => setBaudRate(Number(e.target.value))}
                className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 font-mono-tabular text-[12px] text-[var(--text-primary)] disabled:opacity-55"
              >
                {SERIAL_BAUD_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate} bps
                  </option>
                ))}
              </select>
            </>
          ) : (
            <>
              <input
                type="text"
                value={tcpHost}
                disabled={connected || connecting}
                onChange={(e) => setTcpHost(e.target.value)}
                placeholder="127.0.0.1"
                className="h-8 w-36 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] disabled:opacity-55"
              />
              <span className="text-[var(--text-muted)]">:</span>
              <input
                type="number"
                value={tcpPort}
                disabled={connected || connecting}
                min={1}
                max={65535}
                onChange={(e) => setTcpPort(Number(e.target.value))}
                className="h-8 w-24 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 font-mono-tabular text-[12px] text-[var(--text-primary)] disabled:opacity-55"
              />
            </>
          )}

          {!connected ? (
            <button
              type="button"
              disabled={connecting}
              onClick={() => void handleConnect()}
              className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--text-inverse)] transition hover:bg-[var(--accent-primary-hover)] disabled:opacity-60"
            >
              <Plug className="h-3.5 w-3.5" />
              <span>
                {connecting ? (isZh ? '连接中…' : 'Connecting…') : isZh ? '连接' : 'Connect'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleDisconnect()}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 text-[12px] font-medium text-[var(--status-error)] transition hover:opacity-90"
            >
              <Unplug className="h-3.5 w-3.5" />
              <span>{isZh ? '断开' : 'Disconnect'}</span>
            </button>
          )}
        </div>

        {/* Status badge */}
        <div
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
            connected
              ? 'bg-[var(--status-connected-bg)] text-[var(--status-connected)]'
              : connecting
                ? 'bg-[var(--status-connecting-bg)] text-[var(--status-connecting)]'
                : 'bg-[var(--status-disconnected-bg)] text-[var(--status-disconnected)]'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              connected
                ? 'bg-[var(--status-connected)]'
                : connecting
                  ? 'eu-connecting-pulse bg-[var(--status-connecting)]'
                  : 'bg-[var(--status-disconnected)]'
            }`}
          />
          <span>
            {connected
              ? isZh
                ? '已连接'
                : 'Connected'
              : connecting
                ? isZh
                  ? '连接中…'
                  : 'Connecting…'
                : isZh
                  ? '未连接'
                  : 'Disconnected'}
          </span>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-[12px] text-[var(--status-error)]">
          <div className="flex items-center gap-2 truncate">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError('')}
            className="text-[11px] underline hover:opacity-80"
          >
            {isZh ? '关闭' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-2 gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-[var(--border-default)] bg-[var(--card-bg)] px-3 py-2">
          <div className="text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            {isZh ? '发送 / 接收字节' : 'TX / RX Bytes'}
          </div>
          <div className="mt-1 font-mono-tabular text-[13px] font-semibold text-[var(--text-primary)]">
            {stats.sentBytes.toLocaleString()} / {stats.receivedBytes.toLocaleString()}
          </div>
          <div className="mt-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
            TX {stats.sentPackets} · RX {stats.receivedPackets} · {isZh ? '在途' : 'Fly'}{' '}
            {stats.inFlightPackets}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-default)] bg-[var(--card-bg)] px-3 py-2">
          <div className="text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            {isZh ? '帧成功率' : 'Success Rate'}
          </div>
          <div
            className={`mt-1 font-mono-tabular text-[16px] font-bold ${
              stats.sentPackets === 0
                ? 'text-[var(--text-muted)]'
                : Number(successRate) >= 99.5
                  ? 'text-[var(--status-connected)]'
                  : 'text-[var(--status-connecting)]'
            }`}
          >
            {successRate}%
          </div>
          <div className="mt-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
            {stats.matchedPackets} / {stats.sentPackets} {isZh ? '帧匹配' : 'matched'}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-default)] bg-[var(--card-bg)] px-3 py-2">
          <div className="text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            {isZh ? '丢包率 (超时)' : 'Loss Rate'}
          </div>
          <div
            className={`mt-1 font-mono-tabular text-[16px] font-bold ${
              stats.lostPackets > 0 ? 'text-[var(--status-error)]' : 'text-[var(--text-primary)]'
            }`}
          >
            {lossRate}%
          </div>
          <div className="mt-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
            {stats.lostPackets} {isZh ? '丢包' : 'lost'}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-default)] bg-[var(--card-bg)] px-3 py-2">
          <div className="text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            {isZh ? '错包 / 校验失败' : 'Corrupt Rate'}
          </div>
          <div
            className={`mt-1 font-mono-tabular text-[16px] font-bold ${
              stats.corruptPackets > 0
                ? 'text-[var(--status-error)]'
                : 'text-[var(--text-primary)]'
            }`}
          >
            {corruptRate}%
          </div>
          <div className="mt-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
            {stats.corruptPackets} {isZh ? '损坏/不符' : 'corrupt'}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-default)] bg-[var(--card-bg)] px-3 py-2">
          <div className="text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            {isZh ? '往返延迟 (最新 / 均值)' : 'RTT (Last / Avg)'}
          </div>
          <div className="mt-1 font-mono-tabular text-[13px] font-semibold text-[var(--accent-cyan)]">
            {formatLatency(stats.lastLatencyMs)} / {formatLatency(avgLatencyMs)}
          </div>
          <div className="mt-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
            Min {formatLatency(stats.minLatencyMs)} · Max {formatLatency(stats.maxLatencyMs)}
          </div>
        </div>

        <div className="rounded-md border border-[var(--border-default)] bg-[var(--card-bg)] px-3 py-2">
          <div className="text-[10px] tracking-wide text-[var(--text-muted)] uppercase">
            {isZh ? '帧封装协议' : 'Frame Protocol'}
          </div>
          <div className="mt-1 font-mono-tabular text-[12px] font-semibold text-[var(--text-primary)]">
            AA 55 | SEQ | LEN | XOR
          </div>
          <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
            {isZh ? '+7B 帧头开销 · 自动粘包/拆包对齐' : '+7B overhead · stream resync'}
          </div>
        </div>
      </div>

      {/* Main Split: Config Left + Live Log Right */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)]">
        {/* Left: Stress Test Controls */}
        <section className="flex flex-col gap-3 overflow-y-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:border-r lg:border-b-0">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-[var(--text-primary)]">
              {isZh ? '压测发送配置' : 'Stress Test Config'}
            </span>
            <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSendFormat('str')}
                className={`rounded px-2 py-0.5 ${
                  sendFormat === 'str'
                    ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                STRING
              </button>
              <button
                type="button"
                onClick={() => setSendFormat('hex')}
                className={`rounded px-2 py-0.5 ${
                  sendFormat === 'hex'
                    ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                HEX
              </button>
            </div>
          </div>

          <textarea
            value={sendData}
            onChange={(e) => setSendData(e.target.value)}
            rows={5}
            spellCheck={false}
            placeholder={
              sendFormat === 'str'
                ? isZh
                  ? '输入要循环发送的测试文本…'
                  : 'Enter loopback test payload…'
                : isZh
                  ? '输入 HEX 字节，例如 48 65 6C 6C 6F'
                  : 'Enter HEX bytes, e.g. 48 65 6C 6C 6F'
            }
            className="w-full resize-y rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />

          <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
            <span>{isZh ? '发送间隔 (ms)' : 'Send Interval (ms)'}</span>
            <input
              type="number"
              min={10}
              max={60000}
              value={sendInterval}
              onChange={(e) => setSendInterval(Math.max(10, Number(e.target.value) || 10))}
              className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-2 pt-1">
            {!testRunning ? (
              <button
                type="button"
                disabled={!connected}
                onClick={startTest}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--text-inverse)] transition hover:bg-[var(--accent-primary-hover)] disabled:opacity-45"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{isZh ? '开始压测' : 'Start Loop'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={stopTest}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 text-[12px] font-medium text-[var(--status-error)]"
              >
                <Square className="h-3.5 w-3.5" />
                <span>{isZh ? '停止压测' : 'Stop Loop'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={!connected || testRunning}
              onClick={() => void sendOnce()}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-3 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
              <span>{isZh ? '单次发送' : 'Send Once'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleResetStats}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{isZh ? '重置统计数据' : 'Reset Counters'}</span>
          </button>

          <div className="mt-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-app)] p-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
            {isZh
              ? '提示：将硬件串口 TX/RX 短接，或连接 TCP Echo 服务。每帧自动封装 AA 55 + 2B序号 + 2B长度 + 负载 + 1B XOR 校验，精确统计丢包、错包与往返延迟。'
              : 'Tip: Short serial TX/RX pins or connect to a TCP echo server. Each frame is wrapped with AA 55 + seq + len + payload + XOR checksum for accurate loss, corruption, and RTT tracking.'}
          </div>
        </section>

        {/* Right: Live Frame Log */}
        <section className="flex min-h-0 flex-col bg-[var(--bg-terminal)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
            <div className="flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
              <span className="text-[12px] font-medium text-[var(--text-primary)]">
                {isZh ? '收发帧日志' : 'Frame Log'}
              </span>
              <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
                {logEntries.length} / {MAX_LOG_ENTRIES}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setLogFormat('str')}
                  className={`rounded px-2 py-0.5 ${
                    logFormat === 'str'
                      ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  TEXT
                </button>
                <button
                  type="button"
                  onClick={() => setLogFormat('hex')}
                  className={`rounded px-2 py-0.5 ${
                    logFormat === 'hex'
                      ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  HEX
                </button>
              </div>

              <button
                type="button"
                onClick={handleClearLog}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Trash2 className="h-3 w-3" />
                <span>{isZh ? '清空' : 'Clear'}</span>
              </button>
            </div>
          </div>

          <div
            ref={logContainerRef}
            onScroll={handleLogScroll}
            className="min-h-0 flex-1 overflow-y-auto p-2.5"
          >
            {logEntries.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[12px] text-[var(--text-muted)]">
                <Activity className="h-7 w-7 opacity-35" />
                <span>
                  {isZh
                    ? '连接设备并发送数据后，实时回环帧日志将显示在此处'
                    : 'Connect and start sending to inspect live loopback frames'}
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 font-mono-tabular text-[12px]">
                {logEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded border px-2.5 py-1.5 ${
                      entry.direction === 'send'
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                        : entry.result === 'corrupt'
                          ? 'border-[var(--status-error)] bg-[var(--status-error-bg)]'
                          : 'border-[var(--border-default)] bg-[var(--card-bg)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-[var(--text-muted)]">
                        {formatTimestamp(entry.timestamp)}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-semibold ${
                          entry.direction === 'send'
                            ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                            : 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]'
                        }`}
                      >
                        {entry.direction === 'send'
                          ? isZh
                            ? '↑ TX'
                            : '↑ TX'
                          : isZh
                            ? '↓ RX'
                            : '↓ RX'}
                      </span>
                      {entry.seq !== null && (
                        <span className="text-[var(--text-secondary)]">#{entry.seq}</span>
                      )}
                      <span className="text-[var(--text-muted)]">{entry.data.length} B</span>
                      {entry.latencyMs !== null && (
                        <span className="text-[var(--accent-cyan)]">
                          {formatLatency(entry.latencyMs)}
                        </span>
                      )}
                      {entry.result && (
                        <span
                          className={`ml-auto rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            entry.result === 'match'
                              ? 'bg-[var(--status-connected-bg)] text-[var(--status-connected)]'
                              : 'bg-[var(--status-error-bg)] text-[var(--status-error)]'
                          }`}
                        >
                          {entry.result === 'match'
                            ? isZh
                              ? '✓ 匹配'
                              : '✓ OK'
                            : isZh
                              ? '✗ 错包/校验失败'
                              : '✗ CORRUPT'}
                        </span>
                      )}
                    </div>
                    <pre className="m-0 mt-1 overflow-x-auto whitespace-pre-wrap break-all text-[12px] text-[var(--text-primary)]">
                      {formatLogData(entry.data, logFormat)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

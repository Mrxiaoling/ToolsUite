import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  Activity,
  AlertCircle,
  Check,
  Copy,
  HeartPulse,
  Play,
  Plug,
  Radio,
  Send,
  Server,
  Square,
  Trash2,
  Unplug,
  Users,
} from 'lucide-react';
import { useI18nStore } from '@/core/i18n';

export interface WebSocketToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type WsMode = 'client' | 'server';
type DataFormat = 'text' | 'hex';

interface WsClientInfo {
  clientId: number;
  addr: string;
}

interface WsServerEvent {
  eventType: string;
  clientId?: number | null;
  clientAddr?: string | null;
  data?: number[] | null;
  isText?: boolean | null;
  port?: number | null;
  error?: string | null;
}

interface LogEntry {
  id: number;
  timestamp: number;
  direction: 'send' | 'receive' | 'system';
  source: string;
  raw: Uint8Array;
  isText: boolean;
}

const MAX_LOG_ENTRIES = 1000;

function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function hexToBytes(hex: string): Uint8Array | null {
  const cleaned = hex.replace(/\s+/g, '').replace(/0x/gi, '').replace(/[,{}[\]]/g, '');
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 2 !== 0) return null;
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) return null;
  const bytes = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(cleaned.substring(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function utf8Encode(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function formatLogPayload(entry: LogEntry, logFormat: DataFormat): string {
  if (entry.direction === 'system') {
    return new TextDecoder('utf-8', { fatal: false }).decode(entry.raw);
  }
  if (logFormat === 'hex' || !entry.isText) {
    return bytesToHex(entry.raw);
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(entry.raw);
}

export const WebSocketToolPanel: React.FC<WebSocketToolPanelProps> = () => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const desktopAvailable = useMemo(() => isDesktopRuntime(), []);

  const [mode, setMode] = useState<WsMode>('client');

  // Client state
  const [clientUrl, setClientUrl] = useState('ws://127.0.0.1:8080');
  const [clientProtocols, setClientProtocols] = useState('');
  const [clientConnected, setClientConnected] = useState(false);
  const [clientConnecting, setClientConnecting] = useState(false);
  const [clientError, setClientError] = useState('');
  const [clientSendText, setClientSendText] = useState('{"type":"ping"}');
  const [clientSendFormat, setClientSendFormat] = useState<DataFormat>('text');

  // Auto heartbeat state (Client mode)
  const [heartbeatEnabled, setHeartbeatEnabled] = useState(false);
  const [heartbeatIntervalMs, setHeartbeatIntervalMs] = useState(5000);
  const [heartbeatPayload, setHeartbeatPayload] = useState('ping');
  const [heartbeatFormat, setHeartbeatFormat] = useState<DataFormat>('text');
  const [heartbeatCount, setHeartbeatCount] = useState(0);

  // Server state
  const [serverPort, setServerPort] = useState(8080);
  const [serverRunning, setServerRunning] = useState(false);
  const [serverStarting, setServerStarting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [serverClients, setServerClients] = useState<WsClientInfo[]>([]);
  const [targetClientId, setTargetClientId] = useState<number | null>(null);
  const [serverSendText, setServerSendText] = useState('Hello from EmbeddedUtils WS Server');
  const [serverSendFormat, setServerSendFormat] = useState<DataFormat>('text');

  // Shared Log & UI feedback
  const [logEntries, setLogEntries] = useState<LogEntry[]>([]);
  const [logFormat, setLogFormat] = useState<DataFormat>('text');
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const mountedRef = useRef(true);
  const serverRunningRef = useRef(false);
  const startedServerByMeRef = useRef(false);
  const logIdRef = useRef(0);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const copyTimerRef = useRef<number | null>(null);

  serverRunningRef.current = serverRunning;

  const appendLog = useCallback(
    (
      direction: 'send' | 'receive' | 'system',
      source: string,
      data: Uint8Array,
      isText: boolean
    ) => {
      if (!mountedRef.current) return;
      const entry: LogEntry = {
        id: ++logIdRef.current,
        timestamp: Date.now(),
        direction,
        source,
        raw: new Uint8Array(data),
        isText,
      };
      setLogEntries((prev) => {
        const next = [...prev, entry];
        return next.length > MAX_LOG_ENTRIES ? next.slice(next.length - MAX_LOG_ENTRIES) : next;
      });
    },
    []
  );

  // Sticky auto-scroll
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = logContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logEntries]);

  const handleLogScroll = () => {
    const el = logContainerRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
  };

  // --- Client Actions ---
  const connectClient = () => {
    if (clientConnecting || clientConnected) return;
    const url = clientUrl.trim();
    if (!url) {
      setClientError(isZh ? '请输入 WebSocket URL' : 'Please enter WebSocket URL');
      return;
    }

    setClientConnecting(true);
    setClientError('');

    try {
      const protocols = clientProtocols.trim()
        ? clientProtocols
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
        : undefined;

      const ws =
        protocols && protocols.length > 0 ? new WebSocket(url, protocols) : new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current) return;
        setClientConnected(true);
        setClientConnecting(false);
        setClientError('');
        setHeartbeatCount(0);
        appendLog('system', 'Client', utf8Encode(`Connected to ${url}`), true);
      };

      ws.onclose = (event) => {
        if (!mountedRef.current) return;
        setClientConnected(false);
        setClientConnecting(false);
        if (wsRef.current === ws) wsRef.current = null;
        appendLog(
          'system',
          'Client',
          utf8Encode(`Disconnected (code=${event.code}${event.reason ? `, ${event.reason}` : ''})`),
          true
        );
      };

      ws.onerror = () => {
        if (!mountedRef.current) return;
        setClientError(
          isZh ? '连接失败，请检查 URL 或目标服务状态' : 'Connection failed; check URL or server'
        );
        setClientConnecting(false);
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        if (event.data instanceof ArrayBuffer) {
          appendLog('receive', 'Server', new Uint8Array(event.data), false);
        } else {
          appendLog('receive', 'Server', utf8Encode(String(event.data)), true);
        }
      };
    } catch (err) {
      setClientConnecting(false);
      setClientError(err instanceof Error ? err.message : String(err));
    }
  };

  const disconnectClient = useCallback(() => {
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      try {
        ws.close(1000, 'User disconnected');
      } catch {
        // Ignore close errors
      }
    }
    if (mountedRef.current) {
      setClientConnected(false);
      setClientConnecting(false);
    }
  }, []);

  const sendClientPayload = useCallback(
    (payloadText: string, format: DataFormat, sourceLabel = 'Client'): boolean => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        setClientError(isZh ? '未连接到服务器' : 'Not connected to server');
        return false;
      }

      if (format === 'text') {
        try {
          ws.send(payloadText);
          appendLog('send', sourceLabel, utf8Encode(payloadText), true);
          setClientError('');
          return true;
        } catch (err) {
          setClientError(err instanceof Error ? err.message : String(err));
          return false;
        }
      }

      const bytes = hexToBytes(payloadText);
      if (!bytes) {
        setClientError(isZh ? 'HEX 数据格式错误' : 'Invalid HEX payload');
        return false;
      }
      try {
        ws.send(bytes);
        appendLog('send', sourceLabel, bytes, false);
        setClientError('');
        return true;
      } catch (err) {
        setClientError(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [appendLog, isZh]
  );

  const handleClientSend = () => {
    if (!clientSendText.trim()) return;
    sendClientPayload(clientSendText, clientSendFormat, 'Client');
  };

  // Auto heartbeat interval
  useEffect(() => {
    if (!heartbeatEnabled || !clientConnected) return;
    const ms = Math.max(200, heartbeatIntervalMs);
    const timer = window.setInterval(() => {
      if (!heartbeatPayload) return;
      const ok = sendClientPayload(heartbeatPayload, heartbeatFormat, 'Heartbeat');
      if (ok && mountedRef.current) {
        setHeartbeatCount((c) => c + 1);
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [
    clientConnected,
    heartbeatEnabled,
    heartbeatFormat,
    heartbeatIntervalMs,
    heartbeatPayload,
    sendClientPayload,
  ]);

  // --- Server Actions ---
  const refreshServerStatus = useCallback(async () => {
    if (!isDesktopRuntime()) return;
    try {
      const running = await invoke<boolean>('tu_ws_is_running');
      if (!mountedRef.current) return;
      setServerRunning(running);
      if (running) {
        const clients = await invoke<WsClientInfo[]>('tu_ws_get_clients');
        if (mountedRef.current) setServerClients(clients);
      } else {
        setServerClients([]);
      }
    } catch {
      // Ignore initial status query errors
    }
  }, []);

  const startServer = async () => {
    if (serverStarting || serverRunning) return;
    if (!desktopAvailable) {
      setServerError(
        isZh
          ? '内置 WebSocket 服务端需要运行在 Tauri 桌面环境中'
          : 'Built-in WebSocket server requires Tauri desktop runtime'
      );
      return;
    }
    if (serverPort < 1 || serverPort > 65535) {
      setServerError(isZh ? '端口范围必须在 1-65535 之间' : 'Port must be 1–65535');
      return;
    }

    setServerStarting(true);
    setServerError('');
    try {
      await invoke('tu_ws_start_server', { port: serverPort });
      if (!mountedRef.current) return;
      startedServerByMeRef.current = true;
      setServerRunning(true);
      setServerStarting(false);
    } catch (err) {
      if (!mountedRef.current) return;
      setServerStarting(false);
      setServerError(err instanceof Error ? err.message : String(err));
    }
  };

  const stopServer = async () => {
    if (!desktopAvailable) return;
    try {
      await invoke('tu_ws_stop_server');
      if (!mountedRef.current) return;
      startedServerByMeRef.current = false;
      setServerRunning(false);
      setServerClients([]);
      setTargetClientId(null);
      setServerError('');
    } catch (err) {
      if (mountedRef.current) {
        setServerError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const handleServerSend = async () => {
    if (!serverRunning || !serverSendText.trim()) return;
    let bytes: Uint8Array;
    let isText: boolean;

    if (serverSendFormat === 'text') {
      bytes = utf8Encode(serverSendText);
      isText = true;
    } else {
      const parsed = hexToBytes(serverSendText);
      if (!parsed) {
        setServerError(isZh ? 'HEX 数据格式错误' : 'Invalid HEX payload');
        return;
      }
      bytes = parsed;
      isText = false;
    }

    try {
      await invoke('tu_ws_send_message', {
        clientId: targetClientId,
        data: Array.from(bytes),
        isText,
      });
      const label =
        targetClientId === null
          ? isZh
            ? `广播 (${serverClients.length})`
            : `Broadcast (${serverClients.length})`
          : `#${targetClientId}`;
      appendLog('send', `Server → ${label}`, bytes, isText);
      setServerError('');
    } catch (err) {
      if (mountedRef.current) {
        setServerError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  // Lifecycle: listen for tu-ws-server-event + clean up on unmount
  useEffect(() => {
    mountedRef.current = true;
    void refreshServerStatus();

    let unlisten: UnlistenFn | null = null;
    if (isDesktopRuntime()) {
      void listen<WsServerEvent>('tu-ws-server-event', (event) => {
        if (!mountedRef.current) return;
        const p = event.payload;
        if (p.eventType === 'started') {
          setServerStarting(false);
          setServerRunning(true);
          appendLog('system', 'Server', utf8Encode(`Server listening on 0.0.0.0:${p.port}`), true);
        } else if (p.eventType === 'stopped') {
          setServerRunning(false);
          setServerStarting(false);
          setServerClients([]);
          setTargetClientId(null);
          startedServerByMeRef.current = false;
          appendLog('system', 'Server', utf8Encode('Server stopped'), true);
        } else if (p.eventType === 'error') {
          setServerStarting(false);
          setServerRunning(false);
          const msg = p.error || (isZh ? '服务端错误' : 'Server error');
          setServerError(msg);
          appendLog('system', 'Server', utf8Encode(`Error: ${msg}`), true);
        } else if (p.eventType === 'client-connected' && p.clientId !== null && p.clientId !== undefined) {
          const cid = p.clientId;
          const addr = p.clientAddr || '';
          setServerClients((prev) => [...prev.filter((c) => c.clientId !== cid), { clientId: cid, addr }]);
          appendLog('system', 'Server', utf8Encode(`Client #${cid} connected (${addr})`), true);
        } else if (p.eventType === 'client-disconnected' && p.clientId !== null && p.clientId !== undefined) {
          const cid = p.clientId;
          setServerClients((prev) => prev.filter((c) => c.clientId !== cid));
          setTargetClientId((prev) => (prev === cid ? null : prev));
          appendLog('system', 'Server', utf8Encode(`Client #${cid} disconnected`), true);
        } else if (p.eventType === 'message' && p.clientId !== null && p.clientId !== undefined) {
          const cid = p.clientId;
          const addr = p.clientAddr || '';
          const data = new Uint8Array(p.data || []);
          const isText = p.isText ?? false;
          appendLog('receive', `#${cid} (${addr})`, data, isText);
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
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Panel closed');
        } catch {
          // Ignore
        }
        wsRef.current = null;
      }
      if (startedServerByMeRef.current && serverRunningRef.current && isDesktopRuntime()) {
        invoke('tu_ws_stop_server').catch(() => {});
      }
      if (unlisten) {
        unlisten();
        unlisten = null;
      }
    };
  }, [appendLog, isZh, refreshServerStatus]);

  const handleCopyEntry = async (entry: LogEntry) => {
    const text = formatLogPayload(entry, logFormat);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(entry.id);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedId(null);
      }, 1500);
    } catch {
      // Ignore
    }
  };

  const activeError = mode === 'client' ? clientError : serverError;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Mode Switcher */}
          <div className="flex items-center rounded-md border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => setMode('client')}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 font-medium transition ${
                mode === 'client'
                  ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>{isZh ? '客户端 (Client)' : 'Client'}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('server')}
              className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 font-medium transition ${
                mode === 'server'
                  ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Server className="h-3.5 w-3.5" />
              <span>{isZh ? '服务端 (Server)' : 'Server'}</span>
            </button>
          </div>

          {mode === 'client' ? (
            <>
              <input
                type="text"
                value={clientUrl}
                disabled={clientConnected || clientConnecting}
                onChange={(e) => setClientUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !clientConnected) connectClient();
                }}
                placeholder="ws://127.0.0.1:8080"
                spellCheck={false}
                className="h-8 w-64 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] disabled:opacity-55"
              />
              <input
                type="text"
                value={clientProtocols}
                disabled={clientConnected || clientConnecting}
                onChange={(e) => setClientProtocols(e.target.value)}
                placeholder={isZh ? '子协议 (可选)' : 'Subprotocols (opt)'}
                spellCheck={false}
                className="h-8 w-36 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-55"
              />
              {!clientConnected ? (
                <button
                  type="button"
                  disabled={clientConnecting}
                  onClick={connectClient}
                  className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-55"
                >
                  <Plug className="h-3.5 w-3.5" />
                  <span>
                    {clientConnecting ? (isZh ? '连接中…' : 'Connecting…') : isZh ? '连接' : 'Connect'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={disconnectClient}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 text-[12px] font-medium text-[var(--status-error)]"
                >
                  <Unplug className="h-3.5 w-3.5" />
                  <span>{isZh ? '断开' : 'Disconnect'}</span>
                </button>
              )}
            </>
          ) : (
            <>
              <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                ws://0.0.0.0:
              </span>
              <input
                type="number"
                min={1}
                max={65535}
                value={serverPort}
                disabled={serverRunning || serverStarting}
                onChange={(e) => setServerPort(Number(e.target.value))}
                className="h-8 w-24 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 font-mono-tabular text-[12px] text-[var(--text-primary)] disabled:opacity-55"
              />
              {!serverRunning ? (
                <button
                  type="button"
                  disabled={serverStarting}
                  onClick={() => void startServer()}
                  className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-55"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>
                    {serverStarting
                      ? isZh
                        ? '启动中…'
                        : 'Starting…'
                      : isZh
                        ? '启动监听'
                        : 'Start Server'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void stopServer()}
                  className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 text-[12px] font-medium text-[var(--status-error)]"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>{isZh ? '停止监听' : 'Stop Server'}</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Status Indicator */}
        <div
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
            (mode === 'client' ? clientConnected : serverRunning)
              ? 'bg-[var(--status-connected-bg)] text-[var(--status-connected)]'
              : (mode === 'client' ? clientConnecting : serverStarting)
                ? 'bg-[var(--status-connecting-bg)] text-[var(--status-connecting)]'
                : 'bg-[var(--status-disconnected-bg)] text-[var(--status-disconnected)]'
          }`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              (mode === 'client' ? clientConnected : serverRunning)
                ? 'bg-[var(--status-connected)]'
                : (mode === 'client' ? clientConnecting : serverStarting)
                  ? 'eu-connecting-pulse bg-[var(--status-connecting)]'
                  : 'bg-[var(--status-disconnected)]'
            }`}
          />
          <span>
            {mode === 'client'
              ? clientConnected
                ? isZh
                  ? '已连接'
                  : 'Connected'
                : clientConnecting
                  ? isZh
                    ? '连接中…'
                    : 'Connecting…'
                  : isZh
                    ? '未连接'
                    : 'Disconnected'
              : serverRunning
                ? isZh
                  ? `监听中 :${serverPort} (${serverClients.length} 客户端)`
                  : `Listening :${serverPort} (${serverClients.length} clients)`
                : isZh
                  ? '未启动'
                  : 'Stopped'}
          </span>
        </div>
      </div>

      {/* Error Bar */}
      {activeError && (
        <div className="flex items-center justify-between gap-2 border-b border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-[12px] text-[var(--status-error)]">
          <div className="flex items-center gap-2 truncate">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{activeError}</span>
          </div>
          <button
            type="button"
            onClick={() => (mode === 'client' ? setClientError('') : setServerError(''))}
            className="text-[11px] underline"
          >
            {isZh ? '关闭' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* Main Split */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Left: Send & Heartbeat / Clients */}
        <section className="flex min-h-0 flex-col gap-3 overflow-y-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:border-r lg:border-b-0">
          {/* Server Clients List */}
          {mode === 'server' && (
            <div className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-2.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                <span className="flex items-center gap-1.5">
                  <Users className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
                  {isZh ? '在线客户端' : 'Connected Clients'} ({serverClients.length})
                </span>
                <span className="text-[10px] font-normal text-[var(--text-muted)]">
                  {targetClientId === null
                    ? isZh
                      ? '广播模式'
                      : 'Broadcast'
                    : `#${targetClientId}`}
                </span>
              </div>

              <div className="flex max-h-36 flex-col gap-1 overflow-y-auto">
                <button
                  type="button"
                  onClick={() => setTargetClientId(null)}
                  className={`flex items-center justify-between rounded px-2 py-1 text-left text-[11px] transition ${
                    targetClientId === null
                      ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span>{isZh ? '全部广播 (All Clients)' : 'Broadcast (All Clients)'}</span>
                  <span className="font-mono-tabular">{serverClients.length}</span>
                </button>

                {serverClients.map((client) => (
                  <button
                    key={client.clientId}
                    type="button"
                    onClick={() => setTargetClientId(client.clientId)}
                    className={`flex items-center justify-between rounded px-2 py-1 text-left font-mono-tabular text-[11px] transition ${
                      targetClientId === client.clientId
                        ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <span>#{client.clientId}</span>
                    <span className="truncate text-[var(--text-muted)]">{client.addr}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Send Payload Card */}
          <div className="flex flex-col gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                {isZh ? '发送数据' : 'Send Message'}
              </span>
              <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
                {(['text', 'hex'] as const).map((fmt) => {
                  const cur = mode === 'client' ? clientSendFormat : serverSendFormat;
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() =>
                        mode === 'client' ? setClientSendFormat(fmt) : setServerSendFormat(fmt)
                      }
                      className={`rounded px-2 py-0.5 uppercase ${
                        cur === fmt
                          ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {fmt}
                    </button>
                  );
                })}
              </div>
            </div>

            <textarea
              value={mode === 'client' ? clientSendText : serverSendText}
              onChange={(e) =>
                mode === 'client'
                  ? setClientSendText(e.target.value)
                  : setServerSendText(e.target.value)
              }
              rows={6}
              spellCheck={false}
              placeholder={
                (mode === 'client' ? clientSendFormat : serverSendFormat) === 'text'
                  ? isZh
                    ? '输入文本消息（Ctrl+Enter 快捷发送）…'
                    : 'Enter text payload (Ctrl+Enter to send)…'
                  : isZh
                    ? '输入 HEX 字节，如 48 65 6C 6C 6F'
                    : 'Enter HEX bytes, e.g. 48 65 6C 6C 6F'
              }
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  if (mode === 'client') handleClientSend();
                  else void handleServerSend();
                }
              }}
              className="w-full resize-y rounded border border-[var(--border-default)] bg-[var(--bg-input)] p-2 font-mono-tabular text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
            />

            <button
              type="button"
              disabled={
                mode === 'client'
                  ? !clientConnected || !clientSendText.trim()
                  : !serverRunning || !serverSendText.trim() || serverClients.length === 0
              }
              onClick={() => (mode === 'client' ? handleClientSend() : void handleServerSend())}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" />
              <span>
                {mode === 'client'
                  ? isZh
                    ? '发送消息'
                    : 'Send'
                  : targetClientId === null
                    ? isZh
                      ? `广播至 ${serverClients.length} 个客户端`
                      : `Broadcast (${serverClients.length})`
                    : isZh
                      ? `发送至 #${targetClientId}`
                      : `Send to #${targetClientId}`}
              </span>
            </button>
          </div>

          {/* Client Auto Heartbeat Card */}
          {mode === 'client' && (
            <div className="flex flex-col gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-2.5">
              <div className="flex items-center justify-between">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={heartbeatEnabled}
                    onChange={(e) => setHeartbeatEnabled(e.target.checked)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <HeartPulse
                    className={`h-3.5 w-3.5 ${
                      heartbeatEnabled && clientConnected
                        ? 'text-[var(--status-connected)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <span>{isZh ? '自动心跳保活' : 'Auto Heartbeat'}</span>
                </label>
                {heartbeatCount > 0 && (
                  <span className="rounded bg-[var(--accent-cyan-soft)] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[var(--accent-cyan)]">
                    #{heartbeatCount}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-[1fr_auto] gap-1.5">
                <input
                  type="number"
                  min={200}
                  max={600000}
                  step={500}
                  value={heartbeatIntervalMs}
                  onChange={(e) =>
                    setHeartbeatIntervalMs(Math.max(200, Number(e.target.value) || 5000))
                  }
                  className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 font-mono-tabular text-[11px] text-[var(--text-primary)]"
                  title={isZh ? '心跳间隔 (ms)' : 'Heartbeat interval (ms)'}
                />
                <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[10px]">
                  {(['text', 'hex'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setHeartbeatFormat(fmt)}
                      className={`rounded px-1.5 py-0.5 uppercase ${
                        heartbeatFormat === fmt
                          ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="text"
                value={heartbeatPayload}
                onChange={(e) => setHeartbeatPayload(e.target.value)}
                placeholder={heartbeatFormat === 'text' ? 'ping' : 'AA 55 00'}
                spellCheck={false}
                className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 font-mono-tabular text-[11px] text-[var(--text-primary)]"
              />
            </div>
          )}
        </section>

        {/* Right: Message Log */}
        <section className="flex min-h-0 flex-col bg-[var(--bg-terminal)]">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
            <div className="flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
              <span className="text-[12px] font-medium text-[var(--text-primary)]">
                {isZh ? '消息收发日志' : 'Message Log'}
              </span>
              <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
                {logEntries.length}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
                {(['text', 'hex'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setLogFormat(fmt)}
                    className={`rounded px-2 py-0.5 uppercase ${
                      logFormat === fmt
                        ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => {
                  setLogEntries([]);
                  stickToBottomRef.current = true;
                }}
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
              <div className="flex h-full flex-col items-center justify-center gap-2 text-[12px] text-[var(--text-muted)]">
                <Radio className="h-7 w-7 opacity-35" />
                <span>
                  {isZh
                    ? '连接服务端或启动本地监听后，收发消息将实时显示在此处'
                    : 'Connect as client or start server to view live WebSocket frames'}
                </span>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 font-mono-tabular text-[12px]">
                {logEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded border px-2.5 py-1.5 ${
                      entry.direction === 'system'
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-muted)]'
                        : entry.direction === 'send'
                          ? 'border-[var(--accent-primary-border)] bg-[var(--bg-surface)]'
                          : 'border-[var(--border-default)] bg-[var(--card-bg)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-[var(--text-muted)]">
                        {formatTimestamp(entry.timestamp)}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          entry.direction === 'send'
                            ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                            : entry.direction === 'receive'
                              ? 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]'
                              : 'bg-[var(--bg-hover)] text-[var(--text-muted)]'
                        }`}
                      >
                        {entry.direction === 'send'
                          ? '↑ TX'
                          : entry.direction === 'receive'
                            ? '↓ RX'
                            : 'SYS'}
                      </span>
                      <span className="text-[var(--text-secondary)]">{entry.source}</span>
                      {entry.direction !== 'system' && (
                        <>
                          <span className="text-[var(--text-muted)]">{entry.raw.length} B</span>
                          <span className="rounded bg-[var(--bg-hover)] px-1 text-[10px] text-[var(--text-muted)]">
                            {entry.isText ? 'TXT' : 'BIN'}
                          </span>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCopyEntry(entry)}
                        className="ml-auto rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        title={isZh ? '复制内容' : 'Copy payload'}
                      >
                        {copiedId === entry.id ? (
                          <Check className="h-3 w-3 text-[var(--status-connected)]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    </div>
                    <pre className="m-0 mt-1 overflow-x-auto whitespace-pre-wrap break-all text-[12px] text-[var(--text-primary)]">
                      {formatLogPayload(entry, logFormat)}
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

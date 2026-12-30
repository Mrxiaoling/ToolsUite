import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileUp,
  Lock,
  Repeat,
  Send,
  Square,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import type {
  FrameChecksumMode,
  QuickSendEol,
  QuickSendMode,
  SerialTxTaskKind,
  TcpPeerInfo,
} from '../types';
import { buildTxPayload, bytesToHex } from '../utils/checksum';

export interface ManualSendBarProps {
  connected: boolean;
  isServer: boolean;
  clients: TcpPeerInfo[];
  sendHistory: string[];
  activeTxTask: SerialTxTaskKind;
  onAcquireTxTask: (kind: Exclude<SerialTxTaskKind, null>) => boolean;
  onReleaseTxTask: (kind?: SerialTxTaskKind) => void;
  fileSendContent?: React.ReactNode;
  sendExpanded?: boolean;
  onToggleSendExpanded?: () => void;
  onTargetClientChange?: (clientId: string | null) => void;
  onSend: (
    bytes: Uint8Array,
    targetClientId: string | null,
    rawInput: string
  ) => Promise<void>;
}

const CHECKSUM_OPTIONS: Array<{
  value: FrameChecksumMode;
  labelKey:
    | 'serial.checksum.none'
    | 'serial.checksum.crc16ModbusLe'
    | 'serial.checksum.crc16ModbusBe'
    | 'serial.checksum.crc16CcittBe'
    | 'serial.checksum.crc32Le'
    | 'serial.checksum.crc32Be'
    | 'serial.checksum.checksum8'
    | 'serial.checksum.xor8';
}> = [
  { value: 'none', labelKey: 'serial.checksum.none' },
  { value: 'crc16_modbus_le', labelKey: 'serial.checksum.crc16ModbusLe' },
  { value: 'crc16_modbus_be', labelKey: 'serial.checksum.crc16ModbusBe' },
  { value: 'crc16_ccitt_be', labelKey: 'serial.checksum.crc16CcittBe' },
  { value: 'crc32_le', labelKey: 'serial.checksum.crc32Le' },
  { value: 'crc32_be', labelKey: 'serial.checksum.crc32Be' },
  { value: 'checksum8', labelKey: 'serial.checksum.checksum8' },
  { value: 'xor8', labelKey: 'serial.checksum.xor8' },
];

type SendPanelTab = 'manual' | 'file';

export const ManualSendBar: React.FC<ManualSendBarProps> = ({
  connected,
  isServer,
  clients,
  sendHistory,
  activeTxTask,
  onAcquireTxTask,
  onReleaseTxTask,
  fileSendContent,
  sendExpanded = true,
  onToggleSendExpanded,
  onTargetClientChange,
  onSend,
}) => {
  const t = useT();
  const [panelTab, setPanelTab] = useState<SendPanelTab>('manual');
  const [mode, setMode] = useState<QuickSendMode>('ascii');
  const [input, setInput] = useState('');
  const [eol, setEol] = useState<QuickSendEol>('cr_lf');
  const [checksumMode, setChecksumMode] = useState<FrameChecksumMode>('none');
  const [skipBytes, setSkipBytes] = useState(0);
  const [targetClientId, setTargetClientId] = useState<string>('');
  const [intervalMs, setIntervalMs] = useState('1000');
  const [cyclicActive, setCyclicActive] = useState(false);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);

  const cyclicTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const latestPayloadRef = useRef<{
    bytes: Uint8Array;
    error: string | null;
    target: string | null;
    raw: string;
  }>({ bytes: new Uint8Array(0), error: null, target: null, raw: '' });

  const built = useMemo(
    () => buildTxPayload(mode, input, eol, checksumMode, skipBytes),
    [mode, input, eol, checksumMode, skipBytes]
  );

  const target = isServer && targetClientId ? targetClientId : null;

  useEffect(() => {
    latestPayloadRef.current = {
      bytes: built.bytes,
      error: built.error,
      target,
      raw: input,
    };
  }, [built, target, input]);

  useEffect(() => {
    onTargetClientChange?.(target);
  }, [onTargetClientChange, target]);

  // Reset invalid target peer if peer disconnected
  useEffect(() => {
    if (targetClientId && !clients.some((c) => c.id === targetClientId)) {
      setTargetClientId('');
    }
  }, [clients, targetClientId]);

  // Stop cyclic send cleanly on disconnect
  useEffect(() => {
    if (!connected && cyclicActive) {
      setCyclicActive(false);
      onReleaseTxTask('cyclic');
    }
  }, [connected, cyclicActive, onReleaseTxTask]);

  useEffect(() => {
    if (!cyclicActive) {
      if (cyclicTimerRef.current) {
        clearInterval(cyclicTimerRef.current);
        cyclicTimerRef.current = null;
      }
      return;
    }

    const ms = Math.max(20, Number.parseInt(intervalMs.trim(), 10) || 1000);
    cyclicTimerRef.current = setInterval(() => {
      const curr = latestPayloadRef.current;
      if (!curr.error && curr.bytes.length > 0) {
        void onSend(curr.bytes, curr.target, curr.raw);
      }
    }, ms);

    return () => {
      if (cyclicTimerRef.current) {
        clearInterval(cyclicTimerRef.current);
        cyclicTimerRef.current = null;
      }
    };
  }, [cyclicActive, intervalMs, onSend]);

  // Release cyclic mutex on unmount
  useEffect(() => {
    return () => {
      onReleaseTxTask('cyclic');
    };
  }, [onReleaseTxTask]);

  const txBlockedByOther = activeTxTask !== null && activeTxTask !== 'cyclic';
  const taskLabel = (kind: Exclude<SerialTxTaskKind, null>): string => {
    switch (kind) {
      case 'cyclic':
        return t('serial.mutex.cyclic');
      case 'sequence':
        return t('serial.mutex.sequence');
      case 'file_send':
        return t('serial.mutex.fileSend');
      case 'script':
        return t('serial.mutex.script');
      case 'modbus':
        return t('serial.mutex.modbus');
    }
  };

  const handleToggleCyclic = () => {
    if (cyclicActive) {
      setCyclicActive(false);
      onReleaseTxTask('cyclic');
      return;
    }
    if (!connected || built.error || built.bytes.length === 0) return;
    if (!onAcquireTxTask('cyclic')) return;
    setCyclicActive(true);
  };

  const handleSendOnce = () => {
    if (!connected || built.error || built.bytes.length === 0 || activeTxTask !== null) {
      return;
    }
    void onSend(built.bytes, target, input);
    setHistoryIdx(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendOnce();
      return;
    }
    if (e.key === 'ArrowUp' && sendHistory.length > 0) {
      const nextIdx =
        historyIdx === -1 ? sendHistory.length - 1 : Math.max(0, historyIdx - 1);
      setHistoryIdx(nextIdx);
      setInput(sendHistory[nextIdx]);
      e.preventDefault();
    } else if (e.key === 'ArrowDown' && historyIdx !== -1) {
      const nextIdx = historyIdx + 1;
      if (nextIdx >= sendHistory.length) {
        setHistoryIdx(-1);
        setInput('');
      } else {
        setHistoryIdx(nextIdx);
        setInput(sendHistory[nextIdx]);
      }
      e.preventDefault();
    }
  };

  const previewHex =
    !built.error && built.bytes.length > 0 ? bytesToHex(built.bytes) : '';
  const showPreview = checksumMode !== 'none' && previewHex.length > 0;

  return (
    <div
      className="flex shrink-0 flex-col border-t"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Dual-tab header + mutex pill + collapse toggle */}
      <div
        className="flex h-7 items-center gap-2 border-b px-2 text-[11px] select-none"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: sendExpanded ? 'var(--border-subtle)' : 'transparent',
        }}
      >
        <div className="flex h-full items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              setPanelTab('manual');
              if (!sendExpanded) onToggleSendExpanded?.();
            }}
            className="flex h-full items-center gap-1 border-b-2 px-2 font-medium transition-colors"
            style={{
              borderColor:
                panelTab === 'manual' && sendExpanded
                  ? 'var(--accent-primary)'
                  : 'transparent',
              color:
                panelTab === 'manual' && sendExpanded
                  ? 'var(--accent-primary)'
                  : 'var(--text-secondary)',
            }}
          >
            <Send size={11} />
            <span>{t('serial.fileSend.tabManual')}</span>
          </button>

          {fileSendContent && (
            <button
              type="button"
              onClick={() => {
                setPanelTab('file');
                if (!sendExpanded) onToggleSendExpanded?.();
              }}
              className="flex h-full items-center gap-1 border-b-2 px-2 font-medium transition-colors"
              style={{
                borderColor:
                  panelTab === 'file' && sendExpanded
                    ? 'var(--accent-primary)'
                    : 'transparent',
                color:
                  panelTab === 'file' && sendExpanded
                    ? 'var(--accent-primary)'
                    : 'var(--text-secondary)',
              }}
            >
              <FileUp size={11} />
              <span>{t('serial.fileSend.tabFile')}</span>
            </button>
          )}
        </div>

        <div className="flex-1" />

        {activeTxTask && (
          <span
            className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
            style={{
              backgroundColor: 'var(--status-connecting-bg)',
              color: 'var(--status-connecting)',
            }}
            title={t('serial.mutex.stopFirst')}
          >
            <Lock size={10} />
            <span>{t('serial.mutex.busyBy', { task: taskLabel(activeTxTask) })}</span>
          </span>
        )}

        {onToggleSendExpanded && (
          <button
            type="button"
            onClick={onToggleSendExpanded}
            title={
              sendExpanded
                ? t('serial.fileSend.collapse')
                : t('serial.fileSend.expand')
            }
            className="flex h-5 w-5 items-center justify-center rounded hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-muted)' }}
          >
            {sendExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          </button>
        )}
      </div>

      {/* Collapsible Body */}
      {sendExpanded &&
        (panelTab === 'file' && fileSendContent ? (
          <div className="px-2.5 py-2">{fileSendContent}</div>
        ) : (
          <div className="flex flex-col gap-1.5 px-2.5 py-2">
            {/* Controls row */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] select-none">
              {/* HEX / ASCII toggle */}
              <div
                className="flex overflow-hidden rounded border"
                style={{ borderColor: 'var(--border-default)' }}
              >
                {(['ascii', 'hex'] as QuickSendMode[]).map((m) => {
                  const active = mode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className="px-2 py-0.5 font-medium transition-colors"
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--accent-primary)',
                              color: 'var(--text-inverse)',
                            }
                          : {
                              backgroundColor: 'var(--bg-input)',
                              color: 'var(--text-secondary)',
                            }
                      }
                    >
                      {m === 'hex'
                        ? t('serial.send.modeHex')
                        : t('serial.send.modeAscii')}
                    </button>
                  );
                })}
              </div>

              {/* EOL selector */}
              <label
                className="flex items-center gap-1"
                style={{ color: 'var(--text-muted)' }}
              >
                <span>{t('serial.send.eol')}</span>
                <select
                  value={eol}
                  onChange={(e) => setEol(e.target.value as QuickSendEol)}
                  className="h-6 rounded border px-1.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="none">{t('serial.send.eolNone')}</option>
                  <option value="cr_lf">{t('serial.send.eolCrLf')}</option>
                  <option value="lf">{t('serial.send.eolLf')}</option>
                  <option value="cr">{t('serial.send.eolCr')}</option>
                </select>
              </label>

              {/* Auto-append checksum selector */}
              <label
                className="flex items-center gap-1"
                style={{ color: 'var(--text-muted)' }}
              >
                <span>{t('serial.send.checksum')}</span>
                <select
                  value={checksumMode}
                  onChange={(e) =>
                    setChecksumMode(e.target.value as FrameChecksumMode)
                  }
                  className="h-6 rounded border px-1.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {CHECKSUM_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {t(opt.labelKey)}
                    </option>
                  ))}
                </select>
              </label>

              {/* Skip leading bytes (0-4B) */}
              {checksumMode !== 'none' && (
                <label
                  className="flex items-center gap-1"
                  style={{ color: 'var(--text-muted)' }}
                  title={t('serial.checksum.skipBytes')}
                >
                  <span>{t('serial.checksum.skipBytes')}</span>
                  <select
                    value={String(skipBytes)}
                    onChange={(e) => setSkipBytes(Number(e.target.value))}
                    className="font-mono-tabular h-6 rounded border px-1 text-[11px]"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-default)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {[0, 1, 2, 3, 4].map((n) => (
                      <option key={n} value={String(n)}>
                        {n}B
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {/* TCP Server target client selector */}
              {isServer && (
                <label
                  className="flex items-center gap-1"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>{t('serial.send.targetClient')}</span>
                  <select
                    value={targetClientId}
                    onChange={(e) => setTargetClientId(e.target.value)}
                    className="h-6 max-w-[160px] rounded border px-1.5 font-mono text-[11px]"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: 'var(--border-default)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value="">{t('serial.send.targetAll')}</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.addr}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className="flex-1" />

              {/* Cyclic send */}
              <div className="flex items-center gap-1">
                <span style={{ color: 'var(--text-muted)' }}>
                  {t('serial.send.cyclic')}
                </span>
                <input
                  type="number"
                  min={20}
                  step={100}
                  value={intervalMs}
                  onChange={(e) => setIntervalMs(e.target.value)}
                  aria-label={t('serial.send.cyclicInterval')}
                  disabled={cyclicActive}
                  className="font-mono-tabular h-6 w-16 rounded border px-1.5 text-[11px] disabled:opacity-55"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                />
                <span style={{ color: 'var(--text-muted)' }}>ms</span>
                <button
                  type="button"
                  disabled={
                    (!cyclicActive &&
                      (!connected ||
                        !!built.error ||
                        built.bytes.length === 0 ||
                        txBlockedByOther))
                  }
                  onClick={handleToggleCyclic}
                  className="flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors disabled:opacity-45"
                  style={
                    cyclicActive
                      ? {
                          backgroundColor: 'var(--status-error-bg)',
                          borderColor: 'var(--status-error)',
                          color: 'var(--status-error)',
                        }
                      : {
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }
                  }
                >
                  {cyclicActive ? (
                    <Square size={10} fill="currentColor" />
                  ) : (
                    <Repeat size={11} />
                  )}
                  <span>
                    {cyclicActive
                      ? t('serial.send.cyclicStop')
                      : t('serial.send.cyclicStart')}
                  </span>
                </button>
              </div>
            </div>

            {/* Input + Send button */}
            <div className="flex items-stretch gap-2">
              <textarea
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  connected
                    ? mode === 'hex'
                      ? t('serial.send.placeholderHex')
                      : t('serial.send.placeholderAscii')
                    : t('serial.send.notConnected')
                }
                className="font-mono-tabular min-h-[42px] flex-1 resize-none rounded border px-2.5 py-1.5 text-xs leading-relaxed"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: built.error
                    ? 'var(--status-error)'
                    : 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                onClick={handleSendOnce}
                disabled={
                  !connected ||
                  !!built.error ||
                  built.bytes.length === 0 ||
                  activeTxTask !== null
                }
                title={
                  activeTxTask !== null ? t('serial.mutex.stopFirst') : undefined
                }
                className="flex w-20 shrink-0 items-center justify-center gap-1.5 rounded text-xs font-medium transition-opacity disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--accent-primary)',
                  color: 'var(--text-inverse)',
                }}
              >
                <Send size={13} />
                <span>{t('serial.action.send')}</span>
              </button>
            </div>

            {/* Validation error or live wire payload checksum preview */}
            {(built.error || showPreview) && (
              <div className="flex items-center gap-2 text-[11px]">
                {built.error ? (
                  <span style={{ color: 'var(--status-error)' }}>
                    {t('serial.send.invalidHex')} ({built.error})
                  </span>
                ) : (
                  <span
                    className="font-mono-tabular truncate"
                    style={{ color: 'var(--accent-cyan)' }}
                    title={previewHex}
                  >
                    {t('serial.send.checksumPreview', { hex: previewHex })}
                  </span>
                )}
              </div>
            )}
          </div>
        ))}
    </div>
  );
};

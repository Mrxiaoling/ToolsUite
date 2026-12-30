import React, { useState } from 'react';
import {
  ChevronDown,
  Disc,
  Download,
  FolderOpen,
  PanelRight,
  Plug,
  PlugZap,
  RefreshCw,
  Settings2,
  SlidersHorizontal,
  Square,
  Users,
} from 'lucide-react';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import { useT } from '@/core/i18n';
import { formatBytes, getParentDir } from '@/tools/rtt/utils/format';
import type {
  SerialConnectionStatus,
  SerialDrawerTab,
  SerialPortInfo,
  SerialPreset,
  SerialRecordingStatus,
  SerialTransportConfig,
  TcpPeerInfo,
} from '../types';

export const BAUD_PRESETS = [
  9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1000000, 1500000,
  2000000, 3000000,
];

export interface ConnectionBarProps {
  status: SerialConnectionStatus;
  config: SerialTransportConfig;
  targetLabel: string;
  ports: SerialPortInfo[];
  portsLoading: boolean;
  presets: SerialPreset[];
  selectedPresetId: string;
  dtr: boolean;
  rts: boolean;
  isServer: boolean;
  clients: TcpPeerInfo[];
  recording: SerialRecordingStatus;
  busy: boolean;
  drawerOpen: boolean;
  drawerTab: SerialDrawerTab;
  onSelectPreset: (presetId: string) => void;
  onRefreshPorts: () => void;
  onQuickChangePort: (portName: string) => void;
  onQuickChangeBaud: (baudRate: number) => void;
  onToggleDtr: () => void;
  onToggleRts: () => void;
  onDisconnectClient: (clientId: string) => void;
  onOpenConfig: () => void;
  onToggleConnect: () => void;
  onToggleRecording: () => void;
  onOpenRecordingModal: () => void;
  onOpenExportModal: () => void;
  onToggleDrawer: (tab?: SerialDrawerTab) => void;
}

export const ConnectionBar: React.FC<ConnectionBarProps> = ({
  status,
  config,
  targetLabel,
  ports,
  portsLoading,
  presets,
  selectedPresetId,
  dtr,
  rts,
  isServer,
  clients,
  recording,
  busy,
  drawerOpen,
  drawerTab,
  onSelectPreset,
  onRefreshPorts,
  onQuickChangePort,
  onQuickChangeBaud,
  onToggleDtr,
  onToggleRts,
  onDisconnectClient,
  onOpenConfig,
  onToggleConnect,
  onToggleRecording,
  onOpenRecordingModal,
  onOpenExportModal,
  onToggleDrawer,
}) => {
  const t = useT();
  const [customBaudMode, setCustomBaudMode] = useState(false);
  const [customBaudText, setCustomBaudText] = useState('');
  const [showPeers, setShowPeers] = useState(false);

  const isLive = status === 'connected' || status === 'listening';
  const isConnecting = status === 'connecting' || status === 'reconnecting';
  const isUart = config.kind === 'uart';

  const statusColor = isLive
    ? 'var(--status-connected)'
    : isConnecting
      ? 'var(--status-connecting)'
      : status === 'error'
        ? 'var(--status-error)'
        : 'var(--status-disconnected)';

  const statusBg = isLive
    ? 'var(--status-connected-bg)'
    : isConnecting
      ? 'var(--status-connecting-bg)'
      : status === 'error'
        ? 'var(--status-error-bg)'
        : 'var(--status-disconnected-bg)';

  const statusText = t(`serial.status.${status}`);

  const handleRevealRecording = async () => {
    const filePath = recording.current_file_path;
    if (!filePath) return;
    try {
      await revealItemInDir(filePath);
    } catch {
      try {
        await openPath(getParentDir(filePath));
      } catch {
        // Ignore if opener fails
      }
    }
  };

  const kindBadge =
    config.kind === 'uart'
      ? 'UART'
      : config.kind === 'tcp_client'
        ? 'TCP'
        : config.kind === 'tcp_server'
          ? 'SRV'
          : config.kind === 'udp'
            ? 'UDP'
            : 'MOCK';

  const rtsFlowControlled = isUart && config.flow_control === 'hardware';

  const currentBaud = isUart ? config.baud_rate : 115200;
  const baudIsPreset = BAUD_PRESETS.includes(currentBaud);

  const applyCustomBaud = () => {
    const parsed = Number.parseInt(customBaudText.trim(), 10);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 12_000_000) {
      onQuickChangeBaud(parsed);
    }
    setCustomBaudMode(false);
  };

  return (
    <div
      className="relative flex flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5 select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Preset selector */}
      <div className="relative flex items-center">
        <select
          aria-label={t('serial.action.selectPreset')}
          value={selectedPresetId}
          onChange={(e) => onSelectPreset(e.target.value)}
          disabled={isLive || isConnecting}
          className="h-7 max-w-[148px] appearance-none rounded border pr-6 pl-2 text-xs transition-colors disabled:opacity-55"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-primary)',
          }}
        >
          <option value="">{t('serial.action.selectPreset')}</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <ChevronDown
          size={12}
          className="pointer-events-none absolute right-1.5"
          style={{ color: 'var(--text-muted)' }}
        />
      </div>

      {/* Quick UART port + baud controls OR target summary chip */}
      {isUart ? (
        <div className="flex items-center gap-1">
          <div className="relative flex items-center">
            <select
              aria-label={t('serial.config.port')}
              value={config.port_name}
              onChange={(e) => onQuickChangePort(e.target.value)}
              disabled={isLive || isConnecting}
              className="h-7 max-w-[155px] appearance-none rounded border pr-5 pl-2 font-mono text-xs disabled:opacity-55"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              {!config.port_name && (
                <option value="">{t('serial.config.selectPort')}</option>
              )}
              {config.port_name &&
                !ports.some((p) => p.port_name === config.port_name) && (
                  <option value={config.port_name}>{config.port_name}</option>
                )}
              {ports.map((p) => (
                <option
                  key={p.port_name}
                  value={p.port_name}
                  title={p.description ?? p.product ?? p.port_name}
                >
                  {p.port_name}
                  {p.product ? ` · ${p.product}` : ''}
                </option>
              ))}
            </select>
            <ChevronDown
              size={11}
              className="pointer-events-none absolute right-1.5"
              style={{ color: 'var(--text-muted)' }}
            />
          </div>

          <button
            type="button"
            onClick={onRefreshPorts}
            disabled={portsLoading || isLive || isConnecting}
            title={t('serial.action.refreshPorts')}
            className="flex h-7 w-7 items-center justify-center rounded border transition-colors hover:brightness-110 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            <RefreshCw size={12} className={portsLoading ? 'animate-spin' : ''} />
          </button>

          {customBaudMode ? (
            <input
              type="text"
              autoFocus
              value={customBaudText}
              onChange={(e) => setCustomBaudText(e.target.value)}
              onBlur={applyCustomBaud}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyCustomBaud();
                if (e.key === 'Escape') setCustomBaudMode(false);
              }}
              placeholder={t('serial.config.baudCustom')}
              className="font-mono-tabular h-7 w-24 rounded border px-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-focus)',
                color: 'var(--text-primary)',
              }}
            />
          ) : (
            <div className="relative flex items-center">
              <select
                aria-label={t('serial.config.baudRate')}
                value={baudIsPreset ? String(currentBaud) : '__custom__'}
                onChange={(e) => {
                  if (e.target.value === '__custom__') {
                    setCustomBaudText(String(currentBaud));
                    setCustomBaudMode(true);
                  } else {
                    onQuickChangeBaud(Number(e.target.value));
                  }
                }}
                disabled={isLive || isConnecting}
                className="font-mono-tabular h-7 appearance-none rounded border pr-5 pl-2 text-xs disabled:opacity-55"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                {!baudIsPreset && (
                  <option value="__custom__">{currentBaud}</option>
                )}
                {BAUD_PRESETS.map((b) => (
                  <option key={b} value={String(b)}>
                    {b}
                  </option>
                ))}
                <option value="__custom__">{t('serial.config.baudCustom')}…</option>
              </select>
              <ChevronDown
                size={11}
                className="pointer-events-none absolute right-1.5"
                style={{ color: 'var(--text-muted)' }}
              />
            </div>
          )}

          {/* DTR / RTS toggle pills */}
          <div className="flex items-center gap-0.5 pl-0.5">
            <button
              type="button"
              onClick={onToggleDtr}
              title={t('serial.config.dtr')}
              className="h-6 rounded border px-1.5 font-mono text-[10px] font-semibold transition-colors"
              style={
                dtr
                  ? {
                      backgroundColor: 'var(--status-connected-bg)',
                      borderColor: 'var(--status-connected)',
                      color: 'var(--status-connected)',
                    }
                  : {
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-default)',
                      color: 'var(--text-muted)',
                    }
              }
            >
              DTR
            </button>
            <button
              type="button"
              onClick={onToggleRts}
              disabled={rtsFlowControlled}
              title={
                rtsFlowControlled
                  ? t('serial.config.rtsFlowControlled')
                  : t('serial.config.rts')
              }
              className="h-6 rounded border px-1.5 font-mono text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-55"
              style={
                rtsFlowControlled
                  ? {
                      backgroundColor: 'var(--status-connecting-bg)',
                      borderColor: 'var(--status-connecting)',
                      color: 'var(--status-connecting)',
                    }
                  : rts
                    ? {
                        backgroundColor: 'var(--status-connected-bg)',
                        borderColor: 'var(--status-connected)',
                        color: 'var(--status-connected)',
                      }
                    : {
                        backgroundColor: 'var(--bg-panel)',
                        borderColor: 'var(--border-default)',
                        color: 'var(--text-muted)',
                      }
              }
            >
              {rtsFlowControlled ? t('serial.config.rtsFlowControlled') : 'RTS'}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpenConfig}
          title={t('serial.action.configure')}
          className="flex h-7 items-center gap-1.5 rounded border px-2 text-xs transition-colors hover:brightness-110"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-primary)',
          }}
        >
          <span
            className="rounded px-1 py-0.5 font-mono text-[10px] font-semibold tracking-wide"
            style={{
              backgroundColor: 'var(--accent-primary-soft)',
              color: 'var(--accent-primary)',
            }}
          >
            {kindBadge}
          </span>
          <span className="max-w-[200px] truncate font-medium">{targetLabel}</span>
        </button>
      )}

      {/* Config modal button */}
      <button
        type="button"
        onClick={onOpenConfig}
        title={t('serial.action.configure')}
        className="flex h-7 w-7 items-center justify-center rounded border transition-colors hover:brightness-110"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-default)',
          color: 'var(--text-secondary)',
        }}
      >
        <Settings2 size={13} />
      </button>

      {/* Primary Connect / Disconnect / Listen */}
      <button
        type="button"
        onClick={onToggleConnect}
        disabled={busy}
        className="flex h-7 items-center gap-1.5 rounded px-3 text-xs font-medium transition-opacity disabled:opacity-60"
        style={{
          backgroundColor:
            isLive || isConnecting ? 'var(--status-error)' : 'var(--accent-primary)',
          color: 'var(--text-inverse)',
        }}
      >
        {isLive || isConnecting ? <PlugZap size={13} /> : <Plug size={13} />}
        <span>
          {isLive || isConnecting
            ? t('serial.action.disconnect')
            : config.kind === 'tcp_server' || config.kind === 'udp'
              ? t('serial.action.listen')
              : t('serial.action.connect')}
        </span>
      </button>

      {/* Status pill */}
      <span
        className="flex h-6 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium"
        style={{
          backgroundColor: statusBg,
          color: statusColor,
        }}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${isConnecting ? 'eu-connecting-pulse' : ''}`}
          style={{ backgroundColor: statusColor }}
        />
        {statusText}
      </span>

      {/* TCP Server connected clients popover */}
      {isServer && isLive && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowPeers((v) => !v)}
            className="flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            <Users size={11} />
            <span>{t('serial.config.clientsCount', { count: clients.length })}</span>
          </button>
          {showPeers && (
            <div
              className="absolute top-7 left-0 z-40 w-64 rounded border p-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                boxShadow: 'var(--shadow-md)',
              }}
            >
              <div
                className="mb-1.5 font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('serial.tcp.peers', { count: clients.length })}
              </div>
              {clients.length === 0 ? (
                <div className="py-2 text-center" style={{ color: 'var(--text-muted)' }}>
                  {t('serial.tcp.noPeers')}
                </div>
              ) : (
                <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
                  {clients.map((peer) => (
                    <div
                      key={peer.id}
                      className="flex items-center justify-between gap-2 rounded px-1.5 py-1"
                      style={{ backgroundColor: 'var(--bg-panel)' }}
                    >
                      <span className="truncate font-mono text-[11px]">{peer.addr}</span>
                      <button
                        type="button"
                        onClick={() => onDisconnectClient(peer.id)}
                        title={t('serial.tcp.disconnectPeer')}
                        className="rounded px-1.5 py-0.5 text-[10px] hover:opacity-80"
                        style={{
                          backgroundColor: 'var(--status-error-bg)',
                          color: 'var(--status-error)',
                        }}
                      >
                        {t('serial.action.disconnect')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Spacer */}
      <div className="flex-1" />

      {/* Recording controls */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onToggleRecording}
          disabled={!isLive && !recording.is_recording}
          title={
            recording.current_file_path
              ? recording.current_file_path
              : t('serial.record.start')
          }
          className="flex h-7 items-center gap-1.5 rounded border px-2 text-xs font-medium transition-colors disabled:opacity-45"
          style={
            recording.is_recording
              ? {
                  backgroundColor: 'var(--status-recording-bg)',
                  borderColor: 'var(--status-recording-border)',
                  color: 'var(--status-recording)',
                }
              : {
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }
          }
        >
          {recording.is_recording ? (
            <>
              <span
                className="eu-recording-pulse h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--status-recording)' }}
              />
              <Square size={10} fill="currentColor" />
              <span>{t('serial.record.stop')}</span>
              <span className="font-mono-tabular ml-0.5 text-[10px] opacity-90">
                {formatBytes(recording.bytes_written)}
              </span>
            </>
          ) : (
            <>
              <Disc size={13} style={{ color: 'var(--status-recording)' }} />
              <span className="hidden sm:inline">{t('serial.record.start')}</span>
            </>
          )}
        </button>

        {recording.current_file_path && (
          <button
            type="button"
            onClick={handleRevealRecording}
            title={t('serial.record.revealFile')}
            className="flex h-7 w-7 items-center justify-center rounded border transition-colors hover:brightness-110"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            <FolderOpen size={13} />
          </button>
        )}

        <button
          type="button"
          onClick={onOpenRecordingModal}
          title={t('serial.record.settings')}
          className="flex h-7 w-7 items-center justify-center rounded border transition-colors hover:brightness-110"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <SlidersHorizontal size={13} />
        </button>
      </div>

      {/* Export snapshot */}
      <button
        type="button"
        onClick={onOpenExportModal}
        title={t('serial.export.title')}
        className="flex h-7 items-center gap-1 rounded border px-2 text-xs transition-colors hover:brightness-110"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-default)',
          color: 'var(--text-primary)',
        }}
      >
        <Download size={13} />
        <span className="hidden md:inline">{t('serial.action.export')}</span>
      </button>

      {/* Drawer toggle */}
      <button
        type="button"
        onClick={() => onToggleDrawer()}
        title={`${t('serial.drawer.toggle')} (${t(`serial.drawer.${drawerTab}`)})`}
        className="flex h-7 w-7 items-center justify-center rounded border transition-colors"
        style={
          drawerOpen
            ? {
                backgroundColor: 'var(--accent-primary-soft)',
                borderColor: 'var(--accent-primary-border)',
                color: 'var(--accent-primary)',
              }
            : {
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-secondary)',
              }
        }
      >
        <PanelRight size={14} />
      </button>
    </div>
  );
};

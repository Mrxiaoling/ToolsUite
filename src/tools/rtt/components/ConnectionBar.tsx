import React from 'react';
import {
  ChevronDown,
  Download,
  FolderOpen,
  Plug,
  PlugZap,
  Disc,
  Settings2,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { revealItemInDir, openPath } from '@tauri-apps/plugin-opener';
import { useT } from '@/core/i18n';
import type {
  RecordingStatus,
  RttConnectionStatus,
  RttPreset,
  RttTransportConfig,
  SessionStats,
} from '../types';
import { formatBytes, formatBytesPerSec, formatHexAddress, getParentDir } from '../utils/format';

export interface ConnectionBarProps {
  status: RttConnectionStatus;
  config: RttTransportConfig;
  targetLabel: string;
  controlBlockAddr: number | null;
  presets: RttPreset[];
  selectedPresetId: string;
  recording: RecordingStatus;
  stats: SessionStats;
  busy: boolean;
  onSelectPreset: (presetId: string) => void;
  onOpenConfig: () => void;
  onToggleConnect: () => void;
  onToggleRecording: () => void;
  onOpenRecordingModal: () => void;
  onOpenExportModal: () => void;
}

export const ConnectionBar: React.FC<ConnectionBarProps> = ({
  status,
  config,
  targetLabel,
  controlBlockAddr,
  presets,
  selectedPresetId,
  recording,
  stats,
  busy,
  onSelectPreset,
  onOpenConfig,
  onToggleConnect,
  onToggleRecording,
  onOpenRecordingModal,
  onOpenExportModal,
}) => {
  const t = useT();
  const isConnected = status === 'connected';
  const isConnecting = status === 'connecting' || status === 'reconnecting';

  const statusColor =
    status === 'connected'
      ? 'var(--status-connected)'
      : status === 'connecting' || status === 'reconnecting'
        ? 'var(--status-connecting)'
        : status === 'error'
          ? 'var(--status-error)'
          : 'var(--status-disconnected)';

  const statusBg =
    status === 'connected'
      ? 'var(--status-connected-bg)'
      : status === 'connecting' || status === 'reconnecting'
        ? 'var(--status-connecting-bg)'
        : status === 'error'
          ? 'var(--status-error-bg)'
          : 'var(--status-disconnected-bg)';

  const statusText = t(`rtt.status.${status}`);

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
    config.kind === 'probe_rs' ? 'PROBE' : config.kind === 'tcp' ? 'TCP' : 'MOCK';

  return (
    <div
      className="flex flex-wrap items-center gap-2 border-b px-2.5 py-1.5 select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Preset selector */}
      <div className="relative flex items-center">
        <select
          aria-label={t('rtt.action.preset')}
          value={selectedPresetId}
          onChange={(e) => onSelectPreset(e.target.value)}
          disabled={isConnected || isConnecting}
          className="h-7 max-w-[168px] appearance-none rounded border pr-6 pl-2 text-xs transition-colors disabled:opacity-55"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-primary)',
          }}
        >
          <option value="">{t('rtt.action.selectPreset')}</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <ChevronDown
          size={12}
          className="pointer-events-none absolute right-2"
          style={{ color: 'var(--text-muted)' }}
        />
      </div>

      {/* Target summary chip + config trigger */}
      <button
        type="button"
        onClick={onOpenConfig}
        title={t('rtt.action.configure')}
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
        {controlBlockAddr !== null && (
          <span
            className="hidden font-mono text-[10px] lg:inline"
            style={{ color: 'var(--text-muted)' }}
          >
            {t('rtt.stats.controlBlock')} {formatHexAddress(controlBlockAddr)}
          </span>
        )}
        <Settings2 size={13} style={{ color: 'var(--text-secondary)' }} />
      </button>

      {/* Primary Connect/Disconnect */}
      <button
        type="button"
        onClick={onToggleConnect}
        disabled={busy}
        className="flex h-7 items-center gap-1.5 rounded px-3 text-xs font-medium transition-opacity disabled:opacity-60"
        style={{
          backgroundColor:
            isConnected || isConnecting ? 'var(--status-error)' : 'var(--accent-primary)',
          color: 'var(--text-inverse)',
        }}
      >
        {isConnected || isConnecting ? <PlugZap size={13} /> : <Plug size={13} />}
        <span>
          {isConnected || isConnecting
            ? t('rtt.action.disconnect')
            : t('rtt.action.connect')}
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

      {/* Live Rx stats */}
      {(isConnected || stats.total_rx_bytes > 0) && (
        <div
          className="font-mono-tabular hidden items-center gap-2.5 text-[11px] xl:flex"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>
            {t('rtt.stats.rxRate')}{' '}
            <strong style={{ color: 'var(--text-secondary)' }}>
              {formatBytesPerSec(stats.rx_bytes_per_sec)}
            </strong>
          </span>
          <span>
            {t('rtt.stats.totalBytes')}{' '}
            <strong style={{ color: 'var(--text-secondary)' }}>
              {formatBytes(stats.total_rx_bytes)}
            </strong>
          </span>
          {stats.dropped_chunks > 0 && (
            <span style={{ color: 'var(--status-error)' }}>
              {t('rtt.stats.dropped')} {stats.dropped_chunks}
            </span>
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
          disabled={!isConnected && !recording.is_recording}
          title={
            recording.current_file_path
              ? t('rtt.record.currentFile', { path: recording.current_file_path })
              : t('rtt.record.start')
          }
          className="flex h-7 items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition-colors disabled:opacity-45"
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
              <span>{t('rtt.record.stop')}</span>
              <span className="font-mono-tabular ml-0.5 text-[10px] opacity-90">
                {formatBytes(recording.bytes_written)}
              </span>
            </>
          ) : (
            <>
              <Disc size={13} style={{ color: 'var(--status-recording)' }} />
              <span>{t('rtt.record.start')}</span>
            </>
          )}
        </button>

        {recording.current_file_path && (
          <button
            type="button"
            onClick={handleRevealRecording}
            title={t('rtt.record.revealFile')}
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
          title={t('rtt.record.settings')}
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
        title={t('rtt.export.title')}
        className="flex h-7 items-center gap-1 rounded border px-2 text-xs transition-colors hover:brightness-110"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-default)',
          color: 'var(--text-primary)',
        }}
      >
        <Download size={13} />
        <span className="hidden sm:inline">{t('rtt.export.button')}</span>
      </button>
    </div>
  );
};

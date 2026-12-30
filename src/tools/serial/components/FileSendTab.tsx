import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  FolderOpen,
  Square,
  StopCircle,
} from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { useT } from '@/core/i18n';
import {
  formatSerialError,
  serialStartFileSend,
  serialStopFileSend,
} from '../api';
import type {
  FileSendProgress,
  SerialTxTaskKind,
  TcpPeerInfo,
} from '../types';

export interface FileSendTabProps {
  sessionId: string;
  connected: boolean;
  isServer: boolean;
  clients: TcpPeerInfo[];
  progress: FileSendProgress | null;
  activeTxTask: SerialTxTaskKind;
  onAcquireTxTask: (kind: Exclude<SerialTxTaskKind, null>) => boolean;
  onReleaseTxTask: (kind?: SerialTxTaskKind) => void;
}

const CHUNK_SIZES = [64, 128, 256, 512, 1024, 2048, 4096];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatEta(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '--';
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}m ${sec}s`;
}

function basename(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts[parts.length - 1] || path;
}

function mutexLabelKey(
  task: Exclude<SerialTxTaskKind, null>
): Parameters<ReturnType<typeof useT>>[0] {
  switch (task) {
    case 'cyclic':
      return 'serial.mutex.cyclic';
    case 'sequence':
      return 'serial.mutex.sequence';
    case 'file_send':
      return 'serial.mutex.fileSend';
    case 'script':
      return 'serial.mutex.script';
    case 'modbus':
      return 'serial.mutex.modbus';
  }
}

export const FileSendTab: React.FC<FileSendTabProps> = ({
  sessionId,
  connected,
  isServer,
  clients,
  progress,
  activeTxTask,
  onAcquireTxTask,
  onReleaseTxTask,
}) => {
  const t = useT();
  const [filePath, setFilePath] = useState<string>('');
  const [chunkSize, setChunkSize] = useState<number>(256);
  const [intervalMs, setIntervalMs] = useState<number>(20);
  const [targetClientId, setTargetClientId] = useState<string>('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isRunning = progress?.state === 'running' || activeTxTask === 'file_send';
  const blockedByOther = activeTxTask !== null && activeTxTask !== 'file_send';

  const percent = useMemo(() => {
    if (!progress || progress.total_bytes === 0) return 0;
    return Math.min(100, Math.round((progress.bytes_sent / progress.total_bytes) * 100));
  }, [progress]);

  const handlePickFile = async () => {
    setError(null);
    try {
      const selected = await open({ multiple: false, directory: false });
      if (typeof selected === 'string' && selected) {
        setFilePath(selected);
      }
    } catch (err) {
      setError(formatSerialError(err));
    }
  };

  const handleStart = async () => {
    if (!connected || !filePath || blockedByOther) return;
    setError(null);

    if (!onAcquireTxTask('file_send')) {
      return;
    }

    const clampedInterval = Math.min(5000, Math.max(0, Math.round(intervalMs || 0)));
    setStarting(true);
    try {
      await serialStartFileSend({
        session_id: sessionId,
        file_path: filePath,
        chunk_size: chunkSize,
        interval_ms: clampedInterval,
        target_client_id: isServer && targetClientId ? targetClientId : null,
      });
    } catch (err) {
      onReleaseTxTask('file_send');
      setError(formatSerialError(err));
    } finally {
      setStarting(false);
    }
  };

  const handleStop = async () => {
    setError(null);
    try {
      await serialStopFileSend(sessionId);
    } catch (err) {
      setError(formatSerialError(err));
    }
  };

  return (
    <div className="flex flex-col gap-2 px-3 py-2 text-xs">
      {/* File picker row */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={isRunning}
          onClick={() => void handlePickFile()}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span>{t('serial.fileSend.pickFile')}</span>
        </button>

        <div
          title={filePath || undefined}
          className="font-mono-tabular min-w-0 flex-1 truncate rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-[11px]"
          style={{
            color: filePath ? 'var(--text-primary)' : 'var(--text-muted)',
          }}
        >
          {filePath ? basename(filePath) : t('serial.fileSend.noFile')}
        </div>
      </div>

      {/* Parameters + Start/Stop row */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
          <span>{t('serial.fileSend.chunkSize')}</span>
          <select
            disabled={isRunning}
            value={chunkSize}
            onChange={(e) => setChunkSize(Number.parseInt(e.target.value, 10) || 256)}
            className="font-mono-tabular h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
          >
            {CHUNK_SIZES.map((sz) => (
              <option key={sz} value={sz}>
                {sz} B
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
          <span>{t('serial.fileSend.intervalMs')}</span>
          <input
            type="number"
            min={0}
            max={5000}
            disabled={isRunning}
            value={intervalMs}
            onChange={(e) =>
              setIntervalMs(
                Math.min(5000, Math.max(0, Number.parseInt(e.target.value, 10) || 0))
              )
            }
            className="font-mono-tabular h-7 w-20 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] disabled:opacity-50"
          />
        </label>

        {isServer && (
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            <span>{t('serial.send.targetClient')}</span>
            <select
              disabled={isRunning}
              value={targetClientId}
              onChange={(e) => setTargetClientId(e.target.value)}
              className="h-7 max-w-[160px] rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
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

        <div className="ml-auto flex items-center gap-2">
          {isRunning ? (
            <button
              type="button"
              onClick={() => void handleStop()}
              className="inline-flex h-7 items-center gap-1.5 rounded bg-[var(--status-error)] px-3 text-xs font-medium text-[var(--text-inverse)] hover:brightness-110"
            >
              <Square className="h-3 w-3" />
              <span>{t('serial.fileSend.stop')}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!connected || !filePath || starting || blockedByOther}
              onClick={() => void handleStart()}
              className="inline-flex h-7 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>{t('serial.fileSend.start')}</span>
            </button>
          )}
        </div>
      </div>

      {blockedByOther && activeTxTask && (
        <div
          className="rounded px-2 py-1 text-[11px]"
          style={{
            backgroundColor: 'var(--status-connecting-bg)',
            color: 'var(--status-connecting)',
          }}
        >
          {t('serial.mutex.busyBy', { task: t(mutexLabelKey(activeTxTask)) })}
        </div>
      )}

      {error && (
        <div
          className="rounded px-2 py-1 text-[11px]"
          style={{
            backgroundColor: 'var(--status-error-bg)',
            color: 'var(--status-error)',
          }}
        >
          {error}
        </div>
      )}

      {/* Progress & terminal state */}
      {progress && (
        <div className="flex flex-col gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="truncate font-medium text-[var(--text-primary)]">
              {progress.file_name}
            </span>
            <span className="font-mono-tabular shrink-0 text-[var(--text-link)]">
              {percent}%
            </span>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-hover)]">
            <div
              className="h-full transition-all duration-150"
              style={{
                width: `${percent}%`,
                backgroundColor:
                  progress.state === 'error'
                    ? 'var(--status-error)'
                    : progress.state === 'completed'
                      ? 'var(--status-connected)'
                      : progress.state === 'stopped'
                        ? 'var(--status-connecting)'
                        : 'var(--accent-primary)',
              }}
            />
          </div>

          <div className="font-mono-tabular flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-[var(--text-muted)]">
            <span>
              {t('serial.fileSend.bytes', {
                sent: formatBytes(progress.bytes_sent),
                total: formatBytes(progress.total_bytes),
              })}
            </span>
            <span>
              {t('serial.fileSend.chunks', {
                sent: progress.chunks_sent,
                total: progress.total_chunks,
              })}
            </span>
            {progress.state === 'running' && (
              <span>{t('serial.fileSend.eta', { eta: formatEta(progress.eta_ms) })}</span>
            )}
          </div>

          {progress.state === 'completed' && (
            <div className="flex items-center gap-1 text-[11px] text-[var(--status-connected)]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{t('serial.fileSend.completed')}</span>
            </div>
          )}
          {progress.state === 'stopped' && (
            <div className="flex items-center gap-1 text-[11px] text-[var(--status-connecting)]">
              <StopCircle className="h-3.5 w-3.5" />
              <span>{t('serial.fileSend.stopped')}</span>
            </div>
          )}
          {progress.state === 'error' && (
            <div className="flex items-center gap-1 text-[11px] text-[var(--status-error)]">
              <AlertCircle className="h-3.5 w-3.5" />
              <span>{progress.error ?? t('common.error')}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

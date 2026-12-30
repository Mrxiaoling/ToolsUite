import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';
import { useT } from '@/core/i18n';
import { formatSerialError, serialExportFrames } from '../api';
import type {
  SerialExportFrame,
  SerialFrame,
  SerialRecordFormat,
} from '../types';

export interface SerialExportModalProps {
  open: boolean;
  onClose: () => void;
  frames: SerialFrame[];
  filteredFrames: SerialFrame[];
}

export const SerialExportModal: React.FC<SerialExportModalProps> = ({
  open: isOpen,
  onClose,
  frames,
  filteredFrames,
}) => {
  const t = useT();
  const [scope, setScope] = useState<'all' | 'filtered'>('all');
  const [format, setFormat] = useState<SerialRecordFormat>('plain_log');
  const [includeTimestamp, setIncludeTimestamp] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );

  if (!isOpen) return null;

  const targetFrames = scope === 'all' ? frames : filteredFrames;

  const handleExport = async () => {
    setFeedback(null);
    if (targetFrames.length === 0) {
      setFeedback({ kind: 'err', msg: t('serial.export.empty') });
      return;
    }

    const ext = format === 'jsonl' ? 'jsonl' : format === 'raw_bin' ? 'bin' : 'log';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const defaultPath = `serial_export_${stamp}.${ext}`;

    try {
      const path = await save({
        defaultPath,
        filters: [
          {
            name: ext.toUpperCase(),
            extensions: [ext],
          },
        ],
      });
      if (!path) return;

      setExporting(true);
      const payload: SerialExportFrame[] = targetFrames.map((f) => ({
        timestamp_ms: f.timestamp_ms,
        direction: f.direction,
        bytes: f.bytes,
        text: f.text,
        checksum_valid: f.checksum_valid,
        protocol_summary: f.protocol_summary,
      }));
      const result = await serialExportFrames(
        path,
        payload,
        format,
        includeTimestamp
      );
      setFeedback({
        kind: 'ok',
        msg: t('serial.export.success', {
          frames: result.frames_written,
          bytes: result.bytes_written,
        }),
      });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--bg-modal-backdrop)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex w-full max-w-md flex-col overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            {t('serial.export.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-3 p-4 text-xs">
          <div className="space-y-1.5">
            <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t('serial.export.scope')}
            </div>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="serial-export-scope"
                checked={scope === 'all'}
                onChange={() => setScope('all')}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-primary)' }}>
                {t('serial.export.scopeAll', { count: frames.length })}
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="serial-export-scope"
                checked={scope === 'filtered'}
                onChange={() => setScope('filtered')}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-primary)' }}>
                {t('serial.export.scopeFiltered', { count: filteredFrames.length })}
              </span>
            </label>
          </div>

          <div className="space-y-1">
            <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t('serial.export.format')}
            </label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as SerialRecordFormat)}
              className="h-8 w-full rounded border px-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="plain_log">{t('serial.record.formatPlainLog')}</option>
              <option value="jsonl">{t('serial.record.formatJsonl')}</option>
              <option value="raw_bin">{t('serial.record.formatRawBin')}</option>
            </select>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeTimestamp}
                onChange={(e) => setIncludeTimestamp(e.target.checked)}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                {t('serial.export.includeTimestamp')}
              </span>
            </label>
          </div>

          {feedback && (
            <div
              className="rounded px-3 py-1.5 text-xs"
              style={{
                backgroundColor:
                  feedback.kind === 'ok'
                    ? 'var(--status-connected-bg)'
                    : 'var(--status-error-bg)',
                color:
                  feedback.kind === 'ok'
                    ? 'var(--status-connected)'
                    : 'var(--status-error)',
              }}
            >
              {feedback.msg}
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 border-t px-4 py-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded border px-3 text-xs hover:brightness-110"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            {t('common.close')}
          </button>
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting || targetFrames.length === 0}
            className="flex h-8 items-center gap-1.5 rounded px-4 text-xs font-medium hover:brightness-110 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
            }}
          >
            <Download size={13} />
            {t('serial.export.saveAs')}
          </button>
        </div>
      </div>
    </div>
  );
};

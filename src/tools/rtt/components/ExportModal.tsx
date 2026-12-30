import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';
import { useT } from '@/core/i18n';
import type { ExportLogLine, LogFileFormat, LogLine } from '../types';
import { formatApiError, rttExportLogs } from '../api';

export interface ExportModalProps {
  open: boolean;
  channel: number;
  allLines: LogLine[];
  filteredLines: LogLine[];
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open: isOpen,
  channel,
  allLines,
  filteredLines,
  onClose,
}) => {
  const t = useT();
  const [scope, setScope] = useState<'all' | 'filtered'>('all');
  const [format, setFormat] = useState<LogFileFormat>('plain_log');
  const [includeTimestamp, setIncludeTimestamp] = useState(true);
  const [stripAnsi, setStripAnsi] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );

  if (!isOpen) return null;

  const targetLines = scope === 'all' ? allLines : filteredLines;

  const handleExport = async () => {
    setFeedback(null);
    if (targetLines.length === 0) {
      setFeedback({ kind: 'err', msg: t('rtt.export.empty') });
      return;
    }

    const ext = format === 'jsonl' ? 'jsonl' : format === 'txt' ? 'txt' : 'log';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const defaultPath = `rtt_export_ch${channel}_${stamp}.${ext}`;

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
      const payload: ExportLogLine[] = targetLines.map((line) => ({
        timestamp_ms: line.timestamp_ms,
        channel: line.channel,
        text: line.text,
      }));
      const result = await rttExportLogs(
        path,
        payload,
        format,
        includeTimestamp,
        stripAnsi
      );
      setFeedback({
        kind: 'ok',
        msg: t('rtt.export.success', {
          lines: result.lines_written,
          bytes: result.bytes_written,
        }),
      });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatApiError(err) });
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
            {t('rtt.export.title')}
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
              {t('rtt.export.scope')}
            </div>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="export-scope"
                checked={scope === 'all'}
                onChange={() => setScope('all')}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-primary)' }}>
                {t('rtt.export.scopeAll', { count: allLines.length })}
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="export-scope"
                checked={scope === 'filtered'}
                onChange={() => setScope('filtered')}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-primary)' }}>
                {t('rtt.export.scopeFiltered', { count: filteredLines.length })}
              </span>
            </label>
          </div>

          <div className="space-y-1">
            <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t('rtt.export.format')}
            </label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as LogFileFormat)}
              className="h-8 w-full rounded border px-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              <option value="plain_log">{t('rtt.record.formatPlainLog')}</option>
              <option value="txt">{t('rtt.record.formatTxt')}</option>
              <option value="jsonl">{t('rtt.record.formatJsonl')}</option>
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
                {t('rtt.export.includeTimestamp')}
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={stripAnsi}
                onChange={(e) => setStripAnsi(e.target.checked)}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                {t('rtt.export.stripAnsi')}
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
            disabled={exporting || targetLines.length === 0}
            className="flex h-8 items-center gap-1.5 rounded px-4 text-xs font-medium hover:brightness-110 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
            }}
          >
            <Download size={13} />
            {t('rtt.export.saveAs')}
          </button>
        </div>
      </div>
    </div>
  );
};

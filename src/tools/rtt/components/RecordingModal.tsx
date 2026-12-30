import React, { useEffect, useState } from 'react';
import { FolderOpen, X } from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { useT } from '@/core/i18n';
import type { LogFileFormat, RecordingConfig } from '../types';

export interface RecordingModalProps {
  open: boolean;
  config: RecordingConfig;
  defaultLogDir: string;
  onClose: () => void;
  onSave: (config: RecordingConfig) => void;
}

export const RecordingModal: React.FC<RecordingModalProps> = ({
  open: isOpen,
  config,
  defaultLogDir,
  onClose,
  onSave,
}) => {
  const t = useT();
  const [outputDir, setOutputDir] = useState(config.output_dir || defaultLogDir);
  const [filenamePrefix, setFilenamePrefix] = useState(config.filename_prefix ?? '');
  const [format, setFormat] = useState<LogFileFormat>(config.format);
  const [stripAnsi, setStripAnsi] = useState(config.strip_ansi);
  const [includeTimestamp, setIncludeTimestamp] = useState(config.include_timestamp);
  const [channelsText, setChannelsText] = useState(
    config.channels_filter?.join(', ') ?? ''
  );
  const [maxFileSizeMb, setMaxFileSizeMb] = useState(String(config.max_file_size_mb || 50));
  const [autoRecord, setAutoRecord] = useState(config.auto_record_on_connect);

  useEffect(() => {
    if (!isOpen) return;
    setOutputDir(config.output_dir || defaultLogDir);
    setFilenamePrefix(config.filename_prefix ?? '');
    setFormat(config.format);
    setStripAnsi(config.strip_ansi);
    setIncludeTimestamp(config.include_timestamp);
    setChannelsText(config.channels_filter?.join(', ') ?? '');
    setMaxFileSizeMb(String(config.max_file_size_mb || 50));
    setAutoRecord(config.auto_record_on_connect);
  }, [isOpen, config, defaultLogDir]);

  if (!isOpen) return null;

  const handlePickDir = async () => {
    try {
      const selected = await open({ directory: true, multiple: false });
      if (typeof selected === 'string') {
        setOutputDir(selected);
      }
    } catch {
      // Ignore canceled dialog
    }
  };

  const handleSubmit = () => {
    const channels = channelsText
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '')
      .map((s) => Number.parseInt(s, 10))
      .filter((n) => Number.isInteger(n) && n >= 0);

    onSave({
      output_dir: outputDir.trim() || defaultLogDir,
      filename_prefix: filenamePrefix.trim() || null,
      format,
      strip_ansi: stripAnsi,
      include_timestamp: includeTimestamp,
      channels_filter: channels.length > 0 ? channels : null,
      max_file_size_mb: Math.max(1, Number.parseInt(maxFileSizeMb, 10) || 50),
      auto_record_on_connect: autoRecord,
    });
    onClose();
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-input)',
    borderColor: 'var(--border-default)',
    color: 'var(--text-primary)',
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
        className="flex w-full max-w-lg flex-col overflow-hidden rounded-lg border"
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
            {t('rtt.record.title')}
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
          <div className="space-y-1">
            <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t('rtt.record.outputDir')}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                className="h-8 flex-1 rounded border px-2.5 font-mono text-xs"
                style={inputStyle}
              />
              <button
                type="button"
                onClick={() => void handlePickDir()}
                className="flex h-8 items-center gap-1 rounded border px-2.5 text-xs hover:brightness-110"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <FolderOpen size={13} />
                {t('rtt.record.pickDir')}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t('rtt.record.filenamePrefix')}
            </label>
            <input
              type="text"
              value={filenamePrefix}
              onChange={(e) => setFilenamePrefix(e.target.value)}
              placeholder={t('rtt.record.filenamePrefixPlaceholder')}
              className="h-8 w-full rounded border px-2.5 font-mono text-xs"
              style={inputStyle}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('rtt.record.format')}
              </label>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as LogFileFormat)}
                className="h-8 w-full rounded border px-2 text-xs"
                style={inputStyle}
              >
                <option value="plain_log">{t('rtt.record.formatPlainLog')}</option>
                <option value="txt">{t('rtt.record.formatTxt')}</option>
                <option value="jsonl">{t('rtt.record.formatJsonl')}</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t('rtt.record.maxFileSize')}
              </label>
              <input
                type="number"
                min={1}
                max={2048}
                value={maxFileSizeMb}
                onChange={(e) => setMaxFileSizeMb(e.target.value)}
                className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                style={inputStyle}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t('rtt.record.channelsFilter')}
            </label>
            <input
              type="text"
              value={channelsText}
              onChange={(e) => setChannelsText(e.target.value)}
              placeholder="0, 1"
              className="h-8 w-full rounded border px-2.5 font-mono text-xs"
              style={inputStyle}
            />
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {t('rtt.record.channelsFilterHint')}
            </p>
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={stripAnsi}
                onChange={(e) => setStripAnsi(e.target.checked)}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                {t('rtt.record.stripAnsi')}
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={includeTimestamp}
                onChange={(e) => setIncludeTimestamp(e.target.checked)}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                {t('rtt.record.includeTimestamp')}
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={autoRecord}
                onChange={(e) => setAutoRecord(e.target.checked)}
                className="accent-blue-500"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                {t('rtt.record.autoRecord')}
              </span>
            </label>
          </div>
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
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="h-8 rounded px-4 text-xs font-medium hover:brightness-110"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
            }}
          >
            {t('rtt.record.saveAndApply')}
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, FileCode2, X } from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';
import { useT } from '@/core/i18n';
import { binExportCArray, formatApiError } from '../api';
import type { ExportCArrayResult } from '../types';
import { formatBytes, formatHexAddr, formatHexValue } from '../utils/format';

export interface ExportCModalProps {
  open: boolean;
  onClose: () => void;
  filePath: string;
  fileSize: number;
  fillByte?: number;
  selection: { start: number; end: number } | null;
}

function defaultVarNameFromPath(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  const name = parts[parts.length - 1] || 'firmware';
  const stem = name.replace(/\.[^.]+$/, '');
  const sanitized = stem.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^(\d)/, '_$1');
  return sanitized || 'firmware_data';
}

export const ExportCModal: React.FC<ExportCModalProps> = ({
  open: isOpen,
  onClose,
  filePath,
  fileSize,
  fillByte,
  selection,
}) => {
  const t = useT();
  const hasSelection =
    selection !== null && selection.end >= selection.start && selection.start >= 0;

  const [scope, setScope] = useState<'all' | 'selection'>(
    hasSelection ? 'selection' : 'all'
  );
  const [varName, setVarName] = useState(() => defaultVarNameFromPath(filePath));
  const [isConst, setIsConst] = useState(true);
  const [isStatic, setIsStatic] = useState(false);
  const [useProgmem, setUseProgmem] = useState(false);
  const [alignBytes, setAlignBytes] = useState<number>(4);
  const [bytesPerLine, setBytesPerLine] = useState<number>(16);
  const [includeHeaderGuard, setIncludeHeaderGuard] = useState(true);
  const [includeCrc32, setIncludeCrc32] = useState(true);

  const [previewResult, setPreviewResult] = useState<ExportCArrayResult | null>(null);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const reqSeqRef = useRef(0);

  // Reset scope & default variable name whenever modal opens for a new file/selection
  useEffect(() => {
    if (!isOpen) return;
    setScope(hasSelection ? 'selection' : 'all');
    setVarName(defaultVarNameFromPath(filePath));
    setFeedback(null);
    setCopied(false);
  }, [isOpen, filePath, hasSelection]);

  const effectiveOffset =
    scope === 'selection' && selection ? selection.start : 0;
  const effectiveLength =
    scope === 'selection' && selection ? selection.end - selection.start + 1 : null;

  const buildRequest = useCallback(
    (outputPath: string | null) => ({
      path: filePath,
      offset: effectiveOffset,
      length: effectiveLength,
      var_name: varName.trim() || 'firmware_data',
      is_const: isConst,
      is_static: isStatic,
      use_progmem: useProgmem,
      align_bytes: alignBytes,
      bytes_per_line: bytesPerLine,
      include_header_guard: includeHeaderGuard,
      include_crc32: includeCrc32,
      output_path: outputPath,
      fill_byte: fillByte ?? null,
    }),
    [
      filePath,
      effectiveOffset,
      effectiveLength,
      varName,
      isConst,
      isStatic,
      useProgmem,
      alignBytes,
      bytesPerLine,
      includeHeaderGuard,
      includeCrc32,
      fillByte,
    ]
  );

  // Debounced live preview
  useEffect(() => {
    if (!isOpen || !filePath) return;
    const timer = window.setTimeout(async () => {
      const seq = ++reqSeqRef.current;
      setGenerating(true);
      setFeedback((prev) => (prev?.kind === 'ok' ? prev : null));
      try {
        const res = await binExportCArray(buildRequest(null));
        if (seq === reqSeqRef.current) {
          setPreviewResult(res);
        }
      } catch (err) {
        if (seq === reqSeqRef.current) {
          setPreviewResult(null);
          setFeedback({ kind: 'err', msg: formatApiError(err) });
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setGenerating(false);
        }
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [isOpen, filePath, buildRequest]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!previewResult?.preview) return;
    try {
      await navigator.clipboard.writeText(previewResult.preview);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleSave = async () => {
    setFeedback(null);
    const defaultExt = includeHeaderGuard ? 'h' : 'c';
    const defaultName = `${varName.trim() || 'firmware_data'}.${defaultExt}`;
    try {
      const outputPath = await save({
        defaultPath: defaultName,
        filters: [
          { name: 'C Header', extensions: ['h'] },
          { name: 'C Source', extensions: ['c'] },
        ],
      });
      if (!outputPath) return;
      setSaving(true);
      const res = await binExportCArray(buildRequest(outputPath));
      setPreviewResult(res);
      setFeedback({
        kind: 'ok',
        msg: t('bin.exportC.saved', { path: res.output_path ?? outputPath }),
      });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatApiError(err) });
    } finally {
      setSaving(false);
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
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <FileCode2 size={16} style={{ color: 'var(--accent-primary)' }} />
            <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {t('bin.exportC.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
          {/* Scope toggle */}
          <div className="space-y-1.5">
            <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t('bin.exportC.scope')}
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="export-c-scope"
                  checked={scope === 'all'}
                  onChange={() => setScope('all')}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-primary)' }}>
                  {t('bin.exportC.scopeAll', { size: formatBytes(fileSize) })}
                </span>
              </label>

              {hasSelection && selection && (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="radio"
                    name="export-c-scope"
                    checked={scope === 'selection'}
                    onChange={() => setScope('selection')}
                    className="accent-blue-500"
                  />
                  <span style={{ color: 'var(--text-primary)' }}>
                    {t('bin.exportC.scopeSelection', {
                      start: formatHexAddr(selection.start),
                      end: formatHexAddr(selection.end),
                      size: formatBytes(selection.end - selection.start + 1),
                    })}
                  </span>
                </label>
              )}
            </div>
          </div>

          {/* Options grid */}
          <div
            className="grid grid-cols-1 gap-3 rounded-md border p-3 sm:grid-cols-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="space-y-1">
              <label
                className="block text-[11px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.exportC.varName')}
              </label>
              <input
                type="text"
                value={varName}
                onChange={(e) => setVarName(e.target.value)}
                className="font-mono h-7 w-full rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            <div className="space-y-1">
              <label
                className="block text-[11px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.exportC.alignBytes')}
              </label>
              <select
                value={alignBytes}
                onChange={(e) => setAlignBytes(Number.parseInt(e.target.value, 10) || 0)}
                className="h-7 w-full rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value={0}>{t('bin.exportC.alignNone')}</option>
                <option value={4}>4 B</option>
                <option value={8}>8 B</option>
                <option value={16}>16 B</option>
              </select>
            </div>

            <div className="space-y-1">
              <label
                className="block text-[11px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.exportC.bytesPerLine')}
              </label>
              <select
                value={bytesPerLine}
                onChange={(e) => setBytesPerLine(Number.parseInt(e.target.value, 10) || 16)}
                className="font-mono-tabular h-7 w-full rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value={8}>8</option>
                <option value={12}>12</option>
                <option value={16}>16</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:col-span-3">
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={isConst}
                  onChange={(e) => setIsConst(e.target.checked)}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-primary)' }}>
                  {t('bin.exportC.isConst')}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={isStatic}
                  onChange={(e) => setIsStatic(e.target.checked)}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-primary)' }}>
                  {t('bin.exportC.isStatic')}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={useProgmem}
                  onChange={(e) => setUseProgmem(e.target.checked)}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-primary)' }}>
                  {t('bin.exportC.useProgmem')}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={includeHeaderGuard}
                  onChange={(e) => setIncludeHeaderGuard(e.target.checked)}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-primary)' }}>
                  {t('bin.exportC.includeHeaderGuard')}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={includeCrc32}
                  onChange={(e) => setIncludeCrc32(e.target.checked)}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-primary)' }}>
                  {t('bin.exportC.includeCrc32')}
                </span>
              </label>
            </div>
          </div>

          {/* Feedback banner */}
          {feedback && (
            <div
              className="flex items-start gap-2 rounded border px-3 py-1.5 text-xs"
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
              {feedback.kind === 'err' && <AlertTriangle size={13} className="mt-0.5 shrink-0" />}
              <span className="break-all">{feedback.msg}</span>
            </div>
          )}

          {/* Live C preview */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span
                className="font-mono-tabular text-[11px] font-medium"
                style={{ color: 'var(--text-secondary)' }}
              >
                {generating
                  ? t('bin.exportC.generating')
                  : previewResult
                    ? t('bin.exportC.preview', {
                        bytes: previewResult.byte_count.toLocaleString(),
                        crc: formatHexValue(previewResult.crc32, 8),
                      })
                    : t('bin.exportC.title')}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                disabled={!previewResult?.preview}
                className="flex h-6 items-center gap-1 rounded border px-2 text-[11px] hover:brightness-110 disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-secondary)',
                }}
              >
                {copied ? <Check size={11} /> : <Copy size={11} />}
                {copied ? t('common.copied') : t('bin.exportC.copyCode')}
              </button>
            </div>
            <pre
              className="font-mono max-h-[300px] overflow-auto rounded-md border p-3 text-[11px] leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-terminal)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              {previewResult?.preview || (generating ? t('bin.exportC.generating') : '')}
            </pre>
          </div>
        </div>

        {/* Footer */}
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
            onClick={() => void handleCopy()}
            disabled={!previewResult?.preview}
            className="flex h-8 items-center gap-1.5 rounded border px-3 text-xs font-medium hover:brightness-110 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
            }}
          >
            {copied ? <Check size={13} /> : <Copy size={13} />}
            {copied ? t('common.copied') : t('bin.exportC.copyCode')}
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || !filePath}
            className="flex h-8 items-center gap-1.5 rounded px-4 text-xs font-medium hover:brightness-110 disabled:opacity-45"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
            }}
          >
            <Download size={13} />
            {t('bin.exportC.saveFile')}
          </button>
        </div>
      </div>
    </div>
  );
};

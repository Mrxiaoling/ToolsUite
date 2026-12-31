import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  Clock,
  Copy,
  History,
  Trash2,
  X,
} from 'lucide-react';
import { useI18nStore } from '@/core/i18n';
import {
  clearHexHistory,
  convertHexValue,
  createHexHistoryEntry,
  isDesktopRuntime,
  loadHexHistory,
  removeHexHistory,
  saveHexHistory,
  type HexDataFormat,
  type HexHistoryEntry,
  type HexOutputStyle,
} from '../logic';

export interface HexToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

const FORMAT_OPTIONS: Array<{ label: string; value: HexDataFormat }> = [
  { label: 'UTF-8', value: 'utf8' },
  { label: 'UTF-16 LE', value: 'utf16le' },
  { label: 'UTF-16 BE', value: 'utf16be' },
  { label: 'GBK', value: 'gbk' },
  { label: 'HEX', value: 'hex' },
  { label: 'Base64', value: 'base64' },
  { label: 'Base32', value: 'base32' },
];

export const HexToolPanel: React.FC<HexToolPanelProps> = () => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === 'zh-CN';

  const [leftInput, setLeftInput] = useState('Hello EmbeddedUtils!');
  const [rightInput, setRightInput] = useState('');
  const [leftFormat, setLeftFormat] = useState<HexDataFormat>('utf8');
  const [rightFormat, setRightFormat] = useState<HexDataFormat>('hex');
  const [hexStyle, setHexStyle] = useState<HexOutputStyle>('space');
  const [activeSide, setActiveSide] = useState<'left' | 'right'>('left');
  const [fontSize, setFontSize] = useState(13);
  const [showHistory, setShowHistory] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<HexHistoryEntry[]>(() => loadHexHistory());
  const [leftError, setLeftError] = useState('');
  const [rightError, setRightError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [copiedSide, setCopiedSide] = useState<'left' | 'right' | null>(null);

  const requestIdRef = useRef(0);
  const lastSavedKeyRef = useRef('');
  const statusTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const desktopAvailable = useMemo(() => isDesktopRuntime(), []);

  const showHexStyle = useMemo(
    () => (activeSide === 'left' ? rightFormat : leftFormat) === 'hex',
    [activeSide, leftFormat, rightFormat]
  );

  const hexStyleOptions = useMemo<Array<{ label: string; value: HexOutputStyle }>>(
    () => [
      { label: isZh ? '无间隔 (Compact)' : 'Compact', value: 'compact' },
      { label: isZh ? '空格分隔 (Space)' : 'Space', value: 'space' },
      { label: isZh ? 'C++ 数组 ({ 0x.. })' : 'C++ Array', value: 'cpp' },
    ],
    [isZh]
  );

  const setStatus = useCallback((message: string) => {
    setStatusMessage(message);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage('');
      statusTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const saveHistorySnapshot = useCallback((source: string, format: HexDataFormat) => {
    const trimmed = source.trim();
    const key = `${format}:${source}`;
    if (!trimmed || key === lastSavedKeyRef.current) return;
    setHistoryEntries(saveHexHistory(createHexHistoryEntry(source, format)));
    lastSavedKeyRef.current = key;
  }, []);

  const runConversion = useCallback(
    async (
      direction: 'leftToRight' | 'rightToLeft',
      sourceValue: string,
      srcFmt: HexDataFormat,
      dstFmt: HexDataFormat,
      style: HexOutputStyle,
      recordHistory: boolean
    ) => {
      const reqId = ++requestIdRef.current;

      if (!sourceValue) {
        if (direction === 'leftToRight') {
          setRightInput('');
        } else {
          setLeftInput('');
        }
        setLeftError('');
        setRightError('');
        return;
      }

      const result = await convertHexValue(sourceValue, srcFmt, dstFmt, { hexStyle: style });
      if (reqId !== requestIdRef.current) return;

      if (!result.ok) {
        const errText =
          result.error ??
          (isZh ? '输入内容与当前格式不匹配' : 'Input does not match selected format');
        if (direction === 'leftToRight') {
          setLeftError(errText);
          setRightError('');
          setRightInput('');
        } else {
          setRightError(errText);
          setLeftError('');
          setLeftInput('');
        }
        return;
      }

      setLeftError('');
      setRightError('');
      if (direction === 'leftToRight') {
        setRightInput(result.data ?? '');
      } else {
        setLeftInput(result.data ?? '');
      }

      if (recordHistory) {
        saveHistorySnapshot(sourceValue, srcFmt);
      }
    },
    [isZh, saveHistorySnapshot]
  );

  // Sync whenever format or hex style changes
  useEffect(() => {
    if (activeSide === 'left') {
      void runConversion('leftToRight', leftInput, leftFormat, rightFormat, hexStyle, false);
    } else {
      void runConversion('rightToLeft', rightInput, rightFormat, leftFormat, hexStyle, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftFormat, rightFormat, hexStyle]);

  const handleLeftChange = (val: string) => {
    setActiveSide('left');
    setLeftInput(val);
    void runConversion('leftToRight', val, leftFormat, rightFormat, hexStyle, true);
  };

  const handleRightChange = (val: string) => {
    setActiveSide('right');
    setRightInput(val);
    void runConversion('rightToLeft', val, rightFormat, leftFormat, hexStyle, true);
  };

  const handleSwap = () => {
    const nextLeftFmt = rightFormat;
    const nextRightFmt = leftFormat;
    const nextLeftVal = rightInput;
    const nextRightVal = leftInput;
    setLeftFormat(nextLeftFmt);
    setRightFormat(nextRightFmt);
    setLeftInput(nextLeftVal);
    setRightInput(nextRightVal);
    setActiveSide('left');
    setLeftError('');
    setRightError('');
    setStatus(isZh ? '已互换源格式与目标格式' : 'Swapped source and target');
  };

  const handleClear = () => {
    requestIdRef.current += 1;
    setLeftInput('');
    setRightInput('');
    setLeftError('');
    setRightError('');
    lastSavedKeyRef.current = '';
    setStatus(isZh ? '已清空两侧内容' : 'Cleared both editors');
  };

  const handleCopy = async (side: 'left' | 'right', value: string) => {
    if (!value) {
      setStatus(isZh ? '没有可复制的内容' : 'Nothing to copy');
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopiedSide(side);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedSide(null), 1500);
      setStatus(isZh ? '已复制到剪贴板' : 'Copied to clipboard');
    } catch {
      setStatus(isZh ? '复制失败' : 'Copy failed');
    }
  };

  const handleRestoreHistory = (entry: HexHistoryEntry) => {
    setLeftInput(entry.raw);
    setLeftFormat(entry.format);
    setActiveSide('left');
    void runConversion('leftToRight', entry.raw, entry.format, rightFormat, hexStyle, false);
    setStatus(isZh ? '已恢复历史记录' : 'Restored history entry');
  };

  const handleDeleteHistory = (id: string) => {
    setHistoryEntries(removeHexHistory(id));
  };

  const handleClearHistory = () => {
    setHistoryEntries(clearHexHistory());
    setStatus(isZh ? '历史记录已清空' : 'History cleared');
  };

  const leftBytes = useMemo(() => new TextEncoder().encode(leftInput).length, [leftInput]);
  const rightBytes = useMemo(() => new TextEncoder().encode(rightInput).length, [rightInput]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] font-semibold tracking-wide text-[var(--text-primary)]">
            {isZh ? 'HEX / 编码双向转换' : 'HEX & Encoding Converter'}
          </span>
          <span className="rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[var(--text-muted)]">
            {desktopAvailable
              ? isZh
                ? 'Rust + TS 引擎'
                : 'Rust + TS Engine'
              : isZh
                ? 'TS 引擎'
                : 'TS Engine'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* HEX output style */}
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            <span>{isZh ? 'HEX 风格' : 'HEX Style'}</span>
            <select
              value={hexStyle}
              disabled={!showHexStyle}
              onChange={(e) => setHexStyle(e.target.value as HexOutputStyle)}
              className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)] disabled:opacity-45"
            >
              {hexStyleOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {/* Font size */}
          <select
            aria-label={isZh ? '字体大小' : 'Font size'}
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[12px] text-[var(--text-primary)]"
          >
            <option value={12}>12px</option>
            <option value={13}>13px</option>
            <option value={14}>14px</option>
            <option value={16}>16px</option>
          </select>

          {/* Swap button */}
          <button
            type="button"
            onClick={handleSwap}
            title={isZh ? '互换左右格式与内容' : 'Swap left and right'}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2.5 text-[12px] text-[var(--text-primary)] transition hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            <span>{isZh ? '互换' : 'Swap'}</span>
          </button>

          {/* History toggle */}
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[12px] transition ${
              showHistory
                ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>
              {isZh ? '历史' : 'History'} ({historyEntries.length})
            </span>
          </button>

          {/* Clear */}
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[12px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{isZh ? '清空' : 'Clear'}</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Optional History Sidebar */}
        {showHistory && (
          <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)]">
                <Clock className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
                <span>{isZh ? '转换历史' : 'History'}</span>
              </div>
              <div className="flex items-center gap-1">
                {historyEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                  >
                    {isZh ? '清空' : 'Clear'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  aria-label={isZh ? '关闭历史' : 'Close history'}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {historyEntries.length === 0 ? (
                <div className="flex h-36 flex-col items-center justify-center gap-1.5 text-center text-[12px] text-[var(--text-muted)]">
                  <History className="h-5 w-5 opacity-50" />
                  <span>{isZh ? '暂无转换历史' : 'No history yet'}</span>
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {historyEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="group flex items-start gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--card-bg)] p-2 transition hover:border-[var(--border-strong)] hover:bg-[var(--card-hover-bg)]"
                    >
                      <button
                        type="button"
                        onClick={() => handleRestoreHistory(entry)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="mb-1 flex items-center gap-1.5">
                          <span className="rounded bg-[var(--accent-primary-soft)] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-[var(--accent-primary)] uppercase">
                            {entry.format}
                          </span>
                          <span className="truncate text-[10px] text-[var(--text-muted)]">
                            {new Date(entry.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="truncate font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                          {entry.preview}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteHistory(entry.id)}
                        className="rounded p-1 text-[var(--text-muted)] opacity-60 hover:bg-[var(--status-error-bg)] hover:text-[var(--status-error)] hover:opacity-100"
                        title={isZh ? '删除' : 'Delete'}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Dual Bidirectional Panes */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-0 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          {/* Left Pane */}
          <section className="flex min-h-0 flex-col border-b border-[var(--border-subtle)] md:border-r md:border-b-0">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeSide === 'left'
                      ? 'bg-[var(--accent-primary)]'
                      : 'bg-[var(--border-strong)]'
                  }`}
                />
                <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                  {isZh ? '左侧' : 'Source / Left'}
                </span>
                <select
                  aria-label={isZh ? '左侧格式' : 'Left format'}
                  value={leftFormat}
                  onChange={(e) => setLeftFormat(e.target.value as HexDataFormat)}
                  className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] font-medium text-[var(--text-primary)]"
                >
                  {FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  {leftInput.length} {isZh ? '字符' : 'chars'} · {leftBytes} B
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('left', leftInput)}
                  className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {copiedSide === 'left' ? (
                    <Check className="h-3 w-3 text-[var(--status-connected)]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedSide === 'left' ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <textarea
              value={leftInput}
              onFocus={() => setActiveSide('left')}
              onChange={(e) => handleLeftChange(e.target.value)}
              spellCheck={false}
              style={{ fontSize: `${fontSize}px` }}
              placeholder={
                isZh
                  ? '输入任意文本、HEX、Base64 或 Base32，右侧实时同步转换…'
                  : 'Enter text, HEX, Base64, or Base32 to convert live…'
              }
              className="min-h-[160px] w-full flex-1 resize-none border-0 bg-[var(--bg-input)] p-3 font-mono-tabular leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />

            {leftError && (
              <div className="flex items-center gap-2 border-t border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{leftError}</span>
              </div>
            )}
          </section>

          {/* Center Direction Strip */}
          <div className="flex flex-row items-center justify-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-2 md:flex-col md:border-r md:border-b-0">
            <button
              type="button"
              onClick={() => {
                setActiveSide('left');
                void runConversion('leftToRight', leftInput, leftFormat, rightFormat, hexStyle, true);
              }}
              title={isZh ? '左转右' : 'Convert Left → Right'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition ${
                activeSide === 'left'
                  ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <ArrowRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={handleSwap}
              title={isZh ? '互换格式与内容' : 'Swap formats & values'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveSide('right');
                void runConversion('rightToLeft', rightInput, rightFormat, leftFormat, hexStyle, true);
              }}
              title={isZh ? '右转左' : 'Convert Right → Left'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition ${
                activeSide === 'right'
                  ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          </div>

          {/* Right Pane */}
          <section className="flex min-h-0 flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    activeSide === 'right'
                      ? 'bg-[var(--accent-primary)]'
                      : 'bg-[var(--border-strong)]'
                  }`}
                />
                <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                  {isZh ? '右侧' : 'Target / Right'}
                </span>
                <select
                  aria-label={isZh ? '右侧格式' : 'Right format'}
                  value={rightFormat}
                  onChange={(e) => setRightFormat(e.target.value as HexDataFormat)}
                  className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] font-medium text-[var(--text-primary)]"
                >
                  {FORMAT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  {rightInput.length} {isZh ? '字符' : 'chars'} · {rightBytes} B
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy('right', rightInput)}
                  className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {copiedSide === 'right' ? (
                    <Check className="h-3 w-3 text-[var(--status-connected)]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{copiedSide === 'right' ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
                </button>
              </div>
            </div>

            <textarea
              value={rightInput}
              onFocus={() => setActiveSide('right')}
              onChange={(e) => handleRightChange(e.target.value)}
              spellCheck={false}
              style={{ fontSize: `${fontSize}px` }}
              placeholder={
                isZh
                  ? '也可以直接在此处编辑，左侧实时反向解码…'
                  : 'Edit here to reverse-convert to the left pane live…'
              }
              className="min-h-[160px] w-full flex-1 resize-none border-0 bg-[var(--bg-input)] p-3 font-mono-tabular leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />

            {rightError && (
              <div className="flex items-center gap-2 border-t border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{rightError}</span>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-statusbar)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
        <span>
          {activeSide === 'left'
            ? `${leftFormat.toUpperCase()} → ${rightFormat.toUpperCase()}`
            : `${rightFormat.toUpperCase()} → ${leftFormat.toUpperCase()}`}
          {showHexStyle ? ` · HEX(${hexStyle})` : ''}
        </span>
        <span className={statusMessage ? 'text-[var(--status-connected)]' : ''}>
          {statusMessage ||
            (isZh
              ? '支持 UTF-8 / UTF-16 LE / BE / GBK / HEX / Base64 / Base32 双向实时转换'
              : 'Bidirectional live conversion across UTF-8, UTF-16 LE/BE, GBK, HEX, Base64, Base32')}
        </span>
      </div>
    </div>
  );
};

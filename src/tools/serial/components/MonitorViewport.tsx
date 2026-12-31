import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  Check,
  Clock,
  Copy,
  Languages,
  Pause,
  Play,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import type { RttEncoding } from '@/tools/rtt/types';
import { RTT_ENCODINGS } from '@/tools/rtt/utils/encoding';
import {
  formatAbsTimestamp,
  formatBytes,
  formatBytesPerSec,
} from '@/tools/rtt/utils/format';
import type {
  PlainTimestampMode,
  SerialConnectionStatus,
  SerialDirectionFilter,
  SerialFrame,
  SerialStats,
  SerialViewMode,
} from '../types';
import { bytesToAscii, bytesToHex } from '../utils/checksum';
import { buildPlainTerminalData, shouldStampPlainFrame } from '../utils/plainTerminal';

export interface MonitorViewportProps {
  status: SerialConnectionStatus;
  frames: SerialFrame[];
  totalFramesCount: number;
  evictedFrames: number;
  selectedFrameSeq: number | null;
  viewMode: SerialViewMode;
  encoding: RttEncoding;
  directionFilter: SerialDirectionFilter;
  searchQuery: string;
  stats: SerialStats;
  onChangeViewMode: (mode: SerialViewMode) => void;
  onChangeEncoding: (encoding: RttEncoding) => void;
  onChangeDirectionFilter: (dir: SerialDirectionFilter) => void;
  onChangeSearch: (q: string) => void;
  onSelectFrame: (seq: number) => void;
  onClear: () => void;
}

export const MonitorViewport: React.FC<MonitorViewportProps> = ({
  status,
  frames,
  totalFramesCount,
  evictedFrames,
  selectedFrameSeq,
  viewMode,
  encoding,
  directionFilter,
  searchQuery,
  stats,
  onChangeViewMode,
  onChangeEncoding,
  onChangeDirectionFilter,
  onChangeSearch,
  onSelectFrame,
  onClear,
}) => {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [paused, setPaused] = useState(false);
  const [unseenCount, setUnseenCount] = useState(0);
  const [plainFormat, setPlainFormat] = useState<'text' | 'hex'>('text');
  const [plainTimestampMode, setPlainTimestampMode] = useState<PlainTimestampMode>('off');
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevLenRef = useRef(frames.length);

  const isLive = status === 'connected' || status === 'listening';

  /**
   * Plain terminal data: one decoded HEX/text segment per frame (rendered as a
   * row so the timestamp sits in its own column). `copyText` contains only the
   * actual serial data, without the tool-added timestamp/direction columns.
   */
  const plainData = useMemo(
    () =>
      viewMode === 'plain'
        ? buildPlainTerminalData(frames, plainFormat, encoding)
        : { rows: [] as string[], copyText: '' },
    [frames, viewMode, plainFormat, encoding]
  );

  const plainStampVisible = (frame: SerialFrame): boolean =>
    shouldStampPlainFrame(plainTimestampMode, frame.direction);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleCopyPlain = async () => {
    const text = plainData.copyText;
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1500);
    }
  };

  const rowVirtualizer = useVirtualizer({
    count: frames.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (viewMode === 'frames' ? 28 : 22),
    overscan: 16,
    initialRect: { width: 800, height: 600 },
  });

  // Track unseen frames when paused and auto-scroll when active
  useEffect(() => {
    const delta = frames.length - prevLenRef.current;
    prevLenRef.current = frames.length;

    if (frames.length === 0) {
      setUnseenCount(0);
      return;
    }

    if (paused) {
      if (delta > 0) setUnseenCount((c) => c + delta);
      return;
    }

    setUnseenCount(0);
    if (frames.length > 0) {
      rowVirtualizer.scrollToIndex(frames.length - 1, { align: 'end' });
    }
  }, [frames.length, paused, rowVirtualizer, viewMode]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0 && !paused) {
      setPaused(true);
    }
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom <= 8 && paused) {
      setPaused(false);
      setUnseenCount(0);
    }
  };

  const jumpToBottom = () => {
    setPaused(false);
    setUnseenCount(0);
    if (frames.length > 0) {
      rowVirtualizer.scrollToIndex(frames.length - 1, { align: 'end' });
    }
  };

  const virtualItems = rowVirtualizer.getVirtualItems();

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-terminal)' }}
    >
      {/* Toolbar: mode toggle, direction filter, search, stats, pause, clear */}
      <div
        className="flex flex-wrap items-center gap-2 border-b px-2.5 py-1.5 text-xs select-none"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* View mode */}
        <div
          className="flex overflow-hidden rounded border"
          style={{ borderColor: 'var(--border-default)' }}
        >
          {(['frames', 'stream', 'plain'] as SerialViewMode[]).map((mode) => {
            const active = viewMode === mode;
            return (
              <button
                key={mode}
                type="button"
                onClick={() => onChangeViewMode(mode)}
                className="px-2 py-0.5 text-[11px] font-medium transition-colors"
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
                {t(`serial.view.${mode}`)}
              </button>
            );
          })}
        </div>

        {/* Plain terminal display controls: HEX/text + encoding + copy */}
        {viewMode === 'plain' && (
          <>
            <div
              className="flex overflow-hidden rounded border"
              style={{ borderColor: 'var(--border-default)' }}
            >
              {(['text', 'hex'] as const).map((fmt) => {
                const active = plainFormat === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setPlainFormat(fmt)}
                    className="px-2 py-0.5 text-[11px] font-medium transition-colors"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--accent-primary-soft)',
                            color: 'var(--accent-primary)',
                          }
                        : {
                            backgroundColor: 'var(--bg-input)',
                            color: 'var(--text-secondary)',
                          }
                    }
                  >
                    {fmt === 'text' ? t('serial.plain.text') : t('serial.plain.hex')}
                  </button>
                );
              })}
            </div>

            {plainFormat === 'text' && (
              <label
                className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px]"
                title={t('serial.plain.encodingTooltip')}
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-secondary)',
                }}
              >
                <Languages size={11} style={{ color: 'var(--text-muted)' }} />
                <select
                  aria-label={t('serial.plain.encodingLabel')}
                  value={encoding}
                  onChange={(e) => onChangeEncoding(e.target.value as RttEncoding)}
                  className="h-full cursor-pointer bg-transparent text-[11px] outline-none"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {RTT_ENCODINGS.map((enc) => (
                    <option
                      key={enc.id}
                      value={enc.id}
                      style={{
                        backgroundColor: 'var(--bg-panel)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {enc.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label
              className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px]"
              title={t('serial.plain.timestampTooltip')}
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor:
                  plainTimestampMode === 'off'
                    ? 'var(--border-default)'
                    : 'var(--accent-primary-border)',
                color:
                  plainTimestampMode === 'off'
                    ? 'var(--text-secondary)'
                    : 'var(--accent-primary)',
              }}
            >
              <Clock size={11} />
              <select
                aria-label={t('serial.plain.timestampLabel')}
                value={plainTimestampMode}
                onChange={(e) =>
                  setPlainTimestampMode(e.target.value as PlainTimestampMode)
                }
                className="h-full cursor-pointer bg-transparent text-[11px] outline-none"
                style={{ color: 'inherit' }}
              >
                <option
                  value="off"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {t('serial.plain.timestampOff')}
                </option>
                <option
                  value="all"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {t('serial.plain.timestampAll')}
                </option>
                <option
                  value="rx"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {t('serial.plain.timestampRx')}
                </option>
                <option
                  value="tx"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {t('serial.plain.timestampTx')}
                </option>
              </select>
            </label>

            <button
              type="button"
              onClick={() => void handleCopyPlain()}
              disabled={frames.length === 0}
              title={t('serial.plain.copyAll')}
              className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] transition-colors hover:brightness-110 disabled:opacity-40"
              style={{
                backgroundColor: copied ? 'var(--status-connected-bg)' : 'var(--bg-input)',
                borderColor: copied ? 'var(--status-connected)' : 'var(--border-default)',
                color: copied ? 'var(--status-connected)' : 'var(--text-secondary)',
              }}
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              <span>{copied ? t('serial.plain.copied') : t('serial.plain.copy')}</span>
            </button>
          </>
        )}

        {/* Direction filter */}
        <div
          className="flex overflow-hidden rounded border"
          style={{ borderColor: 'var(--border-default)' }}
        >
          {(['ALL', 'RX', 'TX'] as SerialDirectionFilter[]).map((dir) => {
            const active = directionFilter === dir;
            return (
              <button
                key={dir}
                type="button"
                onClick={() => onChangeDirectionFilter(dir)}
                className="px-2 py-0.5 text-[11px] font-medium transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--accent-primary-soft)',
                        color: 'var(--accent-primary)',
                      }
                    : {
                        backgroundColor: 'var(--bg-input)',
                        color: 'var(--text-secondary)',
                      }
                }
              >
                {dir === 'ALL'
                  ? t('serial.dir.all')
                  : dir === 'RX'
                    ? t('serial.dir.rx')
                    : t('serial.dir.tx')}
              </button>
            );
          })}
        </div>

        {/* Search input */}
        <div className="relative flex min-w-[160px] flex-1 items-center">
          <Search
            size={12}
            className="pointer-events-none absolute left-2"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder={t('serial.monitor.searchPlaceholder')}
            className="h-6 w-full rounded border pr-6 pl-6 text-xs"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              className="absolute right-1.5 rounded p-0.5 hover:opacity-75"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={11} />
            </button>
          )}
        </div>

        {/* Rates & counts */}
        <div
          className="font-mono-tabular hidden items-center gap-2 text-[11px] lg:flex"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>
            {t('serial.stats.rxRate')}{' '}
            <strong style={{ color: 'var(--status-connected)' }}>
              {formatBytesPerSec(stats.rx_bytes_per_sec)}
            </strong>{' '}
            ({formatBytes(stats.total_rx_bytes)})
          </span>
          <span>
            {t('serial.stats.txRate')}{' '}
            <strong style={{ color: 'var(--accent-cyan)' }}>
              {formatBytesPerSec(stats.tx_bytes_per_sec)}
            </strong>{' '}
            ({formatBytes(stats.total_tx_bytes)})
          </span>
          <span>{t('serial.stats.frames', { count: stats.rx_frames + stats.tx_frames })}</span>
        </div>

        {/* Pause/Resume */}
        <button
          type="button"
          onClick={() => setPaused((v) => !v)}
          title={paused ? t('serial.monitor.resume') : t('serial.monitor.pause')}
          className="flex h-6 w-6 items-center justify-center rounded border transition-colors"
          style={
            paused
              ? {
                  backgroundColor: 'var(--status-connecting-bg)',
                  borderColor: 'var(--status-connecting)',
                  color: 'var(--status-connecting)',
                }
              : {
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          {paused ? <Play size={11} /> : <Pause size={11} />}
        </button>

        {/* Clear */}
        <button
          type="button"
          onClick={onClear}
          title={t('serial.action.clear')}
          className="flex h-6 w-6 items-center justify-center rounded border transition-colors hover:brightness-110"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <Trash2 size={12} />
        </button>
      </div>

      {/* Evicted notice */}
      {evictedFrames > 0 && (
        <div
          className="border-b px-3 py-1 text-[11px]"
          style={{
            backgroundColor: 'var(--status-connecting-bg)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--status-connecting)',
          }}
        >
          {t('serial.monitor.evictedNotice', { count: evictedFrames })}
        </div>
      )}

      {/* Frames table header */}
      {viewMode === 'frames' && frames.length > 0 && (
        <div
          className="grid shrink-0 grid-cols-[52px_88px_46px_minmax(180px,1.5fr)_minmax(120px,1fr)_56px_minmax(120px,1fr)] items-center gap-2 border-b px-2.5 py-1 text-[11px] font-medium select-none"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <span>{t('serial.monitor.colDir')}</span>
          <span>{t('serial.monitor.colTime')}</span>
          <span className="text-right">{t('serial.monitor.colLen')}</span>
          <span>{t('serial.monitor.colHex')}</span>
          <span>{t('serial.monitor.colAscii')}</span>
          <span className="text-center">{t('serial.monitor.colCrc')}</span>
          <span>{t('serial.monitor.colProtocol')}</span>
        </div>
      )}

      {/* Virtualized body */}
      <div className="relative min-h-0 flex-1">
        {frames.length === 0 ? (
          <div
            className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center"
            style={{ color: 'var(--text-muted)' }}
          >
            <div className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              {totalFramesCount > 0
                ? t('serial.monitor.emptyFiltered')
                : isLive
                  ? t('serial.monitor.emptyConnected')
                  : t('serial.monitor.emptyDisconnected')}
            </div>
            {!isLive && totalFramesCount === 0 && (
              <div className="max-w-sm text-xs">{t('serial.monitor.emptyDisconnectedHint')}</div>
            )}
          </div>
        ) : (
          <div
            ref={scrollRef}
            onWheel={handleWheel}
            onScroll={handleScroll}
            data-testid={viewMode === 'plain' ? 'serial-plain-output' : undefined}
            className="h-full w-full overflow-auto"
          >
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {virtualItems.map((virtualRow) => {
                const frame = frames[virtualRow.index];
                const isSelected = frame.seq === selectedFrameSeq;
                const dirColor =
                  frame.direction === 'rx'
                    ? 'var(--status-connected)'
                    : frame.direction === 'tx'
                      ? 'var(--accent-cyan)'
                      : 'var(--log-warn)';
                const dirBg =
                  frame.direction === 'rx'
                    ? 'var(--status-connected-bg)'
                    : frame.direction === 'tx'
                      ? 'var(--accent-cyan-soft)'
                      : 'var(--status-connecting-bg)';

                const hexStr = bytesToHex(frame.bytes);
                const asciiStr = bytesToAscii(frame.bytes);
                const tsStr = formatAbsTimestamp(frame.timestamp_ms);

                return (
                  <div
                    key={frame.seq}
                    data-index={virtualRow.index}
                    ref={rowVirtualizer.measureElement}
                    onClick={() => onSelectFrame(frame.seq)}
                    className="font-mono-tabular absolute top-0 left-0 w-full cursor-pointer border-b text-[11px] transition-colors"
                    style={{
                      transform: `translateY(${virtualRow.start}px)`,
                      backgroundColor: isSelected
                        ? 'var(--bg-selected)'
                        : 'transparent',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    {viewMode === 'frames' ? (
                      <div className="grid h-7 grid-cols-[52px_88px_46px_minmax(180px,1.5fr)_minmax(120px,1fr)_56px_minmax(120px,1fr)] items-center gap-2 px-2.5 hover:bg-[var(--bg-hover)]">
                        <span>
                          <span
                            className="inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                            style={{ backgroundColor: dirBg, color: dirColor }}
                          >
                            {frame.direction}
                          </span>
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>{tsStr}</span>
                        <span
                          className="text-right"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {frame.bytes.length}B
                        </span>
                        <span
                          className="truncate"
                          title={hexStr}
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {hexStr}
                        </span>
                        <span
                          className="truncate"
                          title={frame.text || asciiStr}
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {asciiStr}
                        </span>
                        <span className="text-center">
                          {frame.checksum_valid === true ? (
                            <span
                              className="rounded px-1 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: 'var(--status-connected-bg)',
                                color: 'var(--status-connected)',
                              }}
                              title={frame.checksum_detail ?? undefined}
                            >
                              {t('serial.monitor.crcOk')}
                            </span>
                          ) : frame.checksum_valid === false ? (
                            <span
                              className="rounded px-1 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: 'var(--status-error-bg)',
                                color: 'var(--status-error)',
                              }}
                              title={frame.checksum_detail ?? undefined}
                            >
                              {t('serial.monitor.crcBad')}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--text-disabled)' }}>-</span>
                          )}
                        </span>
                        <span
                          className="truncate font-sans"
                          title={frame.protocol_summary ?? undefined}
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {frame.protocol_summary ??
                            (frame.client_id ? `[${frame.client_id}]` : '')}
                        </span>
                      </div>
                    ) : viewMode === 'stream' ? (
                      <div className="flex min-h-[22px] items-baseline gap-2 px-2.5 py-0.5 hover:bg-[var(--bg-hover)]">
                        <span
                          className="shrink-0 text-[10px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {tsStr}
                        </span>
                        <span
                          className="w-7 shrink-0 text-[10px] font-semibold uppercase"
                          style={{ color: dirColor }}
                        >
                          {frame.direction}
                        </span>
                        <span
                          className="min-w-0 flex-1 break-all whitespace-pre-wrap"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {frame.text || hexStr}
                        </span>
                      </div>
                    ) : (
                      <div className="flex min-h-[22px] items-start gap-2 px-2.5 py-0.5 hover:bg-[var(--bg-hover)]">
                        {plainTimestampMode !== 'off' && (
                          <span
                            data-testid="serial-plain-timestamp"
                            className="font-mono-tabular w-[88px] shrink-0 text-[10px] whitespace-nowrap"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {plainStampVisible(frame) ? formatAbsTimestamp(frame.timestamp_ms) : ''}
                          </span>
                        )}
                        {plainTimestampMode !== 'off' && (
                          <span
                            className="w-7 shrink-0 text-[10px] font-semibold uppercase"
                            style={{ color: dirColor }}
                          >
                            {frame.direction}
                          </span>
                        )}
                        <span
                          data-testid="serial-plain-data"
                          className="font-mono min-w-0 flex-1 text-[12px] leading-5 break-all whitespace-pre-wrap select-text"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {plainData.rows[virtualRow.index] ?? ''}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Jump to bottom pill when paused */}
        {paused && frames.length > 0 && (
          <button
            type="button"
            onClick={jumpToBottom}
            className="absolute right-4 bottom-3 z-20 flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-transform hover:scale-105"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
              boxShadow: 'var(--shadow-md)',
            }}
          >
            <ArrowDown size={13} />
            <span>
              {unseenCount > 0
                ? t('serial.monitor.scrollToBottom', { count: unseenCount })
                : t('serial.monitor.scrollToBottomSimple')}
            </span>
          </button>
        )}
      </div>
    </div>
  );
};

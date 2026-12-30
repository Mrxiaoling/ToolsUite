import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDownToLine, Terminal } from 'lucide-react';
import { useT } from '@/core/i18n';
import type {
  LogLine,
  RawHexBuffer,
  RttConnectionStatus,
  TimestampMode,
  ViewMode,
} from '../types';
import { detectLogPrefixColor, hasAnsiCodes, parseAnsi } from '../utils/ansi';
import {
  applyHighlightsToSpans,
  type CompiledMatcher,
  type HighlightedSpan,
} from '../utils/logFilter';
import { formatAbsTimestamp, formatDeltaTimestamp } from '../utils/format';

export interface LogViewportProps {
  status: RttConnectionStatus;
  viewMode: ViewMode;
  lines: LogLine[];
  allLinesCount: number;
  evictedCount: number;
  hexBuffer: RawHexBuffer;
  timestampMode: TimestampMode;
  paused: boolean;
  autoColorizePrefix?: boolean;
  matcher: CompiledMatcher;
  highlightEnabled: boolean;
  activeMatchLineIndex: number | null;
  jumpRequestToken: number;
  onUserScrollPause: (paused: boolean) => void;
}

const HEX_BYTES_PER_ROW = 16;

export const LogViewport: React.FC<LogViewportProps> = ({
  status,
  viewMode,
  lines,
  allLinesCount,
  evictedCount,
  hexBuffer,
  timestampMode,
  paused,
  autoColorizePrefix = true,
  matcher,
  highlightEnabled,
  activeMatchLineIndex,
  jumpRequestToken,
  onUserScrollPause,
}) => {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastSeenCountRef = useRef<number>(lines.length);
  const [unseenCount, setUnseenCount] = useState(0);

  const hexRowCount = useMemo(() => {
    if (hexBuffer.bytes.length === 0) return 0;
    return Math.ceil(hexBuffer.bytes.length / HEX_BYTES_PER_ROW);
  }, [hexBuffer.bytes.length]);

  const itemCount = viewMode === 'text' ? lines.length : hexRowCount;

  const virtualizer = useVirtualizer({
    count: itemCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 20,
    overscan: 24,
  });

  // Track unseen lines when paused
  useEffect(() => {
    if (viewMode !== 'text') return;
    if (!paused) {
      setUnseenCount(0);
      lastSeenCountRef.current = lines.length;
      if (lines.length > 0) {
        virtualizer.scrollToIndex(lines.length - 1, { align: 'end' });
      }
      return;
    }

    if (lines.length > lastSeenCountRef.current) {
      setUnseenCount((prev) => prev + (lines.length - lastSeenCountRef.current));
    } else if (lines.length < lastSeenCountRef.current) {
      // Cleared or filtered smaller
      setUnseenCount(0);
    }
    lastSeenCountRef.current = lines.length;
  }, [lines.length, paused, viewMode, virtualizer]);

  // Auto-scroll hex view when not paused
  useEffect(() => {
    if (viewMode !== 'hex' || paused || hexRowCount === 0) return;
    virtualizer.scrollToIndex(hexRowCount - 1, { align: 'end' });
  }, [hexRowCount, paused, viewMode, virtualizer]);

  // Jump to active match line when user clicks prev/next
  useEffect(() => {
    if (viewMode !== 'text' || activeMatchLineIndex === null || jumpRequestToken === 0) {
      return;
    }
    if (activeMatchLineIndex >= 0 && activeMatchLineIndex < lines.length) {
      virtualizer.scrollToIndex(activeMatchLineIndex, { align: 'center' });
    }
  }, [activeMatchLineIndex, jumpRequestToken, lines.length, viewMode, virtualizer]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY < 0 && !paused) {
      onUserScrollPause(true);
    }
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceToBottom <= 24 && paused) {
      onUserScrollPause(false);
      setUnseenCount(0);
    }
  };

  const jumpToBottom = () => {
    onUserScrollPause(false);
    setUnseenCount(0);
    if (itemCount > 0) {
      virtualizer.scrollToIndex(itemCount - 1, { align: 'end' });
    }
  };

  const virtualItems = virtualizer.getVirtualItems();

  const renderEmptyState = () => {
    if (viewMode === 'hex') {
      return (
        <div
          className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
          style={{ color: 'var(--text-muted)' }}
        >
          <Terminal size={24} className="opacity-45" />
          <p className="text-xs">{t('rtt.viewport.hexEmpty')}</p>
        </div>
      );
    }

    if (allLinesCount > 0 && lines.length === 0) {
      return (
        <div
          className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
          style={{ color: 'var(--text-muted)' }}
        >
          <p className="text-xs">{t('rtt.viewport.emptyFiltered')}</p>
        </div>
      );
    }

    if (status === 'connected') {
      return (
        <div
          className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
          style={{ color: 'var(--text-muted)' }}
        >
          <Terminal size={24} className="opacity-45" />
          <p className="text-xs">{t('rtt.viewport.emptyConnected')}</p>
        </div>
      );
    }

    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center"
        style={{ color: 'var(--text-muted)' }}
      >
        <Terminal size={28} className="opacity-40" />
        <p className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
          {t('rtt.viewport.emptyDisconnected')}
        </p>
        <p className="max-w-md text-xs">{t('rtt.viewport.emptyDisconnectedHint')}</p>
      </div>
    );
  };

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-terminal)' }}
    >
      {evictedCount > 0 && viewMode === 'text' && (
        <div
          className="border-b px-3 py-0.5 font-mono text-[10px]"
          style={{
            backgroundColor: 'var(--status-connecting-bg)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--status-connecting)',
          }}
        >
          {t('rtt.viewport.evictedNotice', { count: evictedCount.toLocaleString() })}
        </div>
      )}

      {viewMode === 'hex' && hexRowCount > 0 && (
        <div
          className="font-mono-tabular flex items-center gap-4 border-b px-3 py-1 text-[10px] font-semibold uppercase tracking-wider select-none"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-muted)',
          }}
        >
          <span className="w-[72px]">{t('rtt.viewport.hexOffset')}</span>
          <span className="w-[388px]">{t('rtt.viewport.hexBytes')}</span>
          <span>{t('rtt.viewport.hexAscii')}</span>
        </div>
      )}

      <div
        ref={scrollRef}
        onWheel={handleWheel}
        onScroll={handleScroll}
        className="font-mono-tabular min-h-0 flex-1 overflow-auto text-[12px] leading-[20px]"
        style={{
          color: 'var(--text-primary)',
          fontFamily: 'var(--font-mono)',
        }}
      >
        {itemCount === 0 ? (
          renderEmptyState()
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
            }}
          >
            {virtualItems.map((vItem) => {
              if (viewMode === 'text') {
                const line = lines[vItem.index];
                if (!line) return null;
                const prevLine = vItem.index > 0 ? lines[vItem.index - 1] : null;
                const ts =
                  timestampMode === 'off'
                    ? null
                    : timestampMode === 'abs'
                      ? formatAbsTimestamp(line.timestamp_ms)
                      : formatDeltaTimestamp(
                          prevLine ? line.timestamp_ms - prevLine.timestamp_ms : 0
                        );

                const isActiveMatch = activeMatchLineIndex === vItem.index;
                const lineHasAnsi = hasAnsiCodes(line.text);
                const prefixTint =
                  autoColorizePrefix && !lineHasAnsi
                    ? detectLogPrefixColor(line.text)
                    : null;
                const baseSpans = parseAnsi(line.text);
                const renderedSpans: HighlightedSpan[] =
                  highlightEnabled && matcher.hasQuery
                    ? applyHighlightsToSpans(
                        baseSpans,
                        matcher.findRanges(line.plain),
                        isActiveMatch
                      )
                    : baseSpans;

                return (
                  <div
                    key={line.id}
                    data-index={vItem.index}
                    ref={virtualizer.measureElement}
                    className="flex items-start px-3 hover:bg-[var(--bg-hover)]"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${vItem.start}px)`,
                      backgroundColor: isActiveMatch
                        ? 'var(--highlight-bg)'
                        : undefined,
                    }}
                  >
                    {ts !== null && (
                      <span
                        className="mr-2.5 shrink-0 select-none text-[11px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {ts}
                      </span>
                    )}
                    <span
                      className="whitespace-pre-wrap break-all"
                      style={prefixTint ? { color: prefixTint } : undefined}
                    >
                      {renderedSpans.length === 0 ? (
                        '\u00a0'
                      ) : (
                        renderedSpans.map((span, idx) => {
                          const style: React.CSSProperties = {};
                          if (span.highlighted) {
                            style.backgroundColor = span.activeMatch
                              ? 'var(--highlight-active-bg)'
                              : 'var(--highlight-bg)';
                            style.color = 'var(--highlight-text)';
                            style.borderRadius = '2px';
                          } else {
                            if (span.fg) style.color = span.fg;
                            if (span.bg) style.backgroundColor = span.bg;
                          }
                          if (span.bold) style.fontWeight = 700;
                          if (span.dim) style.opacity = 0.65;
                          if (span.italic) style.fontStyle = 'italic';
                          if (span.underline || span.strikethrough) {
                            style.textDecoration = [
                              span.underline ? 'underline' : '',
                              span.strikethrough ? 'line-through' : '',
                            ]
                              .filter(Boolean)
                              .join(' ');
                          }
                          return (
                            <span key={idx} style={style}>
                              {span.text}
                            </span>
                          );
                        })
                      )}
                    </span>
                  </div>
                );
              }

              // Hex dump row
              const rowStart = vItem.index * HEX_BYTES_PER_ROW;
              const slice = hexBuffer.bytes.subarray(
                rowStart,
                rowStart + HEX_BYTES_PER_ROW
              );
              const offsetStr = (hexBuffer.baseOffset + rowStart)
                .toString(16)
                .toUpperCase()
                .padStart(8, '0');

              let hexLeft = '';
              let hexRight = '';
              let ascii = '';
              for (let i = 0; i < HEX_BYTES_PER_ROW; i++) {
                if (i < slice.length) {
                  const b = slice[i];
                  const h = b.toString(16).toUpperCase().padStart(2, '0');
                  if (i < 8) hexLeft += `${h} `;
                  else hexRight += `${h} `;
                  ascii += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
                } else {
                  if (i < 8) hexLeft += '   ';
                  else hexRight += '   ';
                  ascii += ' ';
                }
              }

              return (
                <div
                  key={offsetStr}
                  data-index={vItem.index}
                  className="flex items-center gap-4 px-3 hover:bg-[var(--bg-hover)]"
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '20px',
                    transform: `translateY(${vItem.start}px)`,
                  }}
                >
                  <span
                    className="w-[72px] shrink-0 select-none"
                    style={{ color: 'var(--accent-cyan)' }}
                  >
                    {offsetStr}
                  </span>
                  <span
                    className="w-[388px] shrink-0 whitespace-pre"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {hexLeft} {hexRight}
                  </span>
                  <span
                    className="whitespace-pre"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {ascii}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating scroll-to-bottom pill when paused */}
      {paused && itemCount > 0 && (
        <button
          type="button"
          onClick={jumpToBottom}
          className="absolute right-5 bottom-4 flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-md transition-transform hover:scale-[1.03]"
          style={{
            backgroundColor: 'var(--accent-primary)',
            borderColor: 'var(--accent-primary-border)',
            color: 'var(--text-inverse)',
            boxShadow: 'var(--shadow-md)',
          }}
        >
          <ArrowDownToLine size={13} />
          <span>
            {unseenCount > 0
              ? t('rtt.viewport.scrollToBottom', { count: unseenCount })
              : t('rtt.viewport.scrollToBottomSimple')}
          </span>
        </button>
      )}
    </div>
  );
};

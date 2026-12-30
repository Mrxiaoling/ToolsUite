import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { save } from '@tauri-apps/plugin-dialog';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  CornerDownLeft,
  Download,
  FileOutput,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  binConvertHexToBin,
  binExtractRange,
  binReadSlice,
  binSearchBytes,
  formatApiError,
} from '../api';
import { PAGE_SIZE, useBinToolkitStore } from '../store/binToolkitStore';
import type { BinSearchMatch, BinSearchMode } from '../types';
import {
  formatBytes,
  formatHexAddr,
  formatHexByte,
  formatHexValue,
  parseOffsetOrSize,
  toAsciiChar,
} from '../utils/format';

export interface HexViewerProps {
  sessionId: string;
  onExportCArray: () => void;
}

const BYTES_PER_ROW = 16;
const ROW_HEIGHT = 22;

export const HexViewer: React.FC<HexViewerProps> = ({
  sessionId,
  onExportCArray,
}) => {
  const t = useT();
  const session = useBinToolkitStore((s) => s.sessions[sessionId]);
  const setPage = useBinToolkitStore((s) => s.setPage);
  const setSelection = useBinToolkitStore((s) => s.setSelection);
  const requestJump = useBinToolkitStore((s) => s.requestJump);
  const setSearchState = useBinToolkitStore((s) => s.setSearchState);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inFlightPagesRef = useRef<Set<string>>(new Set());
  const isDraggingRef = useRef(false);
  const dragAnchorRef = useRef<number | null>(null);
  const lastJumpSeqRef = useRef<number>(0);

  const [jumpInput, setJumpInput] = useState('');
  const [jumpError, setJumpError] = useState<string | null>(null);
  const [searchMode, setSearchMode] = useState<BinSearchMode>('hex');
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [actionMsg, setActionMsg] = useState<{
    kind: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);

  const summary = session?.summary ?? null;
  const filePath = session?.filePath ?? null;
  const fillByte = session?.fillByte ?? 0xff;
  const pages = session?.pages ?? {};
  const selectionStart = session?.selectionStart ?? null;
  const selectionEnd = session?.selectionEnd ?? null;
  const searchMatches = session?.searchMatches ?? [];
  const activeMatchIdx = session?.activeMatchIdx ?? -1;
  const jumpTarget = session?.jumpTarget ?? null;

  const totalSize = summary?.size ?? 0;
  const rowCount = totalSize > 0 ? Math.ceil(totalSize / BYTES_PER_ROW) : 0;

  const selMin =
    selectionStart !== null && selectionEnd !== null
      ? Math.min(selectionStart, selectionEnd)
      : null;
  const selMax =
    selectionStart !== null && selectionEnd !== null
      ? Math.max(selectionStart, selectionEnd)
      : null;

  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  });

  // Reset in-flight tracking when file changes
  useEffect(() => {
    inFlightPagesRef.current.clear();
    setActionMsg(null);
    setJumpError(null);
  }, [filePath, fillByte]);

  // Clear drag state on global mouseup
  useEffect(() => {
    const onUp = () => {
      isDraggingRef.current = false;
    };
    window.addEventListener('mouseup', onUp);
    return () => window.removeEventListener('mouseup', onUp);
  }, []);

  const ensurePageLoaded = useCallback(
    async (pageIndex: number) => {
      if (!filePath || pageIndex < 0) return;
      const offset = pageIndex * PAGE_SIZE;
      if (offset >= totalSize) return;
      const state = useBinToolkitStore.getState().sessions[sessionId];
      if (state?.pages[pageIndex]) return;

      const key = `${filePath}:${fillByte}:${pageIndex}`;
      if (inFlightPagesRef.current.has(key)) return;
      inFlightPagesRef.current.add(key);
      setLoadingPage(true);

      try {
        const res = await binReadSlice(filePath, offset, PAGE_SIZE, fillByte);
        const latest = useBinToolkitStore.getState().sessions[sessionId];
        if (latest?.filePath === filePath) {
          setPage(sessionId, pageIndex, res.bytes);
        }
      } catch (err) {
        setActionMsg({ kind: 'error', text: formatApiError(err) });
      } finally {
        inFlightPagesRef.current.delete(key);
        if (inFlightPagesRef.current.size === 0) {
          setLoadingPage(false);
        }
      }
    },
    [filePath, fillByte, sessionId, setPage, totalSize]
  );

  const virtualItems = virtualizer.getVirtualItems();

  // Auto-fetch visible pages + 1 neighbor page in each direction
  useEffect(() => {
    if (!filePath || totalSize === 0 || virtualItems.length === 0) return;
    const firstByte = virtualItems[0].index * BYTES_PER_ROW;
    const lastByte =
      virtualItems[virtualItems.length - 1].index * BYTES_PER_ROW +
      BYTES_PER_ROW -
      1;
    const startPage = Math.max(0, Math.floor(firstByte / PAGE_SIZE));
    const endPage = Math.min(
      Math.floor((totalSize - 1) / PAGE_SIZE),
      Math.floor(lastByte / PAGE_SIZE)
    );

    const pagesToLoad = new Set<number>();
    for (let p = startPage; p <= endPage; p++) {
      pagesToLoad.add(p);
    }
    if (startPage > 0) pagesToLoad.add(startPage - 1);
    const maxPage = Math.floor((totalSize - 1) / PAGE_SIZE);
    if (endPage < maxPage) pagesToLoad.add(endPage + 1);

    for (const p of pagesToLoad) {
      if (!pages[p]) {
        void ensurePageLoaded(p);
      }
    }
  }, [ensurePageLoaded, filePath, pages, totalSize, virtualItems]);

  // Handle jump target requests from Inspector / Structs / Strings / Search
  useEffect(() => {
    if (!jumpTarget || jumpTarget.seq === lastJumpSeqRef.current) return;
    lastJumpSeqRef.current = jumpTarget.seq;
    if (rowCount === 0) return;
    const targetRow = Math.min(
      rowCount - 1,
      Math.max(0, Math.floor(jumpTarget.offset / BYTES_PER_ROW))
    );
    virtualizer.scrollToIndex(targetRow, { align: 'center' });
    const targetPage = Math.floor(jumpTarget.offset / PAGE_SIZE);
    void ensurePageLoaded(targetPage);
  }, [ensurePageLoaded, jumpTarget, rowCount, virtualizer]);

  // Pre-build quick lookup map for match highlight checks on visible rows
  const matchRanges = useMemo(() => {
    return searchMatches.map((m, idx) => ({
      start: m.offset,
      end: m.offset + Math.max(1, m.length) - 1,
      active: idx === activeMatchIdx,
    }));
  }, [activeMatchIdx, searchMatches]);

  const getMatchHighlight = useCallback(
    (offset: number): 'active' | 'normal' | null => {
      let foundNormal = false;
      for (let i = 0; i < matchRanges.length; i++) {
        const r = matchRanges[i];
        if (offset >= r.start && offset <= r.end) {
          if (r.active) return 'active';
          foundNormal = true;
        }
      }
      return foundNormal ? 'normal' : null;
    },
    [matchRanges]
  );

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setJumpError(null);
    const parsed = parseOffsetOrSize(jumpInput);
    if (parsed === null || totalSize === 0) {
      setJumpError(t('bin.error.invalidNumber'));
      return;
    }
    const clamped = Math.min(parsed, Math.max(0, totalSize - 1));
    setSelection(sessionId, clamped, clamped);
    requestJump(sessionId, clamped);
  };

  const focusMatch = useCallback(
    (matches: BinSearchMatch[], idx: number) => {
      if (matches.length === 0) return;
      const normalized = ((idx % matches.length) + matches.length) % matches.length;
      const match = matches[normalized];
      setSearchState(sessionId, matches, normalized);
      setSelection(
        sessionId,
        match.offset,
        match.offset + Math.max(1, match.length) - 1
      );
      requestJump(sessionId, match.offset);
    },
    [requestJump, sessionId, setSearchState, setSelection]
  );

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!filePath || !searchQuery.trim()) {
      setSearchState(sessionId, [], -1);
      return;
    }
    setSearching(true);
    setActionMsg(null);
    try {
      const matches = await binSearchBytes({
        path: filePath,
        mode: searchMode,
        query: searchQuery.trim(),
        start_offset: 0,
        max_results: 500,
        fill_byte: fillByte,
      });
      if (matches.length > 0) {
        focusMatch(matches, 0);
      } else {
        setSearchState(sessionId, [], -1);
      }
    } catch (err) {
      setActionMsg({ kind: 'error', text: formatApiError(err) });
      setSearchState(sessionId, [], -1);
    } finally {
      setSearching(false);
    }
  };

  const handleByteMouseDown = (offset: number, e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.shiftKey && selectionStart !== null) {
      setSelection(sessionId, selectionStart, offset);
      return;
    }
    isDraggingRef.current = true;
    dragAnchorRef.current = offset;
    setSelection(sessionId, offset, offset);
  };

  const handleByteMouseEnter = (offset: number) => {
    if (!isDraggingRef.current || dragAnchorRef.current === null) return;
    setSelection(sessionId, dragAnchorRef.current, offset);
  };

  const handleExportSelectionBin = async () => {
    if (!filePath || selMin === null || selMax === null) return;
    const len = selMax - selMin + 1;
    const outPath = await save({
      defaultPath: `${summary?.file_name ?? 'slice'}_${formatHexAddr(selMin, 6)}.bin`,
      filters: [{ name: 'Binary Image', extensions: ['bin'] }],
    });
    if (!outPath) return;
    try {
      const res = await binExtractRange(filePath, selMin, len, outPath, fillByte);
      setActionMsg({
        kind: 'ok',
        text: t('bin.hex.exportRangeSuccess', {
          path: res.output_path,
          size: formatBytes(res.length),
          crc: formatHexValue(res.crc32, 8),
        }),
      });
    } catch (err) {
      setActionMsg({ kind: 'error', text: formatApiError(err) });
    }
  };

  const handleConvertHexToBin = async () => {
    if (!filePath || summary?.source_format !== 'ihex') return;
    const defaultName = summary.file_name.replace(/\.(i?hex)$/i, '') + '.bin';
    const outPath = await save({
      defaultPath: defaultName,
      filters: [{ name: 'Binary Image', extensions: ['bin'] }],
    });
    if (!outPath) return;
    try {
      const res = await binConvertHexToBin(filePath, outPath, fillByte);
      setActionMsg({
        kind: 'ok',
        text: t('bin.hex.convertHexSuccess', {
          path: res.output_path,
          size: formatBytes(res.size),
          crc: formatHexValue(res.crc32, 8),
        }),
      });
    } catch (err) {
      setActionMsg({ kind: 'error', text: formatApiError(err) });
    }
  };

  const addrWidth = totalSize > 0xffffffff ? 10 : 8;

  const getByteFromCache = (offset: number): number | undefined => {
    const page = pages[Math.floor(offset / PAGE_SIZE)];
    if (!page) return undefined;
    return page[offset % PAGE_SIZE];
  };

  return (
    <div className="flex h-full min-w-0 flex-col bg-[var(--bg-panel)]">
      {/* Search & Jump Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
        {/* Offset Jump */}
        <form onSubmit={handleJumpSubmit} className="flex items-center gap-1">
          <input
            type="text"
            value={jumpInput}
            onChange={(e) => {
              setJumpInput(e.target.value);
              if (jumpError) setJumpError(null);
            }}
            placeholder={t('bin.hex.jumpPlaceholder')}
            className="font-mono-tabular h-7 w-44 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!summary}
            title={t('bin.hex.jump')}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <CornerDownLeft className="h-3.5 w-3.5" />
            <span>{t('bin.hex.jump')}</span>
          </button>
        </form>

        <div className="h-4 w-px bg-[var(--border-subtle)]" />

        {/* Search */}
        <form onSubmit={handleSearch} className="flex min-w-0 flex-1 items-center gap-1">
          <div className="flex shrink-0 overflow-hidden rounded border border-[var(--border-default)] bg-[var(--bg-input)]">
            <button
              type="button"
              onClick={() => setSearchMode('hex')}
              className={`h-7 px-2 text-[11px] font-medium transition-colors ${
                searchMode === 'hex'
                  ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {t('bin.hex.modeHex')}
            </button>
            <button
              type="button"
              onClick={() => setSearchMode('ascii')}
              className={`h-7 px-2 text-[11px] font-medium transition-colors ${
                searchMode === 'ascii'
                  ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {t('bin.hex.modeAscii')}
            </button>
          </div>
          <div className="relative min-w-[140px] flex-1">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('bin.hex.searchPlaceholder')}
              className="font-mono-tabular h-7 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] pl-2 pr-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchState(sessionId, [], -1);
                }}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                aria-label={t('common.clear')}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={!summary || searching}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            {searching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            <span>{t('bin.hex.search')}</span>
          </button>

          {/* Match Navigation */}
          <span className="font-mono-tabular shrink-0 px-1 text-[11px] text-[var(--text-muted)]">
            {searchMatches.length > 0
              ? t('bin.hex.matchCount', {
                  current: activeMatchIdx + 1,
                  total: searchMatches.length,
                })
              : t('bin.hex.noMatch')}
          </span>
          <button
            type="button"
            disabled={searchMatches.length === 0}
            onClick={() => focusMatch(searchMatches, activeMatchIdx - 1)}
            title={t('bin.hex.prevMatch')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={searchMatches.length === 0}
            onClick={() => focusMatch(searchMatches, activeMatchIdx + 1)}
            title={t('bin.hex.nextMatch')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>

      {/* Inline Feedback */}
      {(jumpError || actionMsg) && (
        <div
          className={`flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-1 text-[11px] ${
            jumpError || actionMsg?.kind === 'error'
              ? 'bg-[var(--status-error-bg)] text-[var(--status-error)]'
              : 'bg-[var(--status-connected-bg)] text-[var(--status-connected)]'
          }`}
        >
          <span className="truncate font-mono-tabular">
            {jumpError ?? actionMsg?.text}
          </span>
          <button
            type="button"
            onClick={() => {
              setJumpError(null);
              setActionMsg(null);
            }}
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Column Header */}
      <div className="font-mono-tabular flex shrink-0 items-center border-b border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)] select-none">
        <div className="w-[100px] shrink-0">{t('bin.hex.offsetHeader')}</div>
        <div className="flex w-[400px] shrink-0 items-center gap-[3px]">
          {Array.from({ length: BYTES_PER_ROW }, (_, i) => (
            <span
              key={i}
              className={`inline-block w-[21px] text-center ${
                i === 8 ? 'ml-2' : ''
              }`}
            >
              {i.toString(16).toUpperCase().padStart(2, '0')}
            </span>
          ))}
        </div>
        <div className="ml-4 flex-1">{t('bin.hex.asciiHeader')}</div>
        {loadingPage && (
          <div className="flex items-center gap-1 text-[10px] font-normal normal-case text-[var(--text-muted)]">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>{t('bin.hex.loadingPage')}</span>
          </div>
        )}
      </div>

      {/* Virtualized Hex Rows */}
      <div
        ref={scrollRef}
        className="font-mono-tabular relative flex-1 overflow-auto bg-[var(--bg-terminal)] select-none"
      >
        {totalSize === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-xs text-[var(--text-muted)]">
            {t('bin.empty.hint')}
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              width: '100%',
              position: 'relative',
              minWidth: '670px',
            }}
          >
            {virtualItems.map((virtualRow) => {
              const rowOffset = virtualRow.index * BYTES_PER_ROW;
              return (
                <div
                  key={virtualRow.index}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: `${ROW_HEIGHT}px`,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  className="flex items-center px-3 text-[12px] leading-[22px] hover:bg-[var(--bg-hover)]"
                >
                  {/* Offset column */}
                  <div className="w-[100px] shrink-0 text-[var(--text-muted)]">
                    {formatHexAddr(rowOffset, addrWidth)}
                  </div>

                  {/* Hex bytes */}
                  <div className="flex w-[400px] shrink-0 items-center gap-[3px]">
                    {Array.from({ length: BYTES_PER_ROW }, (_, col) => {
                      const byteOffset = rowOffset + col;
                      if (byteOffset >= totalSize) {
                        return (
                          <span
                            key={col}
                            className={`inline-block w-[21px] text-center text-[var(--text-disabled)] ${
                              col === 8 ? 'ml-2' : ''
                            }`}
                          >
                            {'  '}
                          </span>
                        );
                      }

                      const b = getByteFromCache(byteOffset);
                      const isSelected =
                        selMin !== null &&
                        selMax !== null &&
                        byteOffset >= selMin &&
                        byteOffset <= selMax;
                      const matchKind = getMatchHighlight(byteOffset);

                      let cellClass = 'text-[var(--text-primary)]';
                      if (b === undefined) {
                        cellClass = 'text-[var(--text-disabled)]';
                      } else if (matchKind === 'active') {
                        cellClass =
                          'bg-[var(--highlight-active-bg)] text-[var(--highlight-text)] ring-1 ring-[var(--border-focus)]';
                      } else if (matchKind === 'normal') {
                        cellClass =
                          'bg-[var(--highlight-bg)] text-[var(--highlight-text)]';
                      } else if (isSelected) {
                        cellClass =
                          'bg-[var(--bg-selected)] text-[var(--text-primary)]';
                      } else if (b === 0x00) {
                        cellClass = 'text-[var(--text-disabled)]';
                      } else if (b === 0xff) {
                        cellClass = 'text-[var(--text-muted)]';
                      }

                      return (
                        <span
                          key={col}
                          onMouseDown={(e) => handleByteMouseDown(byteOffset, e)}
                          onMouseEnter={() => handleByteMouseEnter(byteOffset)}
                          className={`inline-block w-[21px] cursor-pointer rounded-[2px] text-center ${
                            col === 8 ? 'ml-2' : ''
                          } ${cellClass}`}
                        >
                          {b !== undefined ? formatHexByte(b) : '··'}
                        </span>
                      );
                    })}
                  </div>

                  {/* ASCII column */}
                  <div className="ml-4 flex shrink-0 items-center whitespace-pre">
                    {Array.from({ length: BYTES_PER_ROW }, (_, col) => {
                      const byteOffset = rowOffset + col;
                      if (byteOffset >= totalSize) return null;
                      const b = getByteFromCache(byteOffset);
                      const isSelected =
                        selMin !== null &&
                        selMax !== null &&
                        byteOffset >= selMin &&
                        byteOffset <= selMax;
                      const matchKind = getMatchHighlight(byteOffset);

                      let chClass = 'text-[var(--text-secondary)]';
                      if (b === undefined) {
                        chClass = 'text-[var(--text-disabled)]';
                      } else if (matchKind === 'active') {
                        chClass =
                          'bg-[var(--highlight-active-bg)] text-[var(--highlight-text)]';
                      } else if (matchKind === 'normal') {
                        chClass =
                          'bg-[var(--highlight-bg)] text-[var(--highlight-text)]';
                      } else if (isSelected) {
                        chClass =
                          'bg-[var(--bg-selected)] text-[var(--text-primary)]';
                      } else if (b < 0x20 || b > 0x7e) {
                        chClass = 'text-[var(--text-disabled)]';
                      }

                      return (
                        <span
                          key={col}
                          onMouseDown={(e) => handleByteMouseDown(byteOffset, e)}
                          onMouseEnter={() => handleByteMouseEnter(byteOffset)}
                          className={`inline-block w-[8.2px] cursor-pointer text-center ${chClass}`}
                        >
                          {b !== undefined ? toAsciiChar(b) : ' '}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Selection & Action Footer Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          {selMin !== null && selMax !== null ? (
            <>
              <span className="font-mono-tabular text-[var(--text-primary)]">
                {t('bin.hex.selectionRange', {
                  start: formatHexAddr(selMin, addrWidth),
                  end: formatHexAddr(selMax, addrWidth),
                  size: formatBytes(selMax - selMin + 1),
                })}
              </span>
              <button
                type="button"
                onClick={() => setSelection(sessionId, null, null)}
                className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {t('bin.hex.clearSelection')}
              </button>
            </>
          ) : (
            <span className="font-mono-tabular text-[var(--text-muted)]">
              {summary
                ? `${formatBytes(summary.size)} (${summary.size.toLocaleString()} B)`
                : ''}
              {summary?.ihex_base_address !== null &&
              summary?.ihex_base_address !== undefined
                ? ` · ${t('bin.baseAddress')}: ${formatHexAddr(summary.ihex_base_address)}`
                : ''}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {summary?.source_format === 'ihex' && (
            <button
              type="button"
              onClick={() => void handleConvertHexToBin()}
              className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <FileOutput className="h-3 w-3" />
              <span>{t('bin.action.saveAsBin')}</span>
            </button>
          )}
          <button
            type="button"
            disabled={selMin === null || selMax === null}
            onClick={() => void handleExportSelectionBin()}
            className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <Download className="h-3 w-3" />
            <span>{t('bin.action.exportSelectionBin')}</span>
          </button>
          <button
            type="button"
            disabled={!summary}
            onClick={onExportCArray}
            className="inline-flex h-6 items-center gap-1 rounded border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-2 text-[11px] font-medium text-[var(--text-link)] hover:bg-[var(--accent-primary)] hover:text-[var(--text-inverse)] disabled:opacity-40"
          >
            <Code2 className="h-3 w-3" />
            <span>{t('bin.action.exportCArray')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import { useT } from '@/core/i18n';
import type { MemoryMapSegment } from '../types';
import { formatBytes, formatHexAddr } from '../utils/format';

export interface MemoryMapBarProps {
  segments: MemoryMapSegment[];
  baseAddress?: number;
  totalSize?: number;
  height?: number;
  showLegend?: boolean;
  showScale?: boolean;
  onSegmentClick?: (segment: MemoryMapSegment) => void;
  emptyLabel?: string;
  className?: string;
}

const DATA_PALETTE = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#06b6d4', // cyan
  '#f59e0b', // amber
  '#8b5cf6', // violet
  '#14b8a6', // teal
  '#6366f1', // indigo
  '#f97316', // orange
];

function pickDataColor(index: number): string {
  return DATA_PALETTE[index % DATA_PALETTE.length];
}

export const MemoryMapBar: React.FC<MemoryMapBarProps> = ({
  segments,
  baseAddress,
  totalSize,
  height = 38,
  showLegend = true,
  showScale = true,
  onSegmentClick,
  emptyLabel,
  className = '',
}) => {
  const t = useT();
  const [hovered, setHovered] = useState<{
    segment: MemoryMapSegment;
    xPct: number;
  } | null>(null);

  const layout = useMemo(() => {
    if (segments.length === 0) {
      const start = baseAddress ?? 0;
      const size = totalSize ?? 0;
      return {
        spanStart: start,
        spanEnd: start + size,
        spanSize: size,
        items: [] as Array<{
          segment: MemoryMapSegment;
          leftPct: number;
          widthPct: number;
          color: string;
          key: string;
        }>,
      };
    }

    let minStart = segments[0].start;
    let maxEnd = segments[0].end;
    for (const seg of segments) {
      if (seg.start < minStart) minStart = seg.start;
      if (seg.end > maxEnd) maxEnd = seg.end;
    }

    const spanStart = baseAddress !== undefined ? Math.min(baseAddress, minStart) : minStart;
    const minEnd =
      baseAddress !== undefined && totalSize !== undefined
        ? Math.max(maxEnd, baseAddress + totalSize)
        : maxEnd;
    const spanEnd = Math.max(minEnd, spanStart);
    const spanSize = Math.max(0, spanEnd - spanStart);

    const colorMap = new Map<string, string>();
    let dataIdx = 0;

    const sorted = [...segments].sort((a, b) => {
      const rank = (k: MemoryMapSegment['kind']) =>
        k === 'gap' ? 0 : k === 'data' ? 1 : 2;
      if (rank(a.kind) !== rank(b.kind)) return rank(a.kind) - rank(b.kind);
      return a.start - b.start;
    });

    const items = sorted.map((seg, idx) => {
      let color = 'transparent';
      if (seg.kind === 'data') {
        const idKey = seg.source_ids[0] ?? `${seg.label}-${idx}`;
        const existing = colorMap.get(idKey);
        if (existing) {
          color = existing;
        } else {
          color = pickDataColor(dataIdx++);
          colorMap.set(idKey, color);
        }
      } else if (seg.kind === 'overlap') {
        color = '#ef4444';
      }

      const leftPct = spanSize > 0 ? ((seg.start - spanStart) / spanSize) * 100 : 0;
      const rawWidthPct = spanSize > 0 ? ((seg.end - seg.start) / spanSize) * 100 : 0;
      return {
        segment: seg,
        leftPct: Math.max(0, Math.min(100, leftPct)),
        widthPct: Math.max(0, Math.min(100 - Math.max(0, leftPct), rawWidthPct)),
        color,
        key: `${seg.kind}-${seg.start}-${seg.end}-${idx}`,
      };
    });

    return { spanStart, spanEnd, spanSize, items };
  }, [segments, baseAddress, totalSize]);

  const hasOverlap = useMemo(
    () => segments.some((s) => s.kind === 'overlap'),
    [segments]
  );
  const hasGap = useMemo(() => segments.some((s) => s.kind === 'gap'), [segments]);
  const addrWidth = layout.spanEnd > 0xffffffff ? 10 : 8;
  const midAddr = Math.floor(layout.spanStart + layout.spanSize / 2);

  return (
    <div className={`space-y-1.5 select-none ${className}`}>
      {/* Proportional bar container */}
      <div className="relative">
        <div
          className="relative w-full overflow-hidden rounded border"
          style={{
            height: `${height}px`,
            backgroundColor: 'var(--bg-input)',
            borderColor: hasOverlap ? 'var(--status-error)' : 'var(--border-default)',
          }}
          onMouseLeave={() => setHovered(null)}
        >
          {layout.items.length === 0 || layout.spanSize === 0 ? (
            <div
              className="flex h-full items-center justify-center text-[11px]"
              style={{ color: 'var(--text-muted)' }}
            >
              {emptyLabel ?? t('common.none')}
            </div>
          ) : (
            layout.items.map((item) => {
              const { segment, leftPct, widthPct, color, key } = item;
              const isData = segment.kind === 'data';
              const isGap = segment.kind === 'gap';
              const isOverlap = segment.kind === 'overlap';
              const centerPct = leftPct + widthPct / 2;

              const style: React.CSSProperties = {
                left: `${leftPct}%`,
                width: `${widthPct}%`,
                minWidth: isOverlap ? '4px' : '2px',
                zIndex: isOverlap ? 30 : isData ? 20 : 10,
              };

              if (isData) {
                style.backgroundColor = color;
                style.borderRight = '1px solid rgba(255,255,255,0.25)';
              } else if (isGap) {
                style.backgroundImage =
                  'repeating-linear-gradient(-45deg, rgba(148,163,184,0.18) 0px, rgba(148,163,184,0.18) 5px, transparent 5px, transparent 10px)';
                style.borderRight = '1px solid var(--border-subtle)';
              } else {
                style.backgroundColor = 'rgba(239,68,68,0.72)';
                style.backgroundImage =
                  'repeating-linear-gradient(-45deg, rgba(255,255,255,0.25) 0px, rgba(255,255,255,0.25) 4px, transparent 4px, transparent 8px)';
                style.border = '1px solid #ef4444';
              }

              const showInlineLabel = !isGap && widthPct >= 10;

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSegmentClick?.(segment)}
                  onMouseEnter={() => setHovered({ segment, xPct: centerPct })}
                  onFocus={() => setHovered({ segment, xPct: centerPct })}
                  onBlur={() => setHovered(null)}
                  className={`absolute top-0 flex h-full items-center justify-center overflow-hidden px-1 text-[10px] font-medium transition-opacity hover:brightness-110 focus:outline-none ${
                    isOverlap ? 'eu-connecting-pulse' : ''
                  } ${onSegmentClick ? 'cursor-pointer' : 'cursor-default'}`}
                  style={style}
                  aria-label={`${segment.label} ${formatHexAddr(segment.start, addrWidth)}..${formatHexAddr(segment.end, addrWidth)}`}
                >
                  {showInlineLabel && (
                    <span className="truncate font-mono text-[10px] font-semibold text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.45)]">
                      {segment.label}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Hover Tooltip */}
        {hovered && (
          <div
            className="pointer-events-none absolute -top-2 z-50 w-max max-w-[300px] -translate-y-full rounded border px-2.5 py-1.5 text-[11px]"
            style={{
              left: `${Math.max(12, Math.min(88, hovered.xPct))}%`,
              transform: `translate(-${Math.max(12, Math.min(88, hovered.xPct))}%, -100%)`,
              backgroundColor: 'var(--bg-elevated)',
              borderColor:
                hovered.segment.kind === 'overlap'
                  ? 'var(--status-error)'
                  : 'var(--border-strong)',
              boxShadow: 'var(--shadow-md)',
              color: 'var(--text-primary)',
            }}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              <span
                className="inline-block h-2 w-2 shrink-0 rounded-sm"
                style={{
                  backgroundColor:
                    hovered.segment.kind === 'overlap'
                      ? 'var(--status-error)'
                      : hovered.segment.kind === 'gap'
                        ? 'var(--text-muted)'
                        : 'var(--accent-primary)',
                }}
              />
              <span className="truncate">{hovered.segment.label}</span>
              <span
                className="ml-1 rounded px-1 py-0 text-[9px] uppercase"
                style={{
                  backgroundColor:
                    hovered.segment.kind === 'overlap'
                      ? 'var(--status-error-bg)'
                      : hovered.segment.kind === 'gap'
                        ? 'var(--bg-hover)'
                        : 'var(--accent-primary-soft)',
                  color:
                    hovered.segment.kind === 'overlap'
                      ? 'var(--status-error)'
                      : hovered.segment.kind === 'gap'
                        ? 'var(--text-muted)'
                        : 'var(--accent-primary)',
                }}
              >
                {hovered.segment.kind === 'data'
                  ? t('bin.merge.segData')
                  : hovered.segment.kind === 'gap'
                    ? t('bin.merge.segGap')
                    : t('bin.merge.segOverlap')}
              </span>
            </div>
            <div
              className="font-mono-tabular mt-0.5 text-[10px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              [{formatHexAddr(hovered.segment.start, addrWidth)} ..{' '}
              {formatHexAddr(hovered.segment.end, addrWidth)})
            </div>
            <div
              className="font-mono-tabular text-[10px]"
              style={{ color: 'var(--text-muted)' }}
            >
              {t('bin.size')}: {formatBytes(hovered.segment.size)} (
              {hovered.segment.size.toLocaleString()} B)
            </div>
          </div>
        )}
      </div>

      {/* Address scale */}
      {showScale && layout.spanSize > 0 && (
        <div
          className="font-mono-tabular flex items-center justify-between text-[10px]"
          style={{ color: 'var(--text-muted)' }}
        >
          <span>{formatHexAddr(layout.spanStart, addrWidth)}</span>
          <span>{formatHexAddr(midAddr, addrWidth)}</span>
          <span>{formatHexAddr(layout.spanEnd, addrWidth)}</span>
        </div>
      )}

      {/* Legend */}
      {showLegend && (
        <div
          className="flex flex-wrap items-center gap-3 text-[10px]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: '#3b82f6' }}
            />
            {t('bin.merge.segData')}
          </span>
          <span className="flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-2.5 rounded-sm border"
              style={{
                borderColor: 'var(--border-default)',
                backgroundImage:
                  'repeating-linear-gradient(-45deg, rgba(148,163,184,0.3) 0px, rgba(148,163,184,0.3) 2px, transparent 2px, transparent 4px)',
              }}
            />
            {t('bin.merge.segGap')}
            {!hasGap && <span style={{ color: 'var(--text-muted)' }}>(0)</span>}
          </span>
          {(hasOverlap || segments.length > 0) && (
            <span
              className="flex items-center gap-1.5"
              style={{ color: hasOverlap ? 'var(--status-error)' : 'var(--text-muted)' }}
            >
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm border"
                style={{
                  borderColor: '#ef4444',
                  backgroundColor: 'rgba(239,68,68,0.65)',
                }}
              />
              {t('bin.merge.segOverlap')}
            </span>
          )}
        </div>
      )}
    </div>
  );
};

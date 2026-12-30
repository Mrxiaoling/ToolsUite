import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { useT } from '@/core/i18n';
import { useThemeStore } from '@/core/theme/useThemeStore';
import {
  logicalToRingIndex,
  readSampleAt,
  readTimestampAt,
  useWaveformStore,
} from '../store/waveformStore';
import { MAX_WAVEFORM_CHANNELS, type WaveformSessionState } from '../types';

export interface WaveformCanvasHandle {
  getCanvas: () => HTMLCanvasElement | null;
}

interface WaveformCanvasProps {
  sessionId: string;
}

const PAD_LEFT = 62;
const PAD_RIGHT = 16;
const PAD_TOP = 16;
const PAD_BOTTOM = 28;

interface ThemePalette {
  bg: string;
  plotBg: string;
  grid: string;
  gridStrong: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  cursorA: string;
  cursorB: string;
  crosshair: string;
  tooltipBg: string;
}

function readThemePalette(): ThemePalette {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      bg: '#0b0e13',
      plotBg: '#0b0e13',
      grid: 'rgba(148,163,184,0.12)',
      gridStrong: 'rgba(148,163,184,0.24)',
      border: '#262f40',
      text: '#e6ebf2',
      textMuted: '#6f7f98',
      accent: '#3b82f6',
      cursorA: '#22d3ee',
      cursorB: '#f59e0b',
      crosshair: 'rgba(148,163,184,0.45)',
      tooltipBg: 'rgba(19,24,33,0.92)',
    };
  }
  const styles = getComputedStyle(document.documentElement);
  const isLight = document.documentElement.dataset.theme === 'light';
  const get = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;

  return {
    bg: get('--bg-terminal', isLight ? '#fafbfd' : '#0b0e13'),
    plotBg: get('--bg-terminal', isLight ? '#fafbfd' : '#0b0e13'),
    grid: isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.11)',
    gridStrong: isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(148, 163, 184, 0.22)',
    border: get('--border-default', isLight ? '#d3dae5' : '#262f40'),
    text: get('--text-primary', isLight ? '#0f172a' : '#e6ebf2'),
    textMuted: get('--text-muted', isLight ? '#64748b' : '#6f7f98'),
    accent: get('--accent-primary', isLight ? '#2563eb' : '#3b82f6'),
    cursorA: isLight ? '#0891b2' : '#22d3ee',
    cursorB: isLight ? '#d97706' : '#f59e0b',
    crosshair: isLight ? 'rgba(30, 41, 59, 0.35)' : 'rgba(203, 213, 225, 0.35)',
    tooltipBg: isLight ? 'rgba(255, 255, 255, 0.94)' : 'rgba(19, 24, 33, 0.92)',
  };
}

function formatAxisNumber(val: number): string {
  if (!Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  if (abs === 0) return '0';
  if (abs >= 10000 || abs < 0.001) return val.toExponential(2);
  if (abs >= 100) return val.toFixed(1);
  if (abs >= 1) return val.toFixed(2);
  return val.toFixed(3);
}

function formatDeltaTime(dtMs: number): string {
  const abs = Math.abs(dtMs);
  if (abs >= 1000) return `${(dtMs / 1000).toFixed(3)} s`;
  return `${dtMs.toFixed(1)} ms`;
}

function niceStep(range: number, targetTicks: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const rough = range / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm < 1.5) return 1 * mag;
  if (norm < 3) return 2 * mag;
  if (norm < 7) return 5 * mag;
  return 10 * mag;
}

function computeVisibleYRange(
  session: WaveformSessionState,
  startIdx: number,
  endIdx: number
): { yMin: number; yMax: number } {
  if (!session.yAuto) {
    return { yMin: session.yMin, yMax: session.yMax };
  }

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  const { channelBuffers, channels, headIndex, sampleCount, maxPoints } = session;
  const span = Math.max(1, endIdx - startIdx);
  const stride = span > 2000 ? Math.floor(span / 2000) : 1;

  for (let ch = 0; ch < MAX_WAVEFORM_CHANNELS; ch++) {
    if (!channels[ch].visible || !channels[ch].hasData) continue;
    const buf = channelBuffers[ch];
    for (let i = startIdx; i < endIdx; i += stride) {
      const ring = logicalToRingIndex(i, headIndex, sampleCount, maxPoints);
      const v = buf[ring];
      if (Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }

  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return { yMin: -2, yMax: 2 };
  }
  if (Math.abs(max - min) < 1e-9) {
    const pad = Math.max(1, Math.abs(min) * 0.1);
    return { yMin: min - pad, yMax: max + pad };
  }
  const pad = (max - min) * 0.08;
  return { yMin: min - pad, yMax: max + pad };
}

type DragMode =
  | { kind: 'none' }
  | { kind: 'pan'; startX: number; startY: number; viewStart: number; viewEnd: number; yMin: number; yMax: number }
  | { kind: 'cursorA' }
  | { kind: 'cursorB' };

export const WaveformCanvas = forwardRef<WaveformCanvasHandle, WaveformCanvasProps>(
  function WaveformCanvas({ sessionId }, ref) {
    const t = useT();
    const theme = useThemeStore((s) => s.theme);
    const session = useWaveformStore((s) => s.sessions[sessionId]);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const rafRef = useRef<number | null>(null);
    const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
    const paletteRef = useRef<ThemePalette>(readThemePalette());
    const lastYRangeRef = useRef<{ yMin: number; yMax: number }>({ yMin: -2, yMax: 2 });
    const dragRef = useRef<DragMode>({ kind: 'none' });
    const hoverRef = useRef<{ active: boolean; x: number; y: number; logicalIdx: number }>({
      active: false,
      x: 0,
      y: 0,
      logicalIdx: -1,
    });

    const [hoverReadout, setHoverReadout] = useState<{
      x: number;
      y: number;
      logicalIdx: number;
      relTimeMs: number;
      items: { name: string; color: string; value: number }[];
    } | null>(null);

    const [cursorReadout, setCursorReadout] = useState<{
      idxA: number;
      idxB: number;
      deltaSamples: number;
      deltaMs: number;
      rows: { name: string; color: string; valA: number; valB: number; deltaY: number }[];
    } | null>(null);

    useImperativeHandle(ref, () => ({
      getCanvas: () => canvasRef.current,
    }));

    useEffect(() => {
      paletteRef.current = readThemePalette();
      scheduleDraw();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [theme]);

    const getPlotRect = useCallback(() => {
      const { width, height } = sizeRef.current;
      return {
        x: PAD_LEFT,
        y: PAD_TOP,
        w: Math.max(10, width - PAD_LEFT - PAD_RIGHT),
        h: Math.max(10, height - PAD_TOP - PAD_BOTTOM),
      };
    }, []);

    const draw = useCallback(() => {
      rafRef.current = null;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const s = useWaveformStore.getState().sessions[sessionId];
      const { width, height } = sizeRef.current;
      if (width <= 0 || height <= 0) return;

      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const pal = paletteRef.current;
      const plot = getPlotRect();

      // Clear background
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, width, height);

      const sampleCount = s?.sampleCount ?? 0;
      const startIdx = s ? Math.max(0, Math.min(s.viewStart, Math.max(0, sampleCount - 1))) : 0;
      const endIdx = s
        ? Math.max(startIdx + (sampleCount > 1 ? 1 : 0), Math.min(s.viewEnd, sampleCount))
        : 0;
      const visibleCount = Math.max(1, endIdx - startIdx);

      const { yMin, yMax } = s
        ? computeVisibleYRange(s, startIdx, endIdx)
        : { yMin: -2, yMax: 2 };
      lastYRangeRef.current = { yMin, yMax };

      const ySpan = Math.max(1e-9, yMax - yMin);
      const mapX = (logicalIdx: number) =>
        plot.x + ((logicalIdx - startIdx) / Math.max(1, visibleCount - 1)) * plot.w;
      const mapY = (val: number) => plot.y + plot.h - ((val - yMin) / ySpan) * plot.h;

      // Grid & Y ticks
      ctx.font = '11px "JetBrains Mono", Consolas, ui-monospace, monospace';
      ctx.textBaseline = 'middle';

      const yStep = niceStep(ySpan, Math.max(4, Math.floor(plot.h / 56)));
      const yFirstTick = Math.ceil(yMin / yStep) * yStep;
      ctx.lineWidth = 1;

      for (let v = yFirstTick; v <= yMax + yStep * 0.001; v += yStep) {
        const py = Math.round(mapY(v)) + 0.5;
        if (py < plot.y - 1 || py > plot.y + plot.h + 1) continue;
        const isZero = Math.abs(v) < yStep * 0.001;
        ctx.strokeStyle = isZero ? pal.gridStrong : pal.grid;
        ctx.beginPath();
        ctx.moveTo(plot.x, py);
        ctx.lineTo(plot.x + plot.w, py);
        ctx.stroke();

        ctx.fillStyle = pal.textMuted;
        ctx.textAlign = 'right';
        ctx.fillText(formatAxisNumber(isZero ? 0 : v), plot.x - 8, py);
      }

      // X grid & ticks (relative time in seconds/ms or sample index)
      const xTickTarget = Math.max(4, Math.floor(plot.w / 120));
      const xStep = Math.max(1, Math.round(niceStep(visibleCount, xTickTarget)));
      const xFirst = Math.ceil(startIdx / xStep) * xStep;
      const baseTs = s && sampleCount > 0 ? readTimestampAt(s, 0) : 0;

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let idx = xFirst; idx < endIdx; idx += xStep) {
        const px = Math.round(mapX(idx)) + 0.5;
        if (px < plot.x || px > plot.x + plot.w) continue;
        ctx.strokeStyle = pal.grid;
        ctx.beginPath();
        ctx.moveTo(px, plot.y);
        ctx.lineTo(px, plot.y + plot.h);
        ctx.stroke();

        ctx.fillStyle = pal.textMuted;
        if (s && sampleCount > 0) {
          const dtSec = (readTimestampAt(s, idx) - baseTs) / 1000;
          ctx.fillText(`${dtSec.toFixed(dtSec >= 100 ? 0 : 1)}s`, px, plot.y + plot.h + 7);
        } else {
          ctx.fillText(String(idx), px, plot.y + plot.h + 7);
        }
      }

      // Plot border
      ctx.strokeStyle = pal.border;
      ctx.strokeRect(plot.x + 0.5, plot.y + 0.5, plot.w - 1, plot.h - 1);

      // Waveforms (clipped to plot rect)
      if (s && sampleCount > 1) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(plot.x, plot.y, plot.w, plot.h);
        ctx.clip();

        ctx.lineWidth = 1.75;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        const useBucketDecimation = visibleCount > plot.w * 2;
        const { channelBuffers, channels, headIndex, maxPoints } = s;

        for (let ch = 0; ch < MAX_WAVEFORM_CHANNELS; ch++) {
          const meta = channels[ch];
          if (!meta.visible || !meta.hasData) continue;

          const buf = channelBuffers[ch];
          ctx.strokeStyle = meta.color;
          ctx.beginPath();

          if (!useBucketDecimation) {
            let started = false;
            for (let i = startIdx; i < endIdx; i++) {
              const ring = logicalToRingIndex(i, headIndex, sampleCount, maxPoints);
              const val = buf[ring];
              if (!Number.isFinite(val)) {
                started = false;
                continue;
              }
              const px = mapX(i);
              const py = mapY(val);
              if (!started) {
                ctx.moveTo(px, py);
                started = true;
              } else {
                ctx.lineTo(px, py);
              }
            }
          } else {
            // Min/max envelope per pixel column so spikes never vanish at 50k pts
            const cols = Math.floor(plot.w);
            let started = false;
            for (let col = 0; col < cols; col++) {
              const i0 = startIdx + Math.floor((col / cols) * visibleCount);
              const i1 = Math.min(
                endIdx,
                startIdx + Math.ceil(((col + 1) / cols) * visibleCount)
              );
              let minV = Number.POSITIVE_INFINITY;
              let maxV = Number.NEGATIVE_INFINITY;
              for (let i = i0; i < i1; i++) {
                const ring = logicalToRingIndex(i, headIndex, sampleCount, maxPoints);
                const val = buf[ring];
                if (Number.isFinite(val)) {
                  if (val < minV) minV = val;
                  if (val > maxV) maxV = val;
                }
              }
              if (!Number.isFinite(minV)) {
                started = false;
                continue;
              }
              const px = plot.x + col;
              if (!started) {
                ctx.moveTo(px, mapY(minV));
                started = true;
              } else {
                ctx.lineTo(px, mapY(minV));
              }
              if (maxV !== minV) {
                ctx.lineTo(px, mapY(maxV));
              }
            }
          }

          ctx.stroke();
        }

        // Dual cursors A & B
        if (s.cursorEnabled) {
          const drawCursor = (idx: number, color: string, label: string) => {
            const cx = Math.round(mapX(idx)) + 0.5;
            if (cx < plot.x || cx > plot.x + plot.w) return;
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(cx, plot.y);
            ctx.lineTo(cx, plot.y + plot.h);
            ctx.stroke();
            ctx.setLineDash([]);

            // Handle pill
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.roundRect(cx - 10, plot.y + 2, 20, 16, 4);
            ctx.fill();
            ctx.fillStyle = '#0b0e13';
            ctx.font = 'bold 10px "Inter", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, cx, plot.y + 10);
            ctx.restore();
          };
          drawCursor(s.cursorA, pal.cursorA, 'A');
          drawCursor(s.cursorB, pal.cursorB, 'B');
        }

        // Hover crosshair
        if (hoverRef.current.active && dragRef.current.kind === 'none') {
          const hx = Math.round(mapX(hoverRef.current.logicalIdx)) + 0.5;
          if (hx >= plot.x && hx <= plot.x + plot.w) {
            ctx.save();
            ctx.strokeStyle = pal.crosshair;
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(hx, plot.y);
            ctx.lineTo(hx, plot.y + plot.h);
            ctx.stroke();
            ctx.setLineDash([]);

            // Highlight dots on curves at hovered sample
            for (let ch = 0; ch < MAX_WAVEFORM_CHANNELS; ch++) {
              const meta = channels[ch];
              if (!meta.visible || !meta.hasData) continue;
              const val = readSampleAt(s, ch, hoverRef.current.logicalIdx);
              if (!Number.isFinite(val)) continue;
              const hy = mapY(val);
              ctx.fillStyle = meta.color;
              ctx.beginPath();
              ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = pal.bg;
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
            ctx.restore();
          }
        }

        ctx.restore();
      }
    }, [getPlotRect, sessionId]);

    const scheduleDraw = useCallback(() => {
      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(draw);
    }, [draw]);

    // Trigger draw whenever session dataVersion or viewport/cursor state updates
    useEffect(() => {
      scheduleDraw();
      if (session && session.cursorEnabled && session.sampleCount > 1) {
        const idxA = Math.max(0, Math.min(session.sampleCount - 1, Math.round(session.cursorA)));
        const idxB = Math.max(0, Math.min(session.sampleCount - 1, Math.round(session.cursorB)));
        const tsA = readTimestampAt(session, idxA);
        const tsB = readTimestampAt(session, idxB);
        const rows = session.channels
          .filter((ch) => ch.hasData && ch.visible)
          .slice(0, 6)
          .map((ch) => {
            const valA = readSampleAt(session, ch.index, idxA);
            const valB = readSampleAt(session, ch.index, idxB);
            return {
              name: ch.name,
              color: ch.color,
              valA,
              valB,
              deltaY: valB - valA,
            };
          });
        setCursorReadout({
          idxA,
          idxB,
          deltaSamples: idxB - idxA,
          deltaMs: tsB - tsA,
          rows,
        });
      } else {
        setCursorReadout(null);
      }
    }, [session, session?.dataVersion, scheduleDraw]);

    // Observe container resize
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const updateSize = () => {
        const rect = container.getBoundingClientRect();
        sizeRef.current = { width: rect.width, height: rect.height };
        scheduleDraw();
      };
      updateSize();
      const ro = new ResizeObserver(updateSize);
      ro.observe(container);
      return () => {
        ro.disconnect();
        if (rafRef.current !== null) {
          window.cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
      };
    }, [scheduleDraw]);

    const xToLogical = useCallback(
      (clientX: number): number => {
        const canvas = canvasRef.current;
        const s = useWaveformStore.getState().sessions[sessionId];
        if (!canvas || !s || s.sampleCount <= 1) return 0;
        const rect = canvas.getBoundingClientRect();
        const plot = getPlotRect();
        const px = clientX - rect.left;
        const frac = Math.max(0, Math.min(1, (px - plot.x) / plot.w));
        const span = Math.max(1, s.viewEnd - s.viewStart - 1);
        return Math.round(s.viewStart + frac * span);
      },
      [getPlotRect, sessionId]
    );

    const handleWheel = useCallback(
      (e: React.WheelEvent<HTMLCanvasElement>) => {
        const s = useWaveformStore.getState().sessions[sessionId];
        if (!s || s.sampleCount < 2) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        const plot = getPlotRect();

        if (e.shiftKey) {
          // Y-axis zoom centered at pointer Y
          const { yMin, yMax } = lastYRangeRef.current;
          const py = e.clientY - rect.top;
          const yFrac = Math.max(0, Math.min(1, (plot.y + plot.h - py) / plot.h));
          const anchor = yMin + yFrac * (yMax - yMin);
          const factor = e.deltaY > 0 ? 1.18 : 0.85;
          const newSpan = Math.max(1e-6, (yMax - yMin) * factor);
          useWaveformStore
            .getState()
            .setYBounds(sessionId, anchor - yFrac * newSpan, anchor + (1 - yFrac) * newSpan);
          return;
        }

        // X-axis zoom centered at pointer X
        const px = e.clientX - rect.left;
        const xFrac = Math.max(0, Math.min(1, (px - plot.x) / plot.w));
        const oldSpan = Math.max(2, s.viewEnd - s.viewStart);
        const anchor = s.viewStart + xFrac * oldSpan;
        const factor = e.deltaY > 0 ? 1.25 : 0.8;
        const newSpan = Math.max(10, Math.min(s.sampleCount, Math.round(oldSpan * factor)));
        let newStart = Math.round(anchor - xFrac * newSpan);
        let newEnd = newStart + newSpan;
        if (newStart < 0) {
          newStart = 0;
          newEnd = Math.min(s.sampleCount, newSpan);
        }
        if (newEnd > s.sampleCount) {
          newEnd = s.sampleCount;
          newStart = Math.max(0, newEnd - newSpan);
        }
        const followLive = newEnd >= s.sampleCount - 1;
        useWaveformStore.getState().setViewport(sessionId, newStart, newEnd, followLive);
      },
      [getPlotRect, sessionId]
    );

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLCanvasElement>) => {
        if (e.button !== 0) return;
        const s = useWaveformStore.getState().sessions[sessionId];
        if (!s || s.sampleCount < 2) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const plot = getPlotRect();
        const px = e.clientX - rect.left;

        // Check if grabbing cursor A or B
        if (s.cursorEnabled) {
          const span = Math.max(1, s.viewEnd - s.viewStart - 1);
          const ax = plot.x + ((s.cursorA - s.viewStart) / span) * plot.w;
          const bx = plot.x + ((s.cursorB - s.viewStart) / span) * plot.w;
          if (Math.abs(px - ax) <= 10) {
            dragRef.current = { kind: 'cursorA' };
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
          if (Math.abs(px - bx) <= 10) {
            dragRef.current = { kind: 'cursorB' };
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }
        }

        const { yMin, yMax } = lastYRangeRef.current;
        dragRef.current = {
          kind: 'pan',
          startX: e.clientX,
          startY: e.clientY,
          viewStart: s.viewStart,
          viewEnd: s.viewEnd,
          yMin,
          yMax,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      [getPlotRect, sessionId]
    );

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLCanvasElement>) => {
        const s = useWaveformStore.getState().sessions[sessionId];
        if (!s || s.sampleCount < 2) return;
        const plot = getPlotRect();
        const drag = dragRef.current;

        if (drag.kind === 'cursorA') {
          const idx = xToLogical(e.clientX);
          useWaveformStore.getState().setCursorPositions(sessionId, idx, s.cursorB);
          return;
        }
        if (drag.kind === 'cursorB') {
          const idx = xToLogical(e.clientX);
          useWaveformStore.getState().setCursorPositions(sessionId, s.cursorA, idx);
          return;
        }
        if (drag.kind === 'pan') {
          const dx = e.clientX - drag.startX;
          const dy = e.clientY - drag.startY;
          const span = drag.viewEnd - drag.viewStart;
          const deltaSamples = Math.round((-dx / plot.w) * span);
          let newStart = drag.viewStart + deltaSamples;
          let newEnd = newStart + span;
          if (newStart < 0) {
            newStart = 0;
            newEnd = Math.min(s.sampleCount, span);
          }
          if (newEnd > s.sampleCount) {
            newEnd = s.sampleCount;
            newStart = Math.max(0, newEnd - span);
          }
          useWaveformStore
            .getState()
            .setViewport(sessionId, newStart, newEnd, newEnd >= s.sampleCount - 1);

          if (!s.yAuto && Math.abs(dy) > 2) {
            const ySpan = drag.yMax - drag.yMin;
            const shiftY = (dy / plot.h) * ySpan;
            useWaveformStore
              .getState()
              .setYBounds(sessionId, drag.yMin + shiftY, drag.yMax + shiftY);
          }
          return;
        }

        // Hover crosshair update
        const rect = e.currentTarget.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        if (px < plot.x || px > plot.x + plot.w || py < plot.y || py > plot.y + plot.h) {
          hoverRef.current.active = false;
          setHoverReadout(null);
          scheduleDraw();
          return;
        }

        const logicalIdx = xToLogical(e.clientX);
        hoverRef.current = { active: true, x: px, y: py, logicalIdx };
        const baseTs = readTimestampAt(s, 0);
        const relTimeMs = readTimestampAt(s, logicalIdx) - baseTs;
        const items = s.channels
          .filter((ch) => ch.hasData && ch.visible)
          .slice(0, 8)
          .map((ch) => ({
            name: ch.name,
            color: ch.color,
            value: readSampleAt(s, ch.index, logicalIdx),
          }))
          .filter((it) => Number.isFinite(it.value));

        setHoverReadout({ x: px, y: py, logicalIdx, relTimeMs, items });
        scheduleDraw();
      },
      [getPlotRect, scheduleDraw, sessionId, xToLogical]
    );

    const handlePointerUp = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
      dragRef.current = { kind: 'none' };
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
    }, []);

    const handlePointerLeave = useCallback(() => {
      hoverRef.current.active = false;
      setHoverReadout(null);
      scheduleDraw();
    }, [scheduleDraw]);

    const handleDoubleClick = useCallback(() => {
      useWaveformStore.getState().resetView(sessionId);
    }, [sessionId]);

    const isEmpty = !session || session.sampleCount === 0;

    return (
      <div
        ref={containerRef}
        className="relative flex-1 min-w-0 min-h-0 overflow-hidden select-none"
        style={{ backgroundColor: 'var(--bg-terminal)' }}
      >
        <canvas
          ref={canvasRef}
          className="block w-full h-full cursor-crosshair"
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          onDoubleClick={handleDoubleClick}
        />

        {isEmpty && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
            <div
              className="rounded-md border px-4 py-2.5 text-xs text-center max-w-md"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-secondary)',
                boxShadow: 'var(--shadow-sm)',
              }}
            >
              {t('waveform.emptyHint')}
            </div>
          </div>
        )}

        {/* Dual cursor ΔX / ΔY floating readout */}
        {cursorReadout && !isEmpty && (
          <div
            className="absolute top-3 right-5 z-10 rounded-md border px-3 py-2 text-[11px] font-mono-tabular shadow-md min-w-[210px]"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
              opacity: 0.94,
            }}
          >
            <div
              className="flex items-center justify-between gap-3 pb-1 mb-1 border-b text-[10px]"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
            >
              <span>
                {t('waveform.cursorA')}: #{cursorReadout.idxA} · {t('waveform.cursorB')}: #{cursorReadout.idxB}
              </span>
              <span className="font-semibold" style={{ color: 'var(--accent-cyan)' }}>
                {t('waveform.deltaX')}: {formatDeltaTime(cursorReadout.deltaMs)} ({cursorReadout.deltaSamples})
              </span>
            </div>
            <div className="space-y-0.5">
              {cursorReadout.rows.map((r) => (
                <div key={r.name} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 truncate max-w-[90px]">
                    <span
                      className="inline-block w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: r.color }}
                    />
                    <span className="truncate">{r.name}</span>
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {formatAxisNumber(r.valA)} → {formatAxisNumber(r.valB)}
                  </span>
                  <span className="font-semibold">
                    {t('waveform.deltaY')} {formatAxisNumber(r.deltaY)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Hover crosshair readout */}
        {hoverReadout && hoverReadout.items.length > 0 && !isEmpty && (
          <div
            className="pointer-events-none absolute z-10 rounded-md border px-2.5 py-1.5 text-[11px] font-mono-tabular shadow-sm"
            style={{
              left:
                hoverReadout.x + 170 > sizeRef.current.width
                  ? Math.max(8, hoverReadout.x - 165)
                  : hoverReadout.x + 14,
              top: Math.max(8, Math.min(sizeRef.current.height - 160, hoverReadout.y + 12)),
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
              opacity: 0.93,
            }}
          >
            <div
              className="text-[10px] mb-1 pb-0.5 border-b"
              style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
            >
              #{hoverReadout.logicalIdx} · {(hoverReadout.relTimeMs / 1000).toFixed(3)}s
            </div>
            <div className="space-y-0.5">
              {hoverReadout.items.map((it) => (
                <div key={it.name} className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5 truncate max-w-[90px]">
                    <span
                      className="inline-block w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: it.color }}
                    />
                    <span className="truncate">{it.name}</span>
                  </span>
                  <span className="font-semibold">{formatAxisNumber(it.value)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }
);

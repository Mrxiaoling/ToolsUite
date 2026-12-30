import { useEffect, useMemo, useRef, useState } from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import {
  Crosshair,
  Download,
  Image as ImageIcon,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  Settings2,
  Trash2,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import { subscribeStreamData } from '@/core/stream-bus';
import { useRttSessionStore } from '@/tools/rtt/store/rttSessionStore';
import { useSerialSessionStore } from '@/tools/serial/store/serialSessionStore';
import { formatWaveformError, waveformExportCsv, waveformExportPng } from '../api';
import { CustomFrameParser } from '../parsers/customFrame';
import { FireWaterParser } from '../parsers/fireWater';
import { JustFloatParser } from '../parsers/justFloat';
import { extractRowsForExport, useWaveformStore } from '../store/waveformStore';
import {
  WAVEFORM_HISTORY_OPTIONS,
  type WaveformHistoryOption,
  type WaveformProtocol,
  type WaveformSource,
} from '../types';
import { ChannelLegendSidebar } from './ChannelLegendSidebar';
import { CustomFrameModal } from './CustomFrameModal';
import { ParamTunerBar } from './ParamTunerBar';
import { WaveformCanvas, type WaveformCanvasHandle } from './WaveformCanvas';

export interface WaveformToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

function serializeSource(source: WaveformSource): string {
  if (source.kind === 'mock') return 'mock';
  if (source.kind === 'serial') return `serial:${source.sessionId}`;
  return `rtt:${source.sessionId}:${source.channel}`;
}

function parseSource(value: string): WaveformSource {
  if (value === 'mock') return { kind: 'mock' };
  if (value.startsWith('serial:')) {
    return { kind: 'serial', sessionId: value.slice('serial:'.length) };
  }
  if (value.startsWith('rtt:')) {
    const rest = value.slice('rtt:'.length);
    const sep = rest.lastIndexOf(':');
    const sid = sep > 0 ? rest.slice(0, sep) : rest;
    const ch = sep > 0 ? Number(rest.slice(sep + 1)) || 0 : 0;
    return { kind: 'rtt', sessionId: sid, channel: ch };
  }
  return { kind: 'mock' };
}

export function WaveformToolPanel({
  sessionId,
}: WaveformToolPanelProps) {
  const t = useT();
  const canvasRef = useRef<WaveformCanvasHandle | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [statusNote, setStatusNote] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const ensureSession = useWaveformStore((s) => s.ensureSession);
  const session = useWaveformStore((s) => s.sessions[sessionId]);
  const setSource = useWaveformStore((s) => s.setSource);
  const setProtocol = useWaveformStore((s) => s.setProtocol);
  const setCustomConfig = useWaveformStore((s) => s.setCustomConfig);
  const setMaxPoints = useWaveformStore((s) => s.setMaxPoints);
  const setPaused = useWaveformStore((s) => s.setPaused);
  const clearData = useWaveformStore((s) => s.clearData);
  const resetView = useWaveformStore((s) => s.resetView);
  const setCursorEnabled = useWaveformStore((s) => s.setCursorEnabled);

  const serialSessions = useSerialSessionStore((s) => s.sessions);
  const rttSessions = useRttSessionStore((s) => s.sessions);

  useEffect(() => {
    ensureSession(sessionId);
  }, [ensureSession, sessionId]);

  // Clear ephemeral status toast after 3.5s
  useEffect(() => {
    if (!statusNote) return;
    const timer = window.setTimeout(() => setStatusNote(null), 3500);
    return () => window.clearTimeout(timer);
  }, [statusNote]);

  // Built-in realistic 50 Hz Mock signal generator (sine / cosine / damped PID step response)
  useEffect(() => {
    if (!session || session.source.kind !== 'mock') return;
    let tick = 0;
    const timer = window.setInterval(() => {
      const store = useWaveformStore.getState();
      const cur = store.sessions[sessionId];
      if (!cur || cur.paused || cur.source.kind !== 'mock') return;

      const tSec = tick * 0.02;
      const cycle = tSec % 4.0;
      const target = cycle < 0.4 ? 0 : 1.0;
      const tau = Math.max(0, cycle - 0.4);
      // Underdamped 2nd-order PID step response
      const pidResp =
        cycle < 0.4
          ? 0
          : 1.0 -
            Math.exp(-2.6 * tau) *
              (Math.cos(6.5 * tau) + (2.6 / 6.5) * Math.sin(6.5 * tau));

      const sine = Math.sin(2 * Math.PI * 0.8 * tSec);
      const cosine = Math.cos(2 * Math.PI * 0.8 * tSec) * 0.75;
      const noise = (Math.sin(tSec * 47.3) + Math.cos(tSec * 91.7)) * 0.015;

      store.pushSample(
        sessionId,
        [sine, cosine, pidResp + noise, target],
        Date.now(),
        ['sine', 'cosine', 'pid_resp', 'setpoint']
      );
      tick++;
    }, 20);

    return () => window.clearInterval(timer);
  }, [session?.source.kind, sessionId]);

  // Zero-conflict stream-bus subscription for Serial / RTT sources
  useEffect(() => {
    if (!session || session.source.kind === 'mock') return;
    const src = session.source;
    const fireWater = new FireWaterParser();
    const justFloat = new JustFloatParser();
    const customFrame = new CustomFrameParser(session.customConfig);

    const unsubscribe = subscribeStreamData((packet) => {
      if (src.kind === 'serial') {
        if (packet.sourceType !== 'serial' || packet.sessionId !== src.sessionId) return;
      } else {
        if (
          packet.sourceType !== 'rtt' ||
          packet.sessionId !== src.sessionId ||
          (packet.channel ?? 0) !== src.channel
        ) {
          return;
        }
      }

      const store = useWaveformStore.getState();
      const cur = store.sessions[sessionId];
      if (!cur || cur.paused) return;

      let parsed =
        cur.protocol === 'firewater'
          ? packet.bytes.length > 0
            ? fireWater.pushBytes(packet.bytes)
            : packet.text
              ? fireWater.pushText(packet.text)
              : []
          : cur.protocol === 'justfloat'
            ? justFloat.pushBytes(packet.bytes)
            : customFrame.pushBytes(packet.bytes);

      if (parsed.length > 0) {
        const ts = packet.timestampMs || Date.now();
        store.pushSamplesBatch(
          sessionId,
          parsed.map((p) => ({ ...p, timestampMs: ts }))
        );
      }
    });

    return () => {
      unsubscribe();
      fireWater.reset();
      justFloat.reset();
      customFrame.reset();
    };
  }, [session?.source, session?.protocol, session?.customConfig, sessionId]);

  const sourceOptions = useMemo(() => {
    const serialList = Object.values(serialSessions).map((s) => ({
      value: `serial:${s.sessionId}`,
      label: `${t('waveform.sourceSerial')}: ${s.targetLabel}${s.status === 'connected' || s.status === 'listening' ? ' ●' : ''}`,
    }));
    const rttList: { value: string; label: string }[] = [];
    for (const r of Object.values(rttSessions)) {
      const channels = r.upChannels.length > 0 ? r.upChannels : [{ number: 0, name: 'Terminal' }];
      for (const ch of channels) {
        rttList.push({
          value: `rtt:${r.sessionId}:${ch.number}`,
          label: `${t('waveform.sourceRtt')}: ${r.targetLabel} CH${ch.number}${r.status === 'connected' ? ' ●' : ''}`,
        });
      }
    }
    return { serialList, rttList };
  }, [rttSessions, serialSessions, t]);

  const handleExportCsv = async () => {
    const cur = useWaveformStore.getState().sessions[sessionId];
    if (!cur || cur.sampleCount === 0) return;
    try {
      const targetPath = await save({
        defaultPath: `waveform_${Date.now()}.csv`,
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      });
      if (!targetPath) return;
      const { headers, rows, timestampsMs } = extractRowsForExport(cur);
      const written = await waveformExportCsv(targetPath, headers, rows, timestampsMs);
      setStatusNote({ kind: 'ok', text: `CSV saved (${written} B)` });
    } catch (err) {
      setStatusNote({ kind: 'err', text: formatWaveformError(err) });
    }
  };

  const handleExportPng = async () => {
    const canvas = canvasRef.current?.getCanvas();
    if (!canvas) return;
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const targetPath = await save({
        defaultPath: `waveform_${Date.now()}.png`,
        filters: [{ name: 'PNG Image', extensions: ['png'] }],
      });
      if (!targetPath) return;
      const written = await waveformExportPng(targetPath, dataUrl);
      setStatusNote({ kind: 'ok', text: `PNG saved (${written} B)` });
    } catch (err) {
      setStatusNote({ kind: 'err', text: formatWaveformError(err) });
    }
  };

  if (!session) return null;

  return (
    <div
      className="w-full h-full flex flex-col min-w-0 min-h-0 overflow-hidden"
      style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--text-primary)' }}
    >
      {/* Top toolbar */}
      <div
        className="shrink-0 flex flex-wrap items-center gap-2 px-2.5 py-1.5 border-b"
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Source */}
        <label className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span>{t('waveform.source')}</span>
          <select
            value={serializeSource(session.source)}
            onChange={(e) => setSource(sessionId, parseSource(e.target.value))}
            className="rounded border px-2 py-0.5 text-[11px] max-w-[220px]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="mock">{t('waveform.sourceMock')}</option>
            {sourceOptions.serialList.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
            {sourceOptions.rttList.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        {/* Protocol */}
        <div className="flex items-center gap-1">
          <select
            value={session.protocol}
            onChange={(e) => setProtocol(sessionId, e.target.value as WaveformProtocol)}
            disabled={session.source.kind === 'mock'}
            className="rounded border px-2 py-0.5 text-[11px] disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
            }}
            title={t('waveform.protocol')}
          >
            <option value="firewater">{t('waveform.firewater')}</option>
            <option value="justfloat">{t('waveform.justfloat')}</option>
            <option value="custom_frame">{t('waveform.customFrame')}</option>
          </select>
          {session.protocol === 'custom_frame' && (
            <button
              type="button"
              onClick={() => setCustomModalOpen(true)}
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] cursor-pointer hover:bg-[var(--bg-hover)]"
              style={{
                borderColor: 'var(--border-default)',
                color: 'var(--text-secondary)',
              }}
              title={t('waveform.customConfig')}
            >
              <Settings2 size={12} />
            </button>
          )}
        </div>

        {/* History depth */}
        <label className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span>{t('waveform.historyPoints')}</span>
          <select
            value={session.maxPoints}
            onChange={(e) =>
              setMaxPoints(sessionId, Number(e.target.value) as WaveformHistoryOption)
            }
            className="rounded border px-1.5 py-0.5 text-[11px] font-mono-tabular"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-primary)',
            }}
          >
            {WAVEFORM_HISTORY_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt >= 1000 ? `${opt / 1000}k` : opt}
              </option>
            ))}
          </select>
        </label>

        {/* Live rate & point count */}
        <div
          className="flex items-center gap-2 rounded border px-2 py-0.5 text-[11px] font-mono-tabular"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          <span>
            {t('waveform.sampleRate')}: {session.sampleRateHz.toFixed(1)} Hz
          </span>
          <span style={{ color: 'var(--border-strong)' }}>|</span>
          <span>
            {t('waveform.points')}: {session.sampleCount}/{session.maxPoints}
          </span>
        </div>

        {statusNote && (
          <span
            className="text-[11px] px-1.5"
            style={{
              color:
                statusNote.kind === 'ok'
                  ? 'var(--status-connected)'
                  : 'var(--status-error)',
            }}
          >
            {statusNote.text}
          </span>
        )}

        <div className="flex-1" />

        {/* Right action buttons */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setPaused(sessionId, !session.paused)}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer"
            style={{
              backgroundColor: session.paused
                ? 'var(--status-connecting-bg)'
                : 'var(--bg-surface)',
              borderColor: session.paused
                ? 'var(--status-connecting)'
                : 'var(--border-default)',
              color: session.paused ? 'var(--status-connecting)' : 'var(--text-primary)',
            }}
          >
            {session.paused ? <Play size={12} /> : <Pause size={12} />}
            <span>{session.paused ? t('waveform.resume') : t('waveform.pause')}</span>
          </button>

          <button
            type="button"
            onClick={() => clearData(sessionId)}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
            title={t('waveform.clear')}
          >
            <Trash2 size={12} />
            <span className="hidden xl:inline">{t('waveform.clear')}</span>
          </button>

          <button
            type="button"
            onClick={() => resetView(sessionId)}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
            title={t('waveform.resetView')}
          >
            <RotateCcw size={12} />
          </button>

          <button
            type="button"
            onClick={() => setCursorEnabled(sessionId, !session.cursorEnabled)}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer"
            style={{
              backgroundColor: session.cursorEnabled
                ? 'var(--accent-primary-soft)'
                : 'var(--bg-surface)',
              borderColor: session.cursorEnabled
                ? 'var(--accent-primary-border)'
                : 'var(--border-default)',
              color: session.cursorEnabled ? 'var(--accent-primary)' : 'var(--text-secondary)',
            }}
            title={t('waveform.cursors')}
          >
            <Crosshair size={12} />
            <span className="hidden xl:inline">{t('waveform.cursors')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportCsv()}
            disabled={session.sampleCount === 0}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer disabled:opacity-40 hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
            title={t('waveform.exportCsv')}
          >
            <Download size={12} />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportPng()}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
            title={t('waveform.exportPng')}
          >
            <ImageIcon size={12} />
            <span>PNG</span>
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            className="inline-flex items-center rounded border p-1 cursor-pointer hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
            title={t('waveform.channels')}
          >
            {sidebarOpen ? <PanelRightClose size={13} /> : <PanelRightOpen size={13} />}
          </button>
        </div>
      </div>

      {/* Main plot + right legend sidebar */}
      <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden">
        <WaveformCanvas ref={canvasRef} sessionId={sessionId} />
        {sidebarOpen && <ChannelLegendSidebar sessionId={sessionId} />}
      </div>

      {/* Bottom collapsible parameter tuner */}
      <ParamTunerBar sessionId={sessionId} />

      {/* CustomFrame modal */}
      {customModalOpen && (
        <CustomFrameModal
          initialConfig={session.customConfig}
          onApply={(cfg) => setCustomConfig(sessionId, cfg)}
          onClose={() => setCustomModalOpen(false)}
        />
      )}
    </div>
  );
}

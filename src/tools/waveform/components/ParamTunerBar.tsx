import { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Plus, Send, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useT } from '@/core/i18n';
import { rttSendDown } from '@/tools/rtt/api';
import { useRttSessionStore } from '@/tools/rtt/store/rttSessionStore';
import { serialSend } from '@/tools/serial/api';
import { useSerialSessionStore } from '@/tools/serial/store/serialSessionStore';
import { useWaveformStore } from '../store/waveformStore';
import type { WaveformTunerItem } from '../types';

interface ParamTunerBarProps {
  sessionId: string;
}

interface TunerTargetOption {
  key: string;
  kind: 'serial' | 'rtt';
  sessionId: string;
  label: string;
}

function formatTemplate(template: string, value: number): string {
  const formatted = Number.isInteger(value) ? String(value) : value.toFixed(4).replace(/\.?0+$/, '');
  return template
    .replace(/\{\{\s*val\s*\}\}/g, formatted)
    .replace(/\\r\\n/g, '\r\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r');
}

export function ParamTunerBar({ sessionId }: ParamTunerBarProps) {
  const t = useT();
  const session = useWaveformStore((s) => s.sessions[sessionId]);
  const setTunerExpanded = useWaveformStore((s) => s.setTunerExpanded);
  const addTunerItem = useWaveformStore((s) => s.addTunerItem);
  const updateTunerItem = useWaveformStore((s) => s.updateTunerItem);
  const removeTunerItem = useWaveformStore((s) => s.removeTunerItem);

  const serialSessions = useSerialSessionStore((s) => s.sessions);
  const rttSessions = useRttSessionStore((s) => s.sessions);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [globalTarget, setGlobalTarget] = useState<string>('');
  const [sendError, setSendError] = useState<string | null>(null);
  const lastLiveSendRef = useRef<Record<string, number>>({});

  const targets = useMemo<TunerTargetOption[]>(() => {
    const out: TunerTargetOption[] = [];
    for (const s of Object.values(serialSessions)) {
      if (s.status === 'connected' || s.status === 'listening') {
        out.push({
          key: `serial:${s.sessionId}`,
          kind: 'serial',
          sessionId: s.sessionId,
          label: `[Serial] ${s.targetLabel}`,
        });
      }
    }
    for (const r of Object.values(rttSessions)) {
      if (r.status === 'connected') {
        out.push({
          key: `rtt:${r.sessionId}`,
          kind: 'rtt',
          sessionId: r.sessionId,
          label: `[RTT] ${r.targetLabel}`,
        });
      }
    }
    return out;
  }, [rttSessions, serialSessions]);

  if (!session) return null;

  const activeTargetKey =
    (globalTarget && targets.some((tgt) => tgt.key === globalTarget) ? globalTarget : '') ||
    targets[0]?.key ||
    '';

  const sendItem = async (item: WaveformTunerItem, overrideValue?: number) => {
    const targetKey = item.targetKey || activeTargetKey;
    const target = targets.find((x) => x.key === targetKey);
    if (!target) {
      setSendError('No connected serial/RTT target');
      return;
    }
    const val = overrideValue ?? item.value;
    const payloadStr = formatTemplate(item.template, val);
    const bytes = Array.from(new TextEncoder().encode(payloadStr));
    try {
      setSendError(null);
      if (target.kind === 'serial') {
        await serialSend(target.sessionId, bytes, null);
      } else {
        await rttSendDown(target.sessionId, 0, bytes);
      }
    } catch (err) {
      setSendError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSliderChange = (item: WaveformTunerItem, val: number) => {
    updateTunerItem(sessionId, item.id, { value: val });
    if (item.live) {
      const now = Date.now();
      const prev = lastLiveSendRef.current[item.id] ?? 0;
      if (now - prev >= 60) {
        lastLiveSendRef.current[item.id] = now;
        void sendItem(item, val);
      }
    }
  };

  return (
    <div
      className="shrink-0 border-t"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Header bar */}
      <div
        className="flex items-center justify-between gap-2 px-3 h-8 border-b"
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderColor: session.tunerExpanded ? 'var(--border-subtle)' : 'transparent',
        }}
      >
        <button
          type="button"
          onClick={() => setTunerExpanded(sessionId, !session.tunerExpanded)}
          className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer hover:opacity-85"
          style={{ color: 'var(--text-primary)' }}
        >
          <SlidersHorizontal size={12} style={{ color: 'var(--accent-primary)' }} />
          <span>{t('waveform.tuner')}</span>
          <span style={{ color: 'var(--text-muted)' }}>({session.tunerItems.length})</span>
          {session.tunerExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>

        <div className="flex items-center gap-2">
          {sendError && (
            <span className="text-[10px] truncate max-w-[200px]" style={{ color: 'var(--status-error)' }}>
              {sendError}
            </span>
          )}
          <label className="flex items-center gap-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span>{t('waveform.tunerTarget')}</span>
            <select
              value={activeTargetKey}
              onChange={(e) => setGlobalTarget(e.target.value)}
              className="rounded border px-1.5 py-0.5 text-[11px] max-w-[210px]"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            >
              {targets.length === 0 ? (
                <option value="">{t('waveform.sourceNone')}</option>
              ) : (
                targets.map((tgt) => (
                  <option key={tgt.key} value={tgt.key}>
                    {tgt.label}
                  </option>
                ))
              )}
            </select>
          </label>
          <button
            type="button"
            onClick={() => addTunerItem(sessionId)}
            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] cursor-pointer hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            <Plus size={11} />
            <span>{t('waveform.tunerAdd')}</span>
          </button>
        </div>
      </div>

      {/* Expanded sliders */}
      {session.tunerExpanded && (
        <div className="px-3 py-2 flex flex-wrap gap-2.5 max-h-[180px] overflow-y-auto">
          {session.tunerItems.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                className="rounded-md border px-2.5 py-2 min-w-[240px] flex-1 max-w-[340px] space-y-1.5"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-default)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingId(isEditing ? null : item.id)}
                    className="text-[11px] font-semibold cursor-pointer hover:underline truncate"
                    style={{ color: 'var(--text-primary)' }}
                    title="Edit range & template"
                  >
                    {item.label}
                  </button>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="text-[11px] font-mono-tabular font-semibold"
                      style={{ color: 'var(--accent-primary)' }}
                    >
                      {item.value}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateTunerItem(sessionId, item.id, { live: !item.live })}
                      className="rounded px-1 py-0.5 text-[9px] border cursor-pointer"
                      style={{
                        backgroundColor: item.live
                          ? 'var(--accent-primary-soft)'
                          : 'transparent',
                        borderColor: item.live
                          ? 'var(--accent-primary-border)'
                          : 'var(--border-default)',
                        color: item.live ? 'var(--accent-primary)' : 'var(--text-muted)',
                      }}
                      title={t('waveform.tunerLive')}
                    >
                      LIVE
                    </button>
                    <button
                      type="button"
                      disabled={!activeTargetKey && !item.targetKey}
                      onClick={() => void sendItem(item)}
                      className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] border cursor-pointer disabled:opacity-40 hover:bg-[var(--bg-hover)]"
                      style={{
                        borderColor: 'var(--border-default)',
                        color: 'var(--text-primary)',
                      }}
                      title={t('waveform.tunerSend')}
                    >
                      <Send size={10} />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTunerItem(sessionId, item.id)}
                      className="p-0.5 rounded cursor-pointer hover:bg-[var(--bg-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                      title={t('waveform.tunerRemove')}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>

                <input
                  type="range"
                  min={item.min}
                  max={item.max}
                  step={item.step}
                  value={item.value}
                  onChange={(e) => handleSliderChange(item, Number(e.target.value))}
                  className="w-full h-1.5 cursor-pointer accent-[var(--accent-primary)]"
                />

                {isEditing && (
                  <div
                    className="grid grid-cols-4 gap-1 pt-1 border-t text-[10px]"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    <label className="col-span-2 flex flex-col gap-0.5">
                      <span>Label</span>
                      <input
                        value={item.label}
                        onChange={(e) =>
                          updateTunerItem(sessionId, item.id, { label: e.target.value })
                        }
                        className="rounded border px-1 py-0.5 text-[10px]"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span>Min</span>
                      <input
                        type="number"
                        step="any"
                        value={item.min}
                        onChange={(e) =>
                          updateTunerItem(sessionId, item.id, { min: Number(e.target.value) })
                        }
                        className="rounded border px-1 py-0.5 text-[10px] font-mono-tabular"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span>Max</span>
                      <input
                        type="number"
                        step="any"
                        value={item.max}
                        onChange={(e) =>
                          updateTunerItem(sessionId, item.id, { max: Number(e.target.value) })
                        }
                        className="rounded border px-1 py-0.5 text-[10px] font-mono-tabular"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5">
                      <span>Step</span>
                      <input
                        type="number"
                        step="any"
                        value={item.step}
                        onChange={(e) =>
                          updateTunerItem(sessionId, item.id, {
                            step: Math.max(0.0001, Number(e.target.value) || 1),
                          })
                        }
                        className="rounded border px-1 py-0.5 text-[10px] font-mono-tabular"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                    <label className="col-span-3 flex flex-col gap-0.5">
                      <span>{t('waveform.tunerTemplate')}</span>
                      <input
                        value={item.template}
                        onChange={(e) =>
                          updateTunerItem(sessionId, item.id, { template: e.target.value })
                        }
                        placeholder="kp={{val}}\r\n"
                        className="rounded border px-1 py-0.5 text-[10px] font-mono-tabular"
                        style={{
                          backgroundColor: 'var(--bg-input)',
                          borderColor: 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

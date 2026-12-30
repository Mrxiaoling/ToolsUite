import { useState } from 'react';
import { Eye, EyeOff, Lock, Unlock } from 'lucide-react';
import { useT } from '@/core/i18n';
import { useWaveformStore } from '../store/waveformStore';

interface ChannelLegendSidebarProps {
  sessionId: string;
}

function fmtStat(val: number): string {
  if (!Number.isFinite(val)) return '—';
  const abs = Math.abs(val);
  if (abs === 0) return '0';
  if (abs >= 10000 || abs < 0.001) return val.toExponential(1);
  if (abs >= 100) return val.toFixed(1);
  return val.toFixed(2);
}

export function ChannelLegendSidebar({ sessionId }: ChannelLegendSidebarProps) {
  const t = useT();
  const session = useWaveformStore((s) => s.sessions[sessionId]);
  const toggleChannelVisible = useWaveformStore((s) => s.toggleChannelVisible);
  const renameChannel = useWaveformStore((s) => s.renameChannel);
  const cycleChannelColor = useWaveformStore((s) => s.cycleChannelColor);
  const setAllChannelsVisible = useWaveformStore((s) => s.setAllChannelsVisible);
  const setYAuto = useWaveformStore((s) => s.setYAuto);
  const setYBounds = useWaveformStore((s) => s.setYBounds);

  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [yMinInput, setYMinInput] = useState('');
  const [yMaxInput, setYMaxInput] = useState('');

  if (!session) return null;

  const commitRename = (idx: number) => {
    if (editDraft.trim()) {
      renameChannel(sessionId, idx, editDraft);
    }
    setEditingIdx(null);
  };

  const applyYLock = () => {
    const parsedMin = Number(yMinInput === '' ? session.yMin : yMinInput);
    const parsedMax = Number(yMaxInput === '' ? session.yMax : yMaxInput);
    if (Number.isFinite(parsedMin) && Number.isFinite(parsedMax) && parsedMax > parsedMin) {
      setYBounds(sessionId, parsedMin, parsedMax);
    }
  };

  const allVisible = session.channels.every((c) => c.visible);

  return (
    <aside
      className="w-[248px] shrink-0 flex flex-col min-h-0 border-l"
      style={{
        backgroundColor: 'var(--bg-sidebar)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Y-Axis controls */}
      <div
        className="px-2.5 py-2 border-b space-y-1.5"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="text-[11px] font-semibold uppercase tracking-wide"
            style={{ color: 'var(--text-secondary)' }}
          >
            Y-Axis
          </span>
          <button
            type="button"
            onClick={() => {
              if (session.yAuto) {
                setYMinInput(String(session.yMin));
                setYMaxInput(String(session.yMax));
                setYAuto(sessionId, false);
              } else {
                setYAuto(sessionId, true);
              }
            }}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] border transition-colors cursor-pointer"
            style={{
              backgroundColor: session.yAuto
                ? 'var(--accent-primary-soft)'
                : 'var(--bg-surface)',
              borderColor: session.yAuto
                ? 'var(--accent-primary-border)'
                : 'var(--border-default)',
              color: session.yAuto ? 'var(--accent-primary)' : 'var(--text-secondary)',
            }}
          >
            {session.yAuto ? <Unlock size={11} /> : <Lock size={11} />}
            <span>{session.yAuto ? t('waveform.autoY') : t('waveform.lockY')}</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span>{t('waveform.yMin')}</span>
            <input
              type="number"
              step="any"
              disabled={session.yAuto}
              value={session.yAuto ? '' : yMinInput || String(session.yMin)}
              placeholder={String(session.yMin)}
              onChange={(e) => setYMinInput(e.target.value)}
              onBlur={applyYLock}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyYLock();
              }}
              className="w-full rounded border px-1.5 py-0.5 text-[11px] font-mono-tabular disabled:opacity-45"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            />
          </label>
          <label className="flex flex-col gap-0.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>
            <span>{t('waveform.yMax')}</span>
            <input
              type="number"
              step="any"
              disabled={session.yAuto}
              value={session.yAuto ? '' : yMaxInput || String(session.yMax)}
              placeholder={String(session.yMax)}
              onChange={(e) => setYMaxInput(e.target.value)}
              onBlur={applyYLock}
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyYLock();
              }}
              className="w-full rounded border px-1.5 py-0.5 text-[11px] font-mono-tabular disabled:opacity-45"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            />
          </label>
        </div>
      </div>

      {/* Channels header */}
      <div
        className="flex items-center justify-between px-2.5 py-1.5 border-b text-[11px]"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <span className="font-semibold uppercase tracking-wide" style={{ color: 'var(--text-secondary)' }}>
          {t('waveform.channels')}
        </span>
        <button
          type="button"
          onClick={() => setAllChannelsVisible(sessionId, !allVisible)}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] hover:bg-[var(--bg-hover)] cursor-pointer"
          style={{ color: 'var(--text-muted)' }}
          title={allVisible ? 'Hide all' : 'Show all'}
        >
          {allVisible ? <EyeOff size={11} /> : <Eye size={11} />}
          <span>{allVisible ? 'Hide' : 'Show'}</span>
        </button>
      </div>

      {/* Channel rows */}
      <div className="flex-1 min-h-0 overflow-y-auto divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
        {session.channels.map((ch) => {
          const isEditing = editingIdx === ch.index;
          return (
            <div
              key={ch.index}
              className="px-2.5 py-1.5 transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                opacity: ch.hasData ? (ch.visible ? 1 : 0.55) : 0.42,
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => toggleChannelVisible(sessionId, ch.index)}
                    className="p-0.5 rounded hover:bg-[var(--bg-active)] cursor-pointer shrink-0"
                    style={{ color: ch.visible ? 'var(--text-primary)' : 'var(--text-muted)' }}
                  >
                    {ch.visible ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => cycleChannelColor(sessionId, ch.index)}
                    className="w-2.5 h-2.5 rounded-full shrink-0 cursor-pointer ring-1 ring-black/20"
                    style={{ backgroundColor: ch.color }}
                    title="Cycle color"
                  />
                  {isEditing ? (
                    <input
                      autoFocus
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onBlur={() => commitRename(ch.index)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitRename(ch.index);
                        if (e.key === 'Escape') setEditingIdx(null);
                      }}
                      className="min-w-0 flex-1 rounded border px-1 py-0 text-[11px]"
                      style={{
                        backgroundColor: 'var(--bg-input)',
                        borderColor: 'var(--border-focus)',
                        color: 'var(--text-primary)',
                      }}
                    />
                  ) : (
                    <span
                      onDoubleClick={() => {
                        setEditingIdx(ch.index);
                        setEditDraft(ch.name);
                      }}
                      className="truncate text-[11px] font-medium cursor-text"
                      style={{ color: 'var(--text-primary)' }}
                      title={ch.name}
                    >
                      {ch.name}
                    </span>
                  )}
                </div>
                <span
                  className="text-[11px] font-mono-tabular font-semibold shrink-0"
                  style={{ color: ch.hasData ? ch.color : 'var(--text-disabled)' }}
                >
                  {ch.hasData ? fmtStat(ch.last) : '—'}
                </span>
              </div>

              {ch.hasData && (
                <div
                  className="mt-1 grid grid-cols-3 gap-1 text-[10px] font-mono-tabular pl-5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>
                    {t('waveform.min')}: {fmtStat(ch.min)}
                  </span>
                  <span>
                    {t('waveform.max')}: {fmtStat(ch.max)}
                  </span>
                  <span>
                    {t('waveform.avg')}: {fmtStat(ch.avg)}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

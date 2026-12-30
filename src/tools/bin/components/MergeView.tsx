import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import { open, save } from '@tauri-apps/plugin-dialog';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import { useT } from '@/core/i18n';
import {
  binDeleteMergePreset,
  binExecuteMerge,
  binListMergePresets,
  binPreviewMerge,
  binSaveMergePreset,
  formatApiError,
} from '../api';
import { createDefaultMergePlan, useBinToolkitStore } from '../store/binToolkitStore';
import type {
  BinMergePreset,
  MergeCrcOption,
  MergeExecuteResult,
  MergeInputItem,
  MergePreviewResult,
} from '../types';
import {
  formatBytes,
  formatHexAddr,
  formatHexByte,
  formatHexValue,
  parseOffsetOrSize,
} from '../utils/format';
import { MemoryMapBar } from './MemoryMapBar';

export interface MergeViewProps {
  sessionId: string;
  onOpenInInspector: (filePath: string) => void;
}

function getBaseName(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

function getParentDir(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx >= 0 ? filePath.slice(0, idx) : filePath;
}

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function parseHexByte(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const val = /^0[xX]/.test(trimmed)
    ? parseOffsetOrSize(trimmed)
    : /^[0-9a-fA-F]{1,2}$/.test(trimmed)
      ? Number.parseInt(trimmed, 16)
      : parseOffsetOrSize(trimmed);
  if (val === null || val < 0 || val > 255) return null;
  return val;
}

export const MergeView: React.FC<MergeViewProps> = ({ sessionId, onOpenInInspector }) => {
  const t = useT();
  const ensureSession = useBinToolkitStore((s) => s.ensureSession);
  const mergePlan = useBinToolkitStore(
    (s) => s.sessions[sessionId]?.mergePlan ?? createDefaultMergePlan()
  );
  const updateMergePlan = useBinToolkitStore((s) => s.updateMergePlan);

  useEffect(() => {
    ensureSession(sessionId);
  }, [sessionId, ensureSession]);

  // Presets
  const [presets, setPresets] = useState<BinMergePreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [showPresetInput, setShowPresetInput] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetStatus, setPresetStatus] = useState<{
    kind: 'ok' | 'err';
    msg: string;
  } | null>(null);

  // Raw text buffers for address/size inputs so users can type smoothly
  const [baseAddrText, setBaseAddrText] = useState(() =>
    formatHexAddr(mergePlan.base_address)
  );
  const [fillByteText, setFillByteText] = useState(
    () => `0x${formatHexByte(mergePlan.fill_byte)}`
  );
  const [targetSizeText, setTargetSizeText] = useState(() =>
    mergePlan.target_total_size !== null ? formatHexAddr(mergePlan.target_total_size) : ''
  );
  const [offsetDrafts, setOffsetDrafts] = useState<Record<string, string>>({});

  // Preview & execute state
  const [preview, setPreview] = useState<MergePreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const [executeError, setExecuteError] = useState<string | null>(null);
  const [result, setResult] = useState<MergeExecuteResult | null>(null);
  const [copiedSha, setCopiedSha] = useState(false);
  const reqSeqRef = useRef(0);

  // Load presets on mount
  useEffect(() => {
    let active = true;
    binListMergePresets()
      .then((list) => {
        if (active) setPresets(list);
      })
      .catch(() => {
        // Ignore preset load errors when running outside Tauri
      });
    return () => {
      active = false;
    };
  }, []);

  // Sync raw input text when plan changes externally (e.g. preset loaded)
  const syncDraftsFromPlan = useCallback((plan: typeof mergePlan) => {
    setBaseAddrText(formatHexAddr(plan.base_address));
    setFillByteText(`0x${formatHexByte(plan.fill_byte)}`);
    setTargetSizeText(
      plan.target_total_size !== null ? formatHexAddr(plan.target_total_size) : ''
    );
    const drafts: Record<string, string> = {};
    for (const item of plan.items) {
      drafts[item.id] = formatHexAddr(item.offset);
    }
    setOffsetDrafts(drafts);
  }, []);

  const enabledItems = useMemo(
    () => mergePlan.items.filter((i) => i.enabled),
    [mergePlan.items]
  );

  const runPreview = useCallback(async () => {
    if (enabledItems.length === 0) {
      setPreview(null);
      setPreviewError(null);
      setPreviewing(false);
      return;
    }
    const seq = ++reqSeqRef.current;
    setPreviewing(true);
    setPreviewError(null);
    try {
      const res = await binPreviewMerge(mergePlan);
      if (seq === reqSeqRef.current) {
        setPreview(res);
      }
    } catch (err) {
      if (seq === reqSeqRef.current) {
        setPreview(null);
        setPreviewError(formatApiError(err));
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setPreviewing(false);
      }
    }
  }, [enabledItems.length, mergePlan]);

  // Debounced auto-preview
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runPreview();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [runPreview]);

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    setPresetStatus(null);
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;
    updateMergePlan(sessionId, found.plan);
    syncDraftsFromPlan(found.plan);
    setResult(null);
  };

  const handleSavePreset = async () => {
    const name = presetNameDraft.trim();
    if (!name) return;
    setPresetStatus(null);
    try {
      const preset: BinMergePreset = {
        id:
          selectedPresetId && presets.some((p) => p.id === selectedPresetId && p.name === name)
            ? selectedPresetId
            : crypto.randomUUID(),
        name,
        plan: mergePlan,
        updated_at: new Date().toISOString(),
      };
      const updated = await binSaveMergePreset(preset);
      setPresets(updated);
      setSelectedPresetId(preset.id);
      setPresetNameDraft('');
      setShowPresetInput(false);
      setPresetStatus({ kind: 'ok', msg: t('common.save') + ': ' + name });
    } catch (err) {
      setPresetStatus({ kind: 'err', msg: formatApiError(err) });
    }
  };

  const handleDeletePreset = async () => {
    if (!selectedPresetId) return;
    setPresetStatus(null);
    try {
      const updated = await binDeleteMergePreset(selectedPresetId);
      setPresets(updated);
      setSelectedPresetId('');
    } catch (err) {
      setPresetStatus({ kind: 'err', msg: formatApiError(err) });
    }
  };

  const handleAddFiles = async () => {
    try {
      const picked = await open({
        multiple: true,
        filters: [
          { name: 'Firmware Images', extensions: ['bin', 'hex', 'ihex'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      if (paths.length === 0) return;

      const newItems: MergeInputItem[] = paths.map((path, idx) => {
        const id = crypto.randomUUID();
        const baseName = getBaseName(path);
        const offset =
          mergePlan.items.length === 0 && idx === 0 ? mergePlan.base_address : mergePlan.base_address;
        return {
          id,
          path,
          label: stripExt(baseName),
          offset,
          enabled: true,
        };
      });

      setOffsetDrafts((prev) => {
        const next = { ...prev };
        for (const item of newItems) {
          next[item.id] = formatHexAddr(item.offset);
        }
        return next;
      });

      updateMergePlan(sessionId, (prev) => ({
        ...prev,
        items: [...prev.items, ...newItems],
      }));
      setResult(null);
    } catch (err) {
      setExecuteError(formatApiError(err));
    }
  };

  const handleUpdateItem = (id: string, patch: Partial<MergeInputItem>) => {
    updateMergePlan(sessionId, (prev) => ({
      ...prev,
      items: prev.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
    setResult(null);
  };

  const handleMoveItem = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    updateMergePlan(sessionId, (prev) => {
      if (target < 0 || target >= prev.items.length) return prev;
      const next = [...prev.items];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, items: next };
    });
    setResult(null);
  };

  const handleRemoveItem = (id: string) => {
    updateMergePlan(sessionId, (prev) => ({
      ...prev,
      items: prev.items.filter((item) => item.id !== id),
    }));
    setOffsetDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setResult(null);
  };

  const baseAddrValid = parseOffsetOrSize(baseAddrText) !== null;
  const fillByteValid = parseHexByte(fillByteText) !== null;
  const targetSizeValid =
    targetSizeText.trim() === '' || parseOffsetOrSize(targetSizeText) !== null;

  const conflictCount = preview?.conflicts.length ?? 0;
  const canExecute =
    enabledItems.length > 0 &&
    conflictCount === 0 &&
    !previewing &&
    !previewError &&
    !executing &&
    baseAddrValid &&
    fillByteValid &&
    targetSizeValid;

  const handleExecute = async () => {
    if (!canExecute) return;
    setExecuteError(null);
    setResult(null);
    try {
      const outputPath = await save({
        defaultPath: 'merged.bin',
        filters: [
          { name: 'Binary Image', extensions: ['bin'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (!outputPath) return;

      setExecuting(true);
      const res = await binExecuteMerge(mergePlan, outputPath);
      setResult(res);
    } catch (err) {
      setExecuteError(formatApiError(err));
    } finally {
      setExecuting(false);
    }
  };

  const handleRevealOutput = async (path: string) => {
    try {
      await revealItemInDir(path);
    } catch {
      try {
        await openPath(getParentDir(path));
      } catch {
        // ignore opener errors
      }
    }
  };

  const handleCopySha = async (sha: string) => {
    try {
      await navigator.clipboard.writeText(sha);
      setCopiedSha(true);
      window.setTimeout(() => setCopiedSha(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const addrWidth =
    (preview ? preview.base_address + preview.total_size : mergePlan.base_address) >
    0xffffffff
      ? 10
      : 8;

  // Map segment start offset by source id for sequential display
  const computedOffsetById = useMemo(() => {
    const map = new Map<string, number>();
    if (!preview) return map;
    for (const seg of preview.segments) {
      if (seg.kind === 'data' && seg.source_ids[0]) {
        map.set(seg.source_ids[0], seg.start);
      }
    }
    return map;
  }, [preview]);

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--text-primary)' }}
    >
      {/* Top toolbar: Mode + Presets */}
      <div
        className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {/* Mode segmented toggle */}
        <div
          className="flex items-center rounded border p-0.5"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
          }}
        >
          {(['offset', 'sequential'] as const).map((m) => {
            const active = mergePlan.mode === m;
            return (
              <button
                key={m}
                type="button"
                onClick={() => updateMergePlan(sessionId, { mode: m })}
                className="rounded px-2.5 py-1 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent-primary)' : 'transparent',
                  color: active ? 'var(--text-inverse)' : 'var(--text-secondary)',
                }}
              >
                {m === 'offset' ? t('bin.merge.modeOffset') : t('bin.merge.modeSequential')}
              </button>
            );
          })}
        </div>

        <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-default)' }} />

        {/* Preset controls */}
        <select
          aria-label={t('bin.merge.preset')}
          value={selectedPresetId}
          onChange={(e) => handleSelectPreset(e.target.value)}
          className="h-7 max-w-[180px] rounded border px-2 text-xs"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-primary)',
          }}
        >
          <option value="">{t('bin.merge.selectPreset')}</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>

        {!showPresetInput ? (
          <button
            type="button"
            onClick={() => {
              const current = presets.find((p) => p.id === selectedPresetId);
              setPresetNameDraft(current?.name ?? '');
              setShowPresetInput(true);
            }}
            className="flex h-7 items-center gap-1 rounded border px-2 text-xs hover:brightness-110"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            <BookmarkPlus size={13} />
            {t('bin.merge.savePreset')}
          </button>
        ) : (
          <div className="flex items-center gap-1">
            <input
              type="text"
              value={presetNameDraft}
              onChange={(e) => setPresetNameDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSavePreset();
                if (e.key === 'Escape') setShowPresetInput(false);
              }}
              placeholder={t('bin.merge.presetNamePrompt')}
              autoFocus
              className="h-7 w-40 rounded border px-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-focus)',
                color: 'var(--text-primary)',
              }}
            />
            <button
              type="button"
              onClick={() => void handleSavePreset()}
              disabled={!presetNameDraft.trim()}
              className="h-7 rounded px-2 text-xs font-medium disabled:opacity-45"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--text-inverse)',
              }}
            >
              {t('common.save')}
            </button>
            <button
              type="button"
              onClick={() => setShowPresetInput(false)}
              className="h-7 rounded border px-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-secondary)',
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        )}

        {selectedPresetId && (
          <button
            type="button"
            onClick={() => void handleDeletePreset()}
            title={t('bin.merge.deletePreset')}
            className="flex h-7 w-7 items-center justify-center rounded border hover:brightness-110"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--status-error)',
            }}
          >
            <Trash2 size={13} />
          </button>
        )}

        {presetStatus && (
          <span
            className="text-[11px]"
            style={{
              color:
                presetStatus.kind === 'ok'
                  ? 'var(--status-connected)'
                  : 'var(--status-error)',
            }}
          >
            {presetStatus.msg}
          </span>
        )}

        <div className="flex-1" />

        <button
          type="button"
          onClick={() => void runPreview()}
          disabled={previewing || enabledItems.length === 0}
          className="flex h-7 items-center gap-1 rounded border px-2 text-xs hover:brightness-110 disabled:opacity-45"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <RefreshCw size={12} className={previewing ? 'animate-spin' : ''} />
          {t('bin.action.preview')}
        </button>

        <button
          type="button"
          onClick={() => void handleExecute()}
          disabled={!canExecute}
          title={conflictCount > 0 ? t('bin.merge.disabledByConflict') : undefined}
          className="flex h-7 items-center gap-1.5 rounded px-3 text-xs font-medium hover:brightness-110 disabled:opacity-45"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--text-inverse)',
          }}
        >
          <Save size={13} />
          {executing ? t('bin.merge.executing') : t('bin.merge.execute')}
        </button>
      </div>

      {/* Scrollable workspace body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {/* Input files section */}
        <section
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--card-bg)',
            borderColor: 'var(--border-default)',
          }}
        >
          <div
            className="flex items-center justify-between border-b px-3 py-2"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Layers size={13} style={{ color: 'var(--accent-primary)' }} />
              {t('bin.merge.inputFiles')}
              <span
                className="rounded-full px-1.5 py-0 font-mono text-[10px]"
                style={{
                  backgroundColor: 'var(--bg-hover)',
                  color: 'var(--text-secondary)',
                }}
              >
                {enabledItems.length}/{mergePlan.items.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleAddFiles()}
              className="flex h-6 items-center gap-1 rounded px-2 text-xs font-medium hover:brightness-110"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: 'var(--text-inverse)',
              }}
            >
              <Plus size={12} />
              {t('bin.action.addFile')}
            </button>
          </div>

          {mergePlan.items.length === 0 ? (
            <div
              className="px-4 py-6 text-center text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              {t('bin.merge.emptyInputs')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr
                    className="border-b text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <th className="w-10 px-2 py-1.5 text-center">
                      {t('bin.merge.colEnabled')}
                    </th>
                    <th className="w-36 px-2 py-1.5">{t('bin.merge.colLabel')}</th>
                    <th className="px-2 py-1.5">{t('bin.merge.colFile')}</th>
                    <th className="w-40 px-2 py-1.5">{t('bin.merge.colOffset')}</th>
                    <th className="w-28 px-2 py-1.5 text-right">
                      {t('bin.merge.colActions')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {mergePlan.items.map((item, idx) => {
                    const draft = offsetDrafts[item.id] ?? formatHexAddr(item.offset);
                    const draftValid = parseOffsetOrSize(draft) !== null;
                    const seqAddr = computedOffsetById.get(item.id);
                    return (
                      <tr
                        key={item.id}
                        className="border-b last:border-b-0"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          opacity: item.enabled ? 1 : 0.55,
                        }}
                      >
                        <td className="px-2 py-1.5 text-center">
                          <input
                            type="checkbox"
                            checked={item.enabled}
                            onChange={(e) =>
                              handleUpdateItem(item.id, { enabled: e.target.checked })
                            }
                            className="accent-blue-500"
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <input
                            type="text"
                            value={item.label}
                            onChange={(e) =>
                              handleUpdateItem(item.id, { label: e.target.value })
                            }
                            className="h-6 w-full rounded border px-1.5 text-xs"
                            style={{
                              backgroundColor: 'var(--bg-input)',
                              borderColor: 'var(--border-default)',
                              color: 'var(--text-primary)',
                            }}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="truncate font-mono text-[11px]"
                              title={item.path}
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {getBaseName(item.path)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenInInspector(item.path)}
                              title={t('bin.action.openInInspector')}
                              className="shrink-0 rounded p-0.5 hover:opacity-80"
                              style={{ color: 'var(--text-link)' }}
                            >
                              <ExternalLink size={11} />
                            </button>
                          </div>
                        </td>
                        <td className="px-2 py-1.5">
                          {mergePlan.mode === 'offset' ? (
                            <input
                              type="text"
                              value={draft}
                              onChange={(e) => {
                                const val = e.target.value;
                                setOffsetDrafts((prev) => ({ ...prev, [item.id]: val }));
                                const parsed = parseOffsetOrSize(val);
                                if (parsed !== null) {
                                  handleUpdateItem(item.id, { offset: parsed });
                                }
                              }}
                              onBlur={() => {
                                const parsed = parseOffsetOrSize(draft);
                                if (parsed !== null) {
                                  setOffsetDrafts((prev) => ({
                                    ...prev,
                                    [item.id]: formatHexAddr(parsed),
                                  }));
                                }
                              }}
                              placeholder="0x08000000"
                              className="font-mono-tabular h-6 w-full rounded border px-1.5 text-xs"
                              style={{
                                backgroundColor: 'var(--bg-input)',
                                borderColor: draftValid
                                  ? 'var(--border-default)'
                                  : 'var(--status-error)',
                                color: 'var(--text-primary)',
                              }}
                            />
                          ) : (
                            <span
                              className="font-mono-tabular text-[11px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {seqAddr !== undefined
                                ? formatHexAddr(seqAddr, addrWidth)
                                : '—'}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-1.5">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveItem(idx, -1)}
                              disabled={idx === 0}
                              title={t('bin.action.moveUp')}
                              className="flex h-6 w-6 items-center justify-center rounded border hover:brightness-110 disabled:opacity-30"
                              style={{
                                backgroundColor: 'var(--bg-panel)',
                                borderColor: 'var(--border-default)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveItem(idx, 1)}
                              disabled={idx === mergePlan.items.length - 1}
                              title={t('bin.action.moveDown')}
                              className="flex h-6 w-6 items-center justify-center rounded border hover:brightness-110 disabled:opacity-30"
                              style={{
                                backgroundColor: 'var(--bg-panel)',
                                borderColor: 'var(--border-default)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              <ArrowDown size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveItem(item.id)}
                              title={t('bin.action.remove')}
                              className="flex h-6 w-6 items-center justify-center rounded border hover:brightness-110"
                              style={{
                                backgroundColor: 'var(--bg-panel)',
                                borderColor: 'var(--border-default)',
                                color: 'var(--status-error)',
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Output options */}
        <section
          className="rounded-md border p-3"
          style={{
            backgroundColor: 'var(--card-bg)',
            borderColor: 'var(--border-default)',
          }}
        >
          <div className="mb-2 text-xs font-semibold">{t('bin.merge.options')}</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {/* Base Address */}
            <div className="space-y-1">
              <label
                className="block text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.baseAddress')}
              </label>
              <input
                type="text"
                value={baseAddrText}
                onChange={(e) => {
                  const val = e.target.value;
                  setBaseAddrText(val);
                  const parsed = parseOffsetOrSize(val);
                  if (parsed !== null) {
                    updateMergePlan(sessionId, { base_address: parsed });
                  }
                }}
                onBlur={() => {
                  const parsed = parseOffsetOrSize(baseAddrText);
                  if (parsed !== null) setBaseAddrText(formatHexAddr(parsed));
                }}
                className="font-mono-tabular h-7 w-full rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: baseAddrValid
                    ? 'var(--border-default)'
                    : 'var(--status-error)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            {/* Fill Byte */}
            <div className="space-y-1">
              <label
                className="block text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.fillByte')}
              </label>
              <div className="flex items-center gap-1">
                {[0xff, 0x00].map((b) => {
                  const active = mergePlan.fill_byte === b;
                  return (
                    <button
                      key={b}
                      type="button"
                      onClick={() => {
                        setFillByteText(`0x${formatHexByte(b)}`);
                        updateMergePlan(sessionId, { fill_byte: b });
                      }}
                      className="font-mono h-7 rounded border px-1.5 text-[11px]"
                      style={{
                        backgroundColor: active
                          ? 'var(--accent-primary-soft)'
                          : 'var(--bg-panel)',
                        borderColor: active
                          ? 'var(--accent-primary-border)'
                          : 'var(--border-default)',
                        color: active
                          ? 'var(--accent-primary)'
                          : 'var(--text-secondary)',
                      }}
                    >
                      0x{formatHexByte(b)}
                    </button>
                  );
                })}
                <input
                  type="text"
                  value={fillByteText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFillByteText(val);
                    const parsed = parseHexByte(val);
                    if (parsed !== null) {
                      updateMergePlan(sessionId, { fill_byte: parsed });
                    }
                  }}
                  className="font-mono-tabular h-7 w-full min-w-[56px] rounded border px-1.5 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: fillByteValid
                      ? 'var(--border-default)'
                      : 'var(--status-error)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>
            </div>

            {/* Alignment */}
            <div className="space-y-1">
              <label
                className="block text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.merge.alignment')}
              </label>
              <select
                value={mergePlan.alignment}
                onChange={(e) =>
                  updateMergePlan(sessionId, {
                    alignment: Number.parseInt(e.target.value, 10) || 1,
                  })
                }
                className="font-mono-tabular h-7 w-full rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value={1}>1 B</option>
                <option value={4}>4 B</option>
                <option value={256}>256 B</option>
                <option value={4096}>4096 B (4KB)</option>
              </select>
            </div>

            {/* Target Total Size */}
            <div className="space-y-1">
              <label
                className="block text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.merge.targetTotalSize')}
              </label>
              <input
                type="text"
                value={targetSizeText}
                onChange={(e) => {
                  const val = e.target.value;
                  setTargetSizeText(val);
                  if (val.trim() === '') {
                    updateMergePlan(sessionId, { target_total_size: null });
                    return;
                  }
                  const parsed = parseOffsetOrSize(val);
                  if (parsed !== null) {
                    updateMergePlan(sessionId, { target_total_size: parsed });
                  }
                }}
                placeholder={t('bin.merge.targetTotalSizeHint')}
                className="font-mono-tabular h-7 w-full rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: targetSizeValid
                    ? 'var(--border-default)'
                    : 'var(--status-error)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>

            {/* Append CRC */}
            <div className="space-y-1">
              <label
                className="block text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('bin.merge.appendCrc')}
              </label>
              <select
                value={mergePlan.append_crc}
                onChange={(e) =>
                  updateMergePlan(sessionId, {
                    append_crc: e.target.value as MergeCrcOption,
                  })
                }
                className="h-7 w-full rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="none">{t('bin.merge.crcNone')}</option>
                <option value="crc32_le">{t('bin.merge.crc32Le')}</option>
                <option value="crc32_be">{t('bin.merge.crc32Be')}</option>
              </select>
            </div>
          </div>
        </section>

        {/* Preview & errors */}
        {previewError && (
          <div
            className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--status-error-bg)',
              borderColor: 'var(--status-error)',
              color: 'var(--status-error)',
            }}
          >
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{previewError}</span>
          </div>
        )}

        {executeError && (
          <div
            className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--status-error-bg)',
              borderColor: 'var(--status-error)',
              color: 'var(--status-error)',
            }}
          >
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span>{executeError}</span>
          </div>
        )}

        {/* Conflict banner */}
        {preview && preview.conflicts.length > 0 && (
          <div
            className="space-y-1 rounded-md border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--status-error-bg)',
              borderColor: 'var(--status-error)',
              color: 'var(--status-error)',
            }}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle size={14} />
              {t('bin.merge.conflicts', { count: preview.conflicts.length })}
            </div>
            <ul className="font-mono-tabular ml-5 list-disc space-y-0.5 text-[11px]">
              {preview.conflicts.map((c, idx) => (
                <li key={idx}>
                  {c.message} [{formatHexAddr(c.start, addrWidth)}..
                  {formatHexAddr(c.end, addrWidth)}) ({formatBytes(c.end - c.start)})
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Warnings */}
        {preview && preview.warnings.length > 0 && (
          <div
            className="space-y-1 rounded-md border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--status-connecting-bg)',
              borderColor: 'var(--status-connecting)',
              color: 'var(--status-connecting)',
            }}
          >
            <div className="font-semibold">{t('bin.merge.warnings')}</div>
            <ul className="ml-5 list-disc space-y-0.5 text-[11px]">
              {preview.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Success card */}
        {result && (
          <div
            className="space-y-2 rounded-md border p-3 text-xs"
            style={{
              backgroundColor: 'var(--status-connected-bg)',
              borderColor: 'var(--status-connected)',
            }}
          >
            <div
              className="flex flex-wrap items-center justify-between gap-2 font-semibold"
              style={{ color: 'var(--status-connected)' }}
            >
              <span className="flex items-center gap-1.5">
                <CheckCircle2 size={15} />
                {t('bin.merge.success')}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleRevealOutput(result.output_path)}
                  className="flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium hover:brightness-110"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <FolderOpen size={12} />
                  {t('bin.action.revealInFolder')}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInInspector(result.output_path)}
                  className="flex h-6 items-center gap-1 rounded px-2 text-[11px] font-medium hover:brightness-110"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--text-inverse)',
                  }}
                >
                  <ExternalLink size={12} />
                  {t('bin.action.openInInspector')}
                </button>
              </div>
            </div>
            <div className="font-mono-tabular grid grid-cols-1 gap-1.5 text-[11px] md:grid-cols-2">
              <div className="md:col-span-2">
                <span style={{ color: 'var(--text-muted)' }}>
                  {t('bin.merge.outputPath')}:{' '}
                </span>
                <span className="break-all" style={{ color: 'var(--text-primary)' }}>
                  {result.output_path}
                </span>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>{t('bin.size')}: </span>
                <span style={{ color: 'var(--text-primary)' }}>
                  {formatBytes(result.total_size)} ({result.total_size.toLocaleString()} B)
                </span>
              </div>
              <div>
                <span style={{ color: 'var(--text-muted)' }}>CRC32: </span>
                <span style={{ color: 'var(--text-primary)' }}>
                  {formatHexValue(result.crc32, 8)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 md:col-span-2">
                <span style={{ color: 'var(--text-muted)' }}>SHA-256: </span>
                <span className="truncate" style={{ color: 'var(--text-primary)' }}>
                  {result.sha256}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopySha(result.sha256)}
                  className="shrink-0 rounded p-0.5 hover:opacity-80"
                  style={{ color: 'var(--text-secondary)' }}
                  title={t('common.copy')}
                >
                  {copiedSha ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Memory map & segment table */}
        <section
          className="space-y-3 rounded-md border p-3"
          style={{
            backgroundColor: 'var(--card-bg)',
            borderColor: 'var(--border-default)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold">{t('bin.merge.memoryMap')}</div>
            {preview && (
              <div
                className="font-mono-tabular flex flex-wrap items-center gap-3 text-[11px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>{t('bin.merge.payloadSize', { size: formatBytes(preview.payload_size) })}</span>
                <span>{t('bin.merge.totalSize', { size: formatBytes(preview.total_size) })}</span>
              </div>
            )}
          </div>

          <MemoryMapBar
            segments={preview?.segments ?? []}
            baseAddress={preview?.base_address ?? mergePlan.base_address}
            totalSize={preview?.total_size ?? 0}
            height={42}
            emptyLabel={t('bin.merge.emptyInputs')}
          />

          {preview && preview.segments.length > 0 && (
            <div
              className="overflow-x-auto rounded border"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr
                    className="border-b text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <th className="w-24 px-2 py-1.5">Type</th>
                    <th className="px-2 py-1.5">{t('bin.merge.colLabel')}</th>
                    <th className="w-32 px-2 py-1.5">Start</th>
                    <th className="w-32 px-2 py-1.5">End</th>
                    <th className="w-32 px-2 py-1.5 text-right">{t('bin.size')}</th>
                  </tr>
                </thead>
                <tbody className="font-mono-tabular text-[11px]">
                  {preview.segments.map((seg, idx) => (
                    <tr
                      key={`${seg.kind}-${seg.start}-${idx}`}
                      className="border-b last:border-b-0"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        backgroundColor:
                          seg.kind === 'overlap'
                            ? 'var(--status-error-bg)'
                            : undefined,
                      }}
                    >
                      <td className="px-2 py-1">
                        <span
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor:
                              seg.kind === 'overlap'
                                ? 'var(--status-error-bg)'
                                : seg.kind === 'gap'
                                  ? 'var(--bg-hover)'
                                  : 'var(--accent-primary-soft)',
                            color:
                              seg.kind === 'overlap'
                                ? 'var(--status-error)'
                                : seg.kind === 'gap'
                                  ? 'var(--text-muted)'
                                  : 'var(--accent-primary)',
                          }}
                        >
                          {seg.kind === 'data'
                            ? t('bin.merge.segData')
                            : seg.kind === 'gap'
                              ? t('bin.merge.segGap')
                              : t('bin.merge.segOverlap')}
                        </span>
                      </td>
                      <td className="px-2 py-1" style={{ color: 'var(--text-primary)' }}>
                        {seg.label}
                      </td>
                      <td className="px-2 py-1" style={{ color: 'var(--text-secondary)' }}>
                        {formatHexAddr(seg.start, addrWidth)}
                      </td>
                      <td className="px-2 py-1" style={{ color: 'var(--text-secondary)' }}>
                        {formatHexAddr(seg.end, addrWidth)}
                      </td>
                      <td
                        className="px-2 py-1 text-right"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {formatBytes(seg.size)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
} from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import { useT } from '@/core/i18n';
import {
  binDeleteSplitPreset,
  binExecuteSplit,
  binListSplitPresets,
  binPreviewSplit,
  binSaveSplitPreset,
  formatApiError,
} from '../api';
import { createDefaultSplitPlan, useBinToolkitStore } from '../store/binToolkitStore';
import type {
  BinSplitPreset,
  MemoryMapSegment,
  SplitExecuteResult,
  SplitMode,
  SplitPartitionDef,
  SplitPreviewResult,
} from '../types';
import {
  formatBytes,
  formatHexAddr,
  formatHexByte,
  formatHexValue,
  parseOffsetOrSize,
} from '../utils/format';
import { MemoryMapBar } from './MemoryMapBar';

export interface SplitViewProps {
  sessionId: string;
  initialSourcePath?: string | null;
  onOpenInInspector: (filePath: string) => void;
}

function getBaseName(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

function getParentDir(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return idx >= 0 ? filePath.slice(0, idx) : '';
}

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function isHexFile(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith('.hex') || lower.endsWith('.ihex');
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

const CHUNK_PRESETS: Array<{ label: string; bytes: number }> = [
  { label: '4KB', bytes: 4 * 1024 },
  { label: '64KB', bytes: 64 * 1024 },
  { label: '256KB', bytes: 256 * 1024 },
  { label: '1MB', bytes: 1024 * 1024 },
];

export const SplitView: React.FC<SplitViewProps> = ({
  sessionId,
  initialSourcePath,
  onOpenInInspector,
}) => {
  const t = useT();
  const ensureSession = useBinToolkitStore((s) => s.ensureSession);
  const splitPlan = useBinToolkitStore(
    (s) => s.sessions[sessionId]?.splitPlan ?? createDefaultSplitPlan()
  );
  const updateSplitPlan = useBinToolkitStore((s) => s.updateSplitPlan);

  useEffect(() => {
    ensureSession(sessionId);
  }, [sessionId, ensureSession]);

  // Seed source path from inspector if empty
  useEffect(() => {
    if (initialSourcePath && !splitPlan.source_path) {
      updateSplitPlan(sessionId, {
        source_path: initialSourcePath,
        output_prefix: splitPlan.output_prefix ?? stripExt(getBaseName(initialSourcePath)),
      });
      setOutputDir((prev) => prev || getParentDir(initialSourcePath));
    }
  }, [initialSourcePath, splitPlan.source_path, splitPlan.output_prefix, sessionId, updateSplitPlan]);

  // Presets
  const [presets, setPresets] = useState<BinSplitPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [showPresetInput, setShowPresetInput] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetStatus, setPresetStatus] = useState<{
    kind: 'ok' | 'err';
    msg: string;
  } | null>(null);

  // Output dir
  const [outputDir, setOutputDir] = useState(() =>
    splitPlan.source_path ? getParentDir(splitPlan.source_path) : ''
  );

  // Raw input text buffers
  const [baseAddrText, setBaseAddrText] = useState(() =>
    formatHexAddr(splitPlan.base_address)
  );
  const [chunkSizeText, setChunkSizeText] = useState(() =>
    splitPlan.chunk_size ? String(splitPlan.chunk_size) : '65536'
  );
  const [fillByteText, setFillByteText] = useState(
    () => `0x${formatHexByte(splitPlan.fill_byte)}`
  );
  const [trimByteText, setTrimByteText] = useState(
    () => `0x${formatHexByte(splitPlan.trim_byte)}`
  );
  const [sourceFillText, setSourceFillText] = useState(
    () => `0x${formatHexByte(splitPlan.source_fill_byte ?? 0xff)}`
  );
  const [partDrafts, setPartDrafts] = useState<
    Record<string, { offset: string; length: string }>
  >({});

  // Preview & execute state
  const [preview, setPreview] = useState<SplitPreviewResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [executing, setExecuting] = useState(false);
  const [executeError, setExecuteError] = useState<string | null>(null);
  const [result, setResult] = useState<SplitExecuteResult | null>(null);
  const reqSeqRef = useRef(0);

  // Load presets
  useEffect(() => {
    let active = true;
    binListSplitPresets()
      .then((list) => {
        if (active) setPresets(list);
      })
      .catch(() => {
        // Ignore outside Tauri
      });
    return () => {
      active = false;
    };
  }, []);

  const syncPartitionDrafts = useCallback((parts: SplitPartitionDef[]) => {
    const next: Record<string, { offset: string; length: string }> = {};
    for (const p of parts) {
      next[p.id] = {
        offset: formatHexAddr(p.offset),
        length: formatHexAddr(p.length),
      };
    }
    setPartDrafts(next);
  }, []);

  const runPreview = useCallback(async () => {
    if (!splitPlan.source_path) {
      setPreview(null);
      setPreviewError(null);
      setPreviewing(false);
      return;
    }
    const seq = ++reqSeqRef.current;
    setPreviewing(true);
    setPreviewError(null);
    try {
      const res = await binPreviewSplit(splitPlan);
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
  }, [splitPlan]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runPreview();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [runPreview]);

  const handlePickSource = async () => {
    try {
      const picked = await open({
        multiple: false,
        filters: [
          { name: 'Firmware Images', extensions: ['bin', 'hex', 'ihex'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (!picked || Array.isArray(picked)) return;
      updateSplitPlan(sessionId, {
        source_path: picked,
        output_prefix: stripExt(getBaseName(picked)),
      });
      if (!outputDir) {
        setOutputDir(getParentDir(picked));
      }
      setResult(null);
    } catch (err) {
      setExecuteError(formatApiError(err));
    }
  };

  const handlePickOutputDir = async () => {
    try {
      const picked = await open({ directory: true, multiple: false });
      if (!picked || Array.isArray(picked)) return;
      setOutputDir(picked);
    } catch (err) {
      setExecuteError(formatApiError(err));
    }
  };

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    setPresetStatus(null);
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;
    setBaseAddrText(formatHexAddr(found.base_address));
    syncPartitionDrafts(found.partitions);
    updateSplitPlan(sessionId, {
      base_address: found.base_address,
      partitions: found.partitions,
    });
    setResult(null);
  };

  const handleSavePreset = async () => {
    const name = presetNameDraft.trim();
    if (!name) return;
    setPresetStatus(null);
    try {
      const preset: BinSplitPreset = {
        id:
          selectedPresetId && presets.some((p) => p.id === selectedPresetId && p.name === name)
            ? selectedPresetId
            : crypto.randomUUID(),
        name,
        base_address: splitPlan.base_address,
        partitions: splitPlan.partitions,
        updated_at: new Date().toISOString(),
      };
      const updated = await binSaveSplitPreset(preset);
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
      const updated = await binDeleteSplitPreset(selectedPresetId);
      setPresets(updated);
      setSelectedPresetId('');
    } catch (err) {
      setPresetStatus({ kind: 'err', msg: formatApiError(err) });
    }
  };

  const handleAddPartition = () => {
    const last = splitPlan.partitions[splitPlan.partitions.length - 1];
    const nextOffset = last ? last.offset + last.length : splitPlan.base_address;
    const part: SplitPartitionDef = {
      id: crypto.randomUUID(),
      name: `part_${splitPlan.partitions.length + 1}`,
      offset: nextOffset,
      length: 0x10000,
    };
    setPartDrafts((prev) => ({
      ...prev,
      [part.id]: {
        offset: formatHexAddr(part.offset),
        length: formatHexAddr(part.length),
      },
    }));
    updateSplitPlan(sessionId, (prev) => ({
      ...prev,
      partitions: [...prev.partitions, part],
    }));
    setResult(null);
  };

  const handleUpdatePartition = (id: string, patch: Partial<SplitPartitionDef>) => {
    updateSplitPlan(sessionId, (prev) => ({
      ...prev,
      partitions: prev.partitions.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
    setResult(null);
  };

  const handleRemovePartition = (id: string) => {
    updateSplitPlan(sessionId, (prev) => ({
      ...prev,
      partitions: prev.partitions.filter((p) => p.id !== id),
    }));
    setPartDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setResult(null);
  };

  // Compute partition coverage segments for MemoryMapBar
  const coverageSegments = useMemo<MemoryMapSegment[]>(() => {
    if (splitPlan.mode !== 'partitions' || splitPlan.partitions.length === 0) return [];
    const base = splitPlan.base_address;
    const srcEnd = preview ? base + preview.source_size : 0;

    const sorted = [...splitPlan.partitions]
      .filter((p) => p.length > 0)
      .sort((a, b) => a.offset - b.offset);

    const segs: MemoryMapSegment[] = [];
    let cursor = base;

    for (const p of sorted) {
      const pStart = p.offset;
      const pEnd = p.offset + p.length;
      if (pStart > cursor) {
        segs.push({
          kind: 'gap',
          label: t('bin.merge.segGap'),
          start: cursor,
          end: pStart,
          size: pStart - cursor,
          source_ids: [],
        });
      } else if (pStart < cursor) {
        const ovEnd = Math.min(cursor, pEnd);
        segs.push({
          kind: 'overlap',
          label: `${p.name} (overlap)`,
          start: pStart,
          end: ovEnd,
          size: ovEnd - pStart,
          source_ids: [p.id],
        });
      }

      segs.push({
        kind: srcEnd > 0 && pEnd > srcEnd ? 'overlap' : 'data',
        label: p.name,
        start: pStart,
        end: pEnd,
        size: p.length,
        source_ids: [p.id],
      });

      if (pEnd > cursor) cursor = pEnd;
    }

    if (srcEnd > cursor) {
      segs.push({
        kind: 'gap',
        label: t('bin.merge.segGap'),
        start: cursor,
        end: srcEnd,
        size: srcEnd - cursor,
        source_ids: [],
      });
    }

    return segs;
  }, [splitPlan.mode, splitPlan.partitions, splitPlan.base_address, preview, t]);

  const baseAddrValid = parseOffsetOrSize(baseAddrText) !== null;
  const fillByteValid = parseHexByte(fillByteText) !== null;
  const trimByteValid = parseHexByte(trimByteText) !== null;
  const chunkSizeValid =
    splitPlan.mode !== 'fixed_size' ||
    ((parseOffsetOrSize(chunkSizeText) ?? 0) > 0);
  const canExecute =
    Boolean(splitPlan.source_path) &&
    Boolean(outputDir.trim()) &&
    (preview?.items.length ?? 0) > 0 &&
    !previewing &&
    !previewError &&
    !executing &&
    baseAddrValid &&
    fillByteValid &&
    trimByteValid &&
    chunkSizeValid;

  const handleExecute = async () => {
    if (!canExecute) return;
    setExecuteError(null);
    setResult(null);
    setExecuting(true);
    try {
      const res = await binExecuteSplit(splitPlan, outputDir.trim());
      setResult(res);
    } catch (err) {
      setExecuteError(formatApiError(err));
    } finally {
      setExecuting(false);
    }
  };

  const handleOpenDir = async (dir: string) => {
    try {
      await openPath(dir);
    } catch {
      try {
        await revealItemInDir(dir);
      } catch {
        // ignore opener errors
      }
    }
  };

  const addrWidth =
    splitPlan.base_address + (preview?.source_size ?? 0) > 0xffffffff ? 10 : 8;

  const modeTabs: Array<{ id: SplitMode; label: string }> = [
    { id: 'partitions', label: t('bin.split.modePartitions') },
    { id: 'fixed_size', label: t('bin.split.modeFixedSize') },
    { id: 'equal_parts', label: t('bin.split.modeEqualParts') },
    { id: 'trim_padding', label: t('bin.split.modeTrimPadding') },
  ];

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--text-primary)' }}
    >
      {/* Top bar: Source file + Base Address + Execute */}
      <div
        className="flex flex-wrap items-center gap-2 border-b px-3 py-2"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <button
          type="button"
          onClick={() => void handlePickSource()}
          className="flex h-7 items-center gap-1.5 rounded border px-2.5 text-xs font-medium hover:brightness-110"
          style={{
            backgroundColor: 'var(--bg-panel)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-primary)',
          }}
        >
          <FolderOpen size={13} style={{ color: 'var(--accent-primary)' }} />
          {t('bin.split.pickSource')}
        </button>

        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          {splitPlan.source_path ? (
            <>
              <span
                className="max-w-[260px] truncate font-mono font-medium"
                title={splitPlan.source_path}
                style={{ color: 'var(--text-primary)' }}
              >
                {getBaseName(splitPlan.source_path)}
              </span>
              {preview && (
                <span
                  className="font-mono-tabular rounded px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: 'var(--bg-hover)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {formatBytes(preview.source_size)}
                </span>
              )}
            </>
          ) : (
            <span style={{ color: 'var(--text-muted)' }}>{t('bin.split.noSource')}</span>
          )}
        </div>

        <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-default)' }} />

        <div className="flex items-center gap-1.5 text-xs">
          <label style={{ color: 'var(--text-secondary)' }}>{t('bin.baseAddress')}</label>
          <input
            type="text"
            value={baseAddrText}
            onChange={(e) => {
              const val = e.target.value;
              setBaseAddrText(val);
              const parsed = parseOffsetOrSize(val);
              if (parsed !== null) {
                updateSplitPlan(sessionId, { base_address: parsed });
              }
            }}
            onBlur={() => {
              const parsed = parseOffsetOrSize(baseAddrText);
              if (parsed !== null) setBaseAddrText(formatHexAddr(parsed));
            }}
            className="font-mono-tabular h-7 w-28 rounded border px-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: baseAddrValid
                ? 'var(--border-default)'
                : 'var(--status-error)',
              color: 'var(--text-primary)',
            }}
          />
        </div>

        {splitPlan.source_path && isHexFile(splitPlan.source_path) && (
          <div className="flex items-center gap-1.5 text-xs">
            <label style={{ color: 'var(--text-secondary)' }}>HEX {t('bin.fillByte')}</label>
            <input
              type="text"
              value={sourceFillText}
              onChange={(e) => {
                const val = e.target.value;
                setSourceFillText(val);
                const parsed = parseHexByte(val);
                if (parsed !== null) {
                  updateSplitPlan(sessionId, { source_fill_byte: parsed });
                }
              }}
              className="font-mono-tabular h-7 w-16 rounded border px-1.5 text-xs"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor:
                  parseHexByte(sourceFillText) !== null
                    ? 'var(--border-default)'
                    : 'var(--status-error)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        )}

        <div className="flex-1" />

        <button
          type="button"
          onClick={() => void runPreview()}
          disabled={previewing || !splitPlan.source_path}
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
          title={
            !splitPlan.source_path
              ? t('bin.split.noSource')
              : !outputDir.trim()
                ? t('bin.split.noOutputDir')
                : undefined
          }
          className="flex h-7 items-center gap-1.5 rounded px-3 text-xs font-medium hover:brightness-110 disabled:opacity-45"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--text-inverse)',
          }}
        >
          <Scissors size={13} />
          {executing ? t('bin.split.executing') : t('bin.split.execute')}
        </button>
      </div>

      {/* Mode tabs */}
      <div
        className="flex items-center gap-1 border-b px-3 pt-1.5"
        style={{
          backgroundColor: 'var(--bg-sidebar)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        {modeTabs.map((tab) => {
          const active = splitPlan.mode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                updateSplitPlan(sessionId, { mode: tab.id });
                setResult(null);
              }}
              className="rounded-t border-b-2 px-3 py-1.5 text-xs font-medium transition-colors"
              style={{
                borderBottomColor: active ? 'var(--accent-primary)' : 'transparent',
                backgroundColor: active ? 'var(--bg-panel)' : 'transparent',
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {/* Mode configuration card */}
        <section
          className="space-y-3 rounded-md border p-3"
          style={{
            backgroundColor: 'var(--card-bg)',
            borderColor: 'var(--border-default)',
          }}
        >
          {splitPlan.mode === 'partitions' && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={t('bin.split.preset')}
                  value={selectedPresetId}
                  onChange={(e) => handleSelectPreset(e.target.value)}
                  className="h-7 max-w-[180px] rounded border px-2 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="">{t('bin.split.selectPreset')}</option>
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
                    {t('bin.split.savePreset')}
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
                      placeholder={t('bin.split.presetNamePrompt')}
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
                    title={t('bin.split.deletePreset')}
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
                  onClick={handleAddPartition}
                  className="flex h-7 items-center gap-1 rounded px-2.5 text-xs font-medium hover:brightness-110"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: 'var(--text-inverse)',
                  }}
                >
                  <Plus size={12} />
                  {t('bin.split.addPartition')}
                </button>
              </div>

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
                      <th className="px-2 py-1.5">{t('bin.split.colPartName')}</th>
                      <th className="w-40 px-2 py-1.5">{t('bin.split.colPartOffset')}</th>
                      <th className="w-40 px-2 py-1.5">{t('bin.split.colPartLength')}</th>
                      <th className="w-24 px-2 py-1.5 text-right">{t('bin.size')}</th>
                      <th className="w-12 px-2 py-1.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {splitPlan.partitions.map((p) => {
                      const d = partDrafts[p.id] ?? {
                        offset: formatHexAddr(p.offset),
                        length: formatHexAddr(p.length),
                      };
                      const offOk = parseOffsetOrSize(d.offset) !== null;
                      const lenOk = (parseOffsetOrSize(d.length) ?? 0) > 0;
                      return (
                        <tr
                          key={p.id}
                          className="border-b last:border-b-0"
                          style={{ borderColor: 'var(--border-subtle)' }}
                        >
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={p.name}
                              onChange={(e) =>
                                handleUpdatePartition(p.id, { name: e.target.value })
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
                            <input
                              type="text"
                              value={d.offset}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPartDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: { ...d, offset: val },
                                }));
                                const parsed = parseOffsetOrSize(val);
                                if (parsed !== null) {
                                  handleUpdatePartition(p.id, { offset: parsed });
                                }
                              }}
                              className="font-mono-tabular h-6 w-full rounded border px-1.5 text-xs"
                              style={{
                                backgroundColor: 'var(--bg-input)',
                                borderColor: offOk
                                  ? 'var(--border-default)'
                                  : 'var(--status-error)',
                                color: 'var(--text-primary)',
                              }}
                            />
                          </td>
                          <td className="px-2 py-1.5">
                            <input
                              type="text"
                              value={d.length}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPartDrafts((prev) => ({
                                  ...prev,
                                  [p.id]: { ...d, length: val },
                                }));
                                const parsed = parseOffsetOrSize(val);
                                if (parsed !== null && parsed > 0) {
                                  handleUpdatePartition(p.id, { length: parsed });
                                }
                              }}
                              className="font-mono-tabular h-6 w-full rounded border px-1.5 text-xs"
                              style={{
                                backgroundColor: 'var(--bg-input)',
                                borderColor: lenOk
                                  ? 'var(--border-default)'
                                  : 'var(--status-error)',
                                color: 'var(--text-primary)',
                              }}
                            />
                          </td>
                          <td
                            className="font-mono-tabular px-2 py-1.5 text-right text-[11px]"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {formatBytes(p.length)}
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleRemovePartition(p.id)}
                              className="flex h-6 w-6 items-center justify-center rounded border hover:brightness-110"
                              style={{
                                backgroundColor: 'var(--bg-panel)',
                                borderColor: 'var(--border-default)',
                                color: 'var(--status-error)',
                              }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="space-y-1">
                <div
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('bin.split.coverage')}
                </div>
                <MemoryMapBar
                  segments={coverageSegments}
                  baseAddress={splitPlan.base_address}
                  totalSize={preview?.source_size ?? 0}
                  height={32}
                  showLegend
                />
              </div>
            </>
          )}

          {splitPlan.mode === 'fixed_size' && (
            <div className="flex flex-wrap items-end gap-4">
              <div className="space-y-1">
                <label
                  className="block text-[11px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('bin.split.chunkSize')}
                </label>
                <div className="flex items-center gap-1.5">
                  {CHUNK_PRESETS.map((preset) => {
                    const active = splitPlan.chunk_size === preset.bytes;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setChunkSizeText(preset.label);
                          updateSplitPlan(sessionId, { chunk_size: preset.bytes });
                        }}
                        className="font-mono h-7 rounded border px-2 text-xs"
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
                        {preset.label}
                      </button>
                    );
                  })}
                  <input
                    type="text"
                    value={chunkSizeText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setChunkSizeText(val);
                      const parsed = parseOffsetOrSize(val);
                      if (parsed !== null && parsed > 0) {
                        updateSplitPlan(sessionId, { chunk_size: parsed });
                      }
                    }}
                    placeholder="64KB"
                    className="font-mono-tabular h-7 w-28 rounded border px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: chunkSizeValid
                        ? 'var(--border-default)'
                        : 'var(--status-error)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
              </div>

              <label className="flex h-7 cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={splitPlan.pad_last_chunk}
                  onChange={(e) =>
                    updateSplitPlan(sessionId, { pad_last_chunk: e.target.checked })
                  }
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-secondary)' }}>
                  {t('bin.split.padLastChunk')}
                </span>
              </label>

              {splitPlan.pad_last_chunk && (
                <div className="space-y-1">
                  <label
                    className="block text-[11px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {t('bin.fillByte')}
                  </label>
                  <input
                    type="text"
                    value={fillByteText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFillByteText(val);
                      const parsed = parseHexByte(val);
                      if (parsed !== null) {
                        updateSplitPlan(sessionId, { fill_byte: parsed });
                      }
                    }}
                    className="font-mono-tabular h-7 w-20 rounded border px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: fillByteValid
                        ? 'var(--border-default)'
                        : 'var(--status-error)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {splitPlan.mode === 'equal_parts' && (
            <div className="flex flex-wrap items-end gap-4">
              <div className="space-y-1">
                <label
                  className="block text-[11px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('bin.split.partCount')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={256}
                  value={splitPlan.part_count ?? 2}
                  onChange={(e) => {
                    const n = Math.max(1, Number.parseInt(e.target.value, 10) || 1);
                    updateSplitPlan(sessionId, { part_count: n });
                  }}
                  className="font-mono-tabular h-7 w-24 rounded border px-2 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--text-primary)',
                  }}
                />
              </div>

              <label className="flex h-7 cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={splitPlan.pad_last_chunk}
                  onChange={(e) =>
                    updateSplitPlan(sessionId, { pad_last_chunk: e.target.checked })
                  }
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-secondary)' }}>
                  {t('bin.split.padLastChunk')}
                </span>
              </label>

              {splitPlan.pad_last_chunk && (
                <div className="space-y-1">
                  <label
                    className="block text-[11px]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {t('bin.fillByte')}
                  </label>
                  <input
                    type="text"
                    value={fillByteText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setFillByteText(val);
                      const parsed = parseHexByte(val);
                      if (parsed !== null) {
                        updateSplitPlan(sessionId, { fill_byte: parsed });
                      }
                    }}
                    className="font-mono-tabular h-7 w-20 rounded border px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: fillByteValid
                        ? 'var(--border-default)'
                        : 'var(--status-error)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {splitPlan.mode === 'trim_padding' && (
            <div className="flex flex-wrap items-end gap-4">
              <label className="flex h-7 cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={splitPlan.trim_leading}
                  onChange={(e) =>
                    updateSplitPlan(sessionId, { trim_leading: e.target.checked })
                  }
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-secondary)' }}>
                  {t('bin.split.trimLeading')}
                </span>
              </label>

              <label className="flex h-7 cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={splitPlan.trim_trailing}
                  onChange={(e) =>
                    updateSplitPlan(sessionId, { trim_trailing: e.target.checked })
                  }
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-secondary)' }}>
                  {t('bin.split.trimTrailing')}
                </span>
              </label>

              <div className="space-y-1">
                <label
                  className="block text-[11px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {t('bin.split.trimByte')}
                </label>
                <div className="flex items-center gap-1">
                  {[0xff, 0x00].map((b) => {
                    const active = splitPlan.trim_byte === b;
                    return (
                      <button
                        key={b}
                        type="button"
                        onClick={() => {
                          setTrimByteText(`0x${formatHexByte(b)}`);
                          updateSplitPlan(sessionId, { trim_byte: b });
                        }}
                        className="font-mono h-7 rounded border px-2 text-[11px]"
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
                    value={trimByteText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTrimByteText(val);
                      const parsed = parseHexByte(val);
                      if (parsed !== null) {
                        updateSplitPlan(sessionId, { trim_byte: parsed });
                      }
                    }}
                    className="font-mono-tabular h-7 w-20 rounded border px-2 text-xs"
                    style={{
                      backgroundColor: 'var(--bg-input)',
                      borderColor: trimByteValid
                        ? 'var(--border-default)'
                        : 'var(--status-error)',
                      color: 'var(--text-primary)',
                    }}
                  />
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Output prefix & output dir */}
        <section
          className="grid grid-cols-1 gap-3 rounded-md border p-3 md:grid-cols-3"
          style={{
            backgroundColor: 'var(--card-bg)',
            borderColor: 'var(--border-default)',
          }}
        >
          <div className="space-y-1">
            <label
              className="block text-[11px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {t('bin.split.outputPrefix')}
            </label>
            <input
              type="text"
              value={splitPlan.output_prefix ?? ''}
              onChange={(e) =>
                updateSplitPlan(sessionId, {
                  output_prefix: e.target.value || null,
                })
              }
              placeholder={t('bin.split.outputPrefixPlaceholder')}
              className="font-mono h-7 w-full rounded border px-2 text-xs"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border-default)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div className="space-y-1 md:col-span-2">
            <label
              className="block text-[11px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              {t('bin.split.outputDir')}
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder={t('bin.split.noOutputDir')}
                className="font-mono h-7 flex-1 rounded border px-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                onClick={() => void handlePickOutputDir()}
                className="flex h-7 shrink-0 items-center gap-1 rounded border px-2.5 text-xs hover:brightness-110"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <FolderOpen size={13} />
                {t('bin.split.pickOutputDir')}
              </button>
            </div>
          </div>
        </section>

        {/* Errors & warnings */}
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

        {/* Success panel */}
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
                {t('bin.split.success', { count: result.files.length })}
              </span>
              <button
                type="button"
                onClick={() => void handleOpenDir(result.output_dir)}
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
            </div>
            <div
              className="overflow-x-auto rounded border"
              style={{
                backgroundColor: 'var(--bg-panel)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <table className="w-full border-collapse text-left text-[11px]">
                <thead>
                  <tr
                    className="border-b font-medium"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <th className="px-2 py-1">{t('bin.split.colFileName')}</th>
                    <th className="w-28 px-2 py-1 text-right">{t('bin.size')}</th>
                    <th className="w-28 px-2 py-1">CRC32</th>
                    <th className="w-24 px-2 py-1 text-right" />
                  </tr>
                </thead>
                <tbody className="font-mono-tabular">
                  {result.files.map((f) => (
                    <tr
                      key={f.path}
                      className="border-b last:border-b-0"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="px-2 py-1">
                        <button
                          type="button"
                          onClick={() => onOpenInInspector(f.path)}
                          className="text-left hover:underline"
                          style={{ color: 'var(--text-link)' }}
                          title={f.path}
                        >
                          {getBaseName(f.path)}
                        </button>
                      </td>
                      <td
                        className="px-2 py-1 text-right"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {formatBytes(f.size)}
                      </td>
                      <td className="px-2 py-1" style={{ color: 'var(--text-secondary)' }}>
                        {formatHexValue(f.crc32, 8)}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <button
                          type="button"
                          onClick={() => onOpenInInspector(f.path)}
                          className="inline-flex items-center gap-1 hover:underline"
                          style={{ color: 'var(--text-link)' }}
                        >
                          <ExternalLink size={11} />
                          {t('bin.mode.inspect')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Preview table */}
        <section
          className="overflow-hidden rounded-md border"
          style={{
            backgroundColor: 'var(--card-bg)',
            borderColor: 'var(--border-default)',
          }}
        >
          <div
            className="border-b px-3 py-2 text-xs font-semibold"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            {t('bin.split.previewTable', { count: preview?.items.length ?? 0 })}
          </div>
          {!preview || preview.items.length === 0 ? (
            <div
              className="px-4 py-6 text-center text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              {splitPlan.source_path ? t('common.none') : t('bin.split.noSource')}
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
                    <th className="px-2 py-1.5">{t('bin.split.colFileName')}</th>
                    <th className="w-36 px-2 py-1.5">{t('bin.offset')}</th>
                    <th className="w-32 px-2 py-1.5 text-right">{t('bin.length')}</th>
                    <th className="w-36 px-2 py-1.5 text-right">
                      {t('bin.split.colPaddedLength')}
                    </th>
                  </tr>
                </thead>
                <tbody className="font-mono-tabular text-[11px]">
                  {preview.items.map((item, idx) => (
                    <tr
                      key={`${item.file_name}-${idx}`}
                      className="border-b last:border-b-0"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      <td className="px-2 py-1" style={{ color: 'var(--text-primary)' }}>
                        {item.file_name}
                      </td>
                      <td className="px-2 py-1" style={{ color: 'var(--text-secondary)' }}>
                        {formatHexAddr(item.offset, addrWidth)}
                      </td>
                      <td
                        className="px-2 py-1 text-right"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {formatBytes(item.length)}
                      </td>
                      <td
                        className="px-2 py-1 text-right"
                        style={{
                          color:
                            item.padded_length > item.length
                              ? 'var(--accent-primary)'
                              : 'var(--text-muted)',
                        }}
                      >
                        {formatBytes(item.padded_length)}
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

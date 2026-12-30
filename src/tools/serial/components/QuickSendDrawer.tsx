import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  Keyboard,
  Play,
  Plus,
  Repeat,
  Save,
  Send,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  formatSerialError,
  serialDeleteQuickSendGroup,
  serialListQuickSendGroups,
  serialSaveQuickSendGroup,
} from '../api';
import type {
  FrameChecksumMode,
  QuickSendEol,
  QuickSendGroup,
  QuickSendItem,
  QuickSendMode,
  SerialTxTaskKind,
} from '../types';
import { buildTxPayload, bytesToHex } from '../utils/checksum';

export interface QuickSendDrawerProps {
  sessionId: string;
  onSendBytes: (bytes: Uint8Array) => Promise<void>;
  isConnected: boolean;
  activeTxTask?: SerialTxTaskKind;
  onAcquireTxTask?: (kind: Exclude<SerialTxTaskKind, null>) => boolean;
  onReleaseTxTask?: (kind?: SerialTxTaskKind) => void;
}

const CHECKSUM_OPTIONS: { value: FrameChecksumMode; labelKey: Parameters<ReturnType<typeof useT>>[0] }[] = [
  { value: 'none', labelKey: 'serial.checksum.none' },
  { value: 'crc16_modbus_le', labelKey: 'serial.checksum.crc16ModbusLe' },
  { value: 'crc16_modbus_be', labelKey: 'serial.checksum.crc16ModbusBe' },
  { value: 'crc16_ccitt_be', labelKey: 'serial.checksum.crc16CcittBe' },
  { value: 'crc32_le', labelKey: 'serial.checksum.crc32Le' },
  { value: 'crc32_be', labelKey: 'serial.checksum.crc32Be' },
  { value: 'checksum8', labelKey: 'serial.checksum.checksum8' },
  { value: 'xor8', labelKey: 'serial.checksum.xor8' },
];

const createEmptyItem = (): QuickSendItem => ({
  id: `qs-item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: '',
  mode: 'hex',
  payload: '',
  eol: 'none',
  checksum_mode: 'none',
  checksum_skip_bytes: 0,
  delay_ms: 200,
  interval_ms: 1000,
  checked: true,
});

const createDefaultGroup = (name: string): QuickSendGroup => ({
  id: `qs-grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name,
  items: [],
  updated_at: new Date().toISOString(),
});

function checksumShortLabel(mode: FrameChecksumMode): string {
  switch (mode) {
    case 'crc16_modbus_le':
      return 'CRC16-M(LE)';
    case 'crc16_modbus_be':
      return 'CRC16-M(BE)';
    case 'crc16_ccitt_be':
      return 'CCITT';
    case 'crc32_le':
      return 'CRC32(LE)';
    case 'crc32_be':
      return 'CRC32(BE)';
    case 'checksum8':
      return 'Sum8';
    case 'xor8':
      return 'XOR8';
    case 'none':
      return '';
  }
}

function normalizeImportedGroup(raw: unknown): QuickSendGroup {
  if (!raw || typeof raw !== 'object') {
    throw new Error('JSON must be an object');
  }
  const obj = raw as Partial<QuickSendGroup>;
  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    throw new Error('Missing group name');
  }
  if (!Array.isArray(obj.items)) {
    throw new Error('Missing items array');
  }
  const validModes: QuickSendMode[] = ['hex', 'ascii'];
  const validEols: QuickSendEol[] = ['none', 'cr_lf', 'lf', 'cr'];
  const validChecksums = new Set<FrameChecksumMode>(CHECKSUM_OPTIONS.map((o) => o.value));

  const items: QuickSendItem[] = obj.items.map((entry, idx) => {
    const it = (entry ?? {}) as Partial<QuickSendItem>;
    const mode: QuickSendMode = validModes.includes(it.mode as QuickSendMode)
      ? (it.mode as QuickSendMode)
      : 'hex';
    const eol: QuickSendEol = validEols.includes(it.eol as QuickSendEol)
      ? (it.eol as QuickSendEol)
      : 'none';
    const checksum: FrameChecksumMode = validChecksums.has(
      it.checksum_mode as FrameChecksumMode
    )
      ? (it.checksum_mode as FrameChecksumMode)
      : 'none';

    return {
      id:
        typeof it.id === 'string' && it.id.trim()
          ? it.id.trim()
          : `qs-item-${Date.now()}-${idx}`,
      name: typeof it.name === 'string' && it.name.trim() ? it.name.trim() : `#${idx + 1}`,
      mode,
      payload: typeof it.payload === 'string' ? it.payload : '',
      eol,
      checksum_mode: checksum,
      checksum_skip_bytes: Number.isFinite(it.checksum_skip_bytes)
        ? Math.min(4, Math.max(0, Math.floor(Number(it.checksum_skip_bytes))))
        : 0,
      delay_ms: Number.isFinite(it.delay_ms) ? Math.max(0, Number(it.delay_ms)) : 200,
      interval_ms: Number.isFinite(it.interval_ms)
        ? Math.max(20, Number(it.interval_ms))
        : 1000,
      checked: typeof it.checked === 'boolean' ? it.checked : true,
    };
  });

  return {
    id: `qs-grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: obj.name.trim(),
    items,
    updated_at: new Date().toISOString(),
  };
}

export const QuickSendDrawer: React.FC<QuickSendDrawerProps> = ({
  sessionId,
  onSendBytes,
  isConnected,
  activeTxTask = null,
  onAcquireTxTask,
  onReleaseTxTask,
}) => {
  const t = useT();
  const [groups, setGroups] = useState<QuickSendGroup[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string>('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );

  // Group inline create / rename state
  const [groupDialog, setGroupDialog] = useState<'new' | 'rename' | 'import' | null>(null);
  const [groupNameInput, setGroupNameInput] = useState('');
  const [importText, setImportText] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Item editor state
  const [editingItem, setEditingItem] = useState<QuickSendItem | null>(null);
  const [isNewItem, setIsNewItem] = useState(false);

  // Single-item cyclic timers
  const [cyclicItemIds, setCyclicItemIds] = useState<string[]>([]);
  const cyclicTimersRef = useRef<Map<string, number>>(new Map());

  // Sequence macro queue state
  const [loopSequence, setLoopSequence] = useState(false);
  const [hotkeysEnabled, setHotkeysEnabled] = useState(true);
  const [seqRunning, setSeqRunning] = useState(false);
  const [seqProgress, setSeqProgress] = useState<{ current: number; total: number } | null>(
    null
  );
  const [activeSeqItemId, setActiveSeqItemId] = useState<string | null>(null);
  const seqActiveRef = useRef(false);
  const seqTimerRef = useRef<number | null>(null);
  const seqRunTokenRef = useRef(0);
  const isMountedRef = useRef(true);
  const onSendBytesRef = useRef(onSendBytes);
  onSendBytesRef.current = onSendBytes;
  const onAcquireTxTaskRef = useRef(onAcquireTxTask);
  onAcquireTxTaskRef.current = onAcquireTxTask;
  const onReleaseTxTaskRef = useRef(onReleaseTxTask);
  onReleaseTxTaskRef.current = onReleaseTxTask;
  const loopRef = useRef(loopSequence);
  loopRef.current = loopSequence;

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null,
    [groups, activeGroupId]
  );

  const activeGroupRef = useRef(activeGroup);
  activeGroupRef.current = activeGroup;

  const stopAllCyclic = useCallback(() => {
    const hadCyclic = cyclicTimersRef.current.size > 0;
    for (const timerId of cyclicTimersRef.current.values()) {
      window.clearInterval(timerId);
    }
    cyclicTimersRef.current.clear();
    if (hadCyclic) {
      onReleaseTxTaskRef.current?.('cyclic');
    }
    if (isMountedRef.current) {
      setCyclicItemIds([]);
    }
  }, []);

  const stopSequence = useCallback(() => {
    seqRunTokenRef.current += 1;
    const wasActive = seqActiveRef.current || seqTimerRef.current !== null;
    seqActiveRef.current = false;
    if (seqTimerRef.current !== null) {
      window.clearTimeout(seqTimerRef.current);
      seqTimerRef.current = null;
    }
    if (wasActive) {
      onReleaseTxTaskRef.current?.('sequence');
    }
    if (isMountedRef.current) {
      setSeqRunning(false);
      setSeqProgress(null);
      setActiveSeqItemId(null);
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopAllCyclic();
      stopSequence();
    };
  }, [stopAllCyclic, stopSequence]);

  // Stop active timers when session disconnects or switches
  useEffect(() => {
    if (!isConnected) {
      stopAllCyclic();
      stopSequence();
    }
  }, [isConnected, sessionId, stopAllCyclic, stopSequence]);

  const loadGroups = useCallback(async (keepId?: string) => {
    try {
      const list = await serialListQuickSendGroups();
      if (!isMountedRef.current) return;
      setGroups(list);
      if (list.length > 0) {
        const found = keepId ? list.find((g) => g.id === keepId)?.id : undefined;
        setActiveGroupId(found ?? list[0].id);
      } else {
        setActiveGroupId('');
      }
    } catch (err) {
      if (isMountedRef.current) {
        setFeedback({ kind: 'err', msg: formatSerialError(err) });
      }
    }
  }, []);

  useEffect(() => {
    void loadGroups();
  }, [loadGroups]);

  const persistGroup = useCallback(async (group: QuickSendGroup) => {
    const nextGroup: QuickSendGroup = {
      ...group,
      updated_at: new Date().toISOString(),
    };
    const list = await serialSaveQuickSendGroup(nextGroup);
    if (isMountedRef.current) {
      setGroups(list);
      setActiveGroupId(nextGroup.id);
    }
  }, []);

  const handleConfirmGroupDialog = async () => {
    setFeedback(null);
    try {
      if (groupDialog === 'new') {
        const name = groupNameInput.trim();
        if (!name) return;
        const created = createDefaultGroup(name);
        await persistGroup(created);
        setGroupDialog(null);
        setGroupNameInput('');
      } else if (groupDialog === 'rename' && activeGroup) {
        const name = groupNameInput.trim();
        if (!name) return;
        await persistGroup({ ...activeGroup, name });
        setGroupDialog(null);
        setGroupNameInput('');
      } else if (groupDialog === 'import') {
        const parsed = JSON.parse(importText) as unknown;
        const imported = normalizeImportedGroup(parsed);
        await persistGroup(imported);
        setGroupDialog(null);
        setImportText('');
        setFeedback({
          kind: 'ok',
          msg: t('serial.quick.importSuccess', { name: imported.name }),
        });
      }
    } catch (err) {
      setFeedback({
        kind: 'err',
        msg:
          groupDialog === 'import'
            ? t('serial.quick.importError', { message: formatSerialError(err) })
            : formatSerialError(err),
      });
    }
  };

  const handleDeleteGroup = async () => {
    if (!activeGroup) return;
    if (!window.confirm(t('serial.quick.deleteGroupConfirm', { name: activeGroup.name }))) {
      return;
    }
    try {
      stopAllCyclic();
      stopSequence();
      const list = await serialDeleteQuickSendGroup(activeGroup.id);
      setGroups(list);
      setActiveGroupId(list[0]?.id ?? '');
      setEditingItem(null);
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const handleExportJson = () => {
    if (!activeGroup) return;
    const json = JSON.stringify(activeGroup, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = activeGroup.name.replace(/[^\w\u4e00-\u9fa5-]+/g, '_') || 'quicksend';
    a.href = url;
    a.download = `${safeName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const imported = normalizeImportedGroup(JSON.parse(text));
        await persistGroup(imported);
        setFeedback({
          kind: 'ok',
          msg: t('serial.quick.importSuccess', { name: imported.name }),
        });
      } catch (err) {
        setFeedback({
          kind: 'err',
          msg: t('serial.quick.importError', { message: formatSerialError(err) }),
        });
      }
    };
    reader.readAsText(file);
  };

  const handleOpenAddItem = () => {
    setFeedback(null);
    setEditingItem(createEmptyItem());
    setIsNewItem(true);
  };

  const handleSaveItem = async () => {
    if (!editingItem) return;
    setFeedback(null);

    const preview = buildTxPayload(
      editingItem.mode,
      editingItem.payload,
      editingItem.eol,
      editingItem.checksum_mode,
      editingItem.checksum_skip_bytes ?? 0
    );
    if (preview.error) {
      setFeedback({ kind: 'err', msg: t('serial.send.invalidHex') });
      return;
    }

    const normalized: QuickSendItem = {
      ...editingItem,
      name: editingItem.name.trim() || editingItem.payload.slice(0, 18) || 'CMD',
      delay_ms: Math.max(0, Math.round(editingItem.delay_ms || 0)),
      interval_ms: Math.max(20, Math.round(editingItem.interval_ms || 1000)),
    };

    try {
      let targetGroup = activeGroup;
      if (!targetGroup) {
        targetGroup = createDefaultGroup('Default');
      }
      const nextItems = isNewItem
        ? [...targetGroup.items, normalized]
        : targetGroup.items.map((it) => (it.id === normalized.id ? normalized : it));
      await persistGroup({ ...targetGroup, items: nextItems });
      setEditingItem(null);
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!activeGroup) return;
    const timer = cyclicTimersRef.current.get(itemId);
    if (timer !== undefined) {
      window.clearInterval(timer);
      cyclicTimersRef.current.delete(itemId);
      if (cyclicTimersRef.current.size === 0) {
        onReleaseTxTaskRef.current?.('cyclic');
      }
      setCyclicItemIds((prev) => prev.filter((id) => id !== itemId));
    }
    try {
      await persistGroup({
        ...activeGroup,
        items: activeGroup.items.filter((it) => it.id !== itemId),
      });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const handleToggleItemChecked = async (itemId: string) => {
    if (!activeGroup) return;
    try {
      await persistGroup({
        ...activeGroup,
        items: activeGroup.items.map((it) =>
          it.id === itemId ? { ...it, checked: !it.checked } : it
        ),
      });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const sendItemOnce = useCallback(async (item: QuickSendItem): Promise<boolean> => {
    const built = buildTxPayload(
      item.mode,
      item.payload,
      item.eol,
      item.checksum_mode,
      item.checksum_skip_bytes ?? 0
    );
    if (built.error) {
      if (isMountedRef.current) {
        setFeedback({ kind: 'err', msg: `${item.name}: ${built.error}` });
      }
      return false;
    }
    if (built.bytes.length === 0) return true;
    try {
      await onSendBytesRef.current(built.bytes);
      return true;
    } catch (err) {
      if (isMountedRef.current) {
        setFeedback({
          kind: 'err',
          msg: t('serial.error.sendFailed', { message: formatSerialError(err) }),
        });
      }
      return false;
    }
  }, [t]);

  // Alt+0..9 quick-send hotkeys (first 10 items in active group)
  useEffect(() => {
    if (!hotkeysEnabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        !e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.isComposing ||
        !isConnected ||
        activeTxTask !== null ||
        groupDialog !== null ||
        editingItem !== null
      ) {
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl) {
        const tag = activeEl.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          activeEl.isContentEditable
        ) {
          return;
        }
      }
      // Ignore while any modal overlay is mounted
      if (document.querySelector('.fixed.inset-0')) {
        return;
      }

      let idx = -1;
      if (e.code >= 'Digit1' && e.code <= 'Digit9') {
        idx = Number.parseInt(e.code.slice(5), 10) - 1;
      } else if (e.code === 'Digit0') {
        idx = 9;
      }
      if (idx < 0) return;

      const item = activeGroupRef.current?.items[idx];
      if (!item) return;
      e.preventDefault();
      void sendItemOnce(item);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hotkeysEnabled, isConnected, activeTxTask, groupDialog, editingItem, sendItemOnce]);

  const handleToggleCyclic = (item: QuickSendItem) => {
    if (cyclicTimersRef.current.has(item.id)) {
      const id = cyclicTimersRef.current.get(item.id)!;
      window.clearInterval(id);
      cyclicTimersRef.current.delete(item.id);
      if (cyclicTimersRef.current.size === 0) {
        onReleaseTxTaskRef.current?.('cyclic');
      }
      setCyclicItemIds((prev) => prev.filter((x) => x !== item.id));
      return;
    }
    if (!isConnected) {
      setFeedback({ kind: 'err', msg: t('serial.send.notConnected') });
      return;
    }
    if (
      cyclicTimersRef.current.size === 0 &&
      onAcquireTxTaskRef.current &&
      !onAcquireTxTaskRef.current('cyclic')
    ) {
      return;
    }
    void sendItemOnce(item);
    const intervalMs = Math.max(20, item.interval_ms || 1000);
    const timerId = window.setInterval(() => {
      void sendItemOnce(item);
    }, intervalMs);
    cyclicTimersRef.current.set(item.id, timerId);
    setCyclicItemIds((prev) => [...prev, item.id]);
  };

  const handleStartSequence = () => {
    if (!isConnected) {
      setFeedback({ kind: 'err', msg: t('serial.send.notConnected') });
      return;
    }
    const items = activeGroup?.items.filter((it) => it.checked) ?? [];
    if (items.length === 0) return;

    stopSequence();
    if (onAcquireTxTaskRef.current && !onAcquireTxTaskRef.current('sequence')) {
      return;
    }
    seqActiveRef.current = true;
    setFeedback(null);
    const token = seqRunTokenRef.current;
    setSeqRunning(true);

    const runStep = async (index: number) => {
      if (token !== seqRunTokenRef.current || !isMountedRef.current) return;
      const currentItems = activeGroupRef.current?.items.filter((it) => it.checked) ?? [];
      if (currentItems.length === 0) {
        stopSequence();
        return;
      }
      const safeIdx = index % currentItems.length;
      const item = currentItems[safeIdx];
      setActiveSeqItemId(item.id);
      setSeqProgress({ current: safeIdx + 1, total: currentItems.length });

      const ok = await sendItemOnce(item);
      if (!ok || token !== seqRunTokenRef.current || !isMountedRef.current) {
        stopSequence();
        return;
      }

      const nextIdx = safeIdx + 1;
      if (nextIdx >= currentItems.length && !loopRef.current) {
        seqTimerRef.current = window.setTimeout(() => {
          if (token === seqRunTokenRef.current) stopSequence();
        }, 120);
        return;
      }

      const delayMs = Math.max(0, item.delay_ms || 0);
      seqTimerRef.current = window.setTimeout(() => {
        void runStep(nextIdx);
      }, delayMs);
    };

    void runStep(0);
  };

  const checkedCount = activeGroup?.items.filter((it) => it.checked).length ?? 0;
  const blockedByOtherTask =
    activeTxTask !== null && activeTxTask !== 'cyclic' && activeTxTask !== 'sequence';
  const editingPreview = useMemo(() => {
    if (!editingItem) return null;
    return buildTxPayload(
      editingItem.mode,
      editingItem.payload,
      editingItem.eol,
      editingItem.checksum_mode,
      editingItem.checksum_skip_bytes ?? 0
    );
  }, [editingItem]);

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden p-2.5 text-xs">
      {/* Hidden file input for JSON import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportFileChange}
      />

      {/* Group selector + CRUD toolbar */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center gap-1">
          <select
            value={activeGroup?.id ?? ''}
            onChange={(e) => {
              stopAllCyclic();
              stopSequence();
              setActiveGroupId(e.target.value);
              setEditingItem(null);
            }}
            aria-label={t('serial.quick.group')}
            className="h-7 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          >
            {groups.length === 0 && <option value="">{t('serial.quick.group')}</option>}
            {groups.map((grp) => (
              <option key={grp.id} value={grp.id}>
                {grp.name} ({grp.items.length})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setGroupNameInput('');
              setGroupDialog('new');
            }}
            title={t('serial.quick.newGroup')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeGroup}
            onClick={() => {
              if (!activeGroup) return;
              setGroupNameInput(activeGroup.name);
              setGroupDialog('rename');
            }}
            title={t('serial.quick.renameGroup')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!activeGroup}
            onClick={() => void handleDeleteGroup()}
            title={t('serial.quick.deleteGroup')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--status-error)] hover:bg-[var(--status-error-bg)] disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleOpenAddItem}
            className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
          >
            <Plus className="h-3 w-3" />
            <span>{t('serial.quick.addItem')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setImportText('');
              setGroupDialog('import');
            }}
            title={t('serial.quick.importJson')}
            className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Upload className="h-3 w-3" />
            <span>{t('serial.action.import')}</span>
          </button>
          <button
            type="button"
            disabled={!activeGroup}
            onClick={handleExportJson}
            title={t('serial.quick.exportJson')}
            className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
          >
            <Download className="h-3 w-3" />
            <span>{t('serial.action.export')}</span>
          </button>
          <button
            type="button"
            onClick={() => setHotkeysEnabled((v) => !v)}
            title={t('serial.quick.hotkeysHint')}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-[11px] hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: hotkeysEnabled
                ? 'var(--accent-primary-border)'
                : 'var(--border-default)',
              backgroundColor: hotkeysEnabled
                ? 'var(--accent-primary-soft)'
                : 'var(--bg-elevated)',
              color: hotkeysEnabled ? 'var(--text-link)' : 'var(--text-muted)',
            }}
          >
            <Keyboard className="h-3 w-3" />
          </button>
        </div>

        {/* Inline group dialog (new / rename / import JSON) */}
        {groupDialog && (
          <div className="mt-1 flex flex-col gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2">
            {groupDialog === 'import' ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {t('serial.quick.importJson')}
                  </span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded border border-[var(--border-default)] px-1.5 py-0.5 text-[10px] text-[var(--text-link)] hover:bg-[var(--bg-hover)]"
                  >
                    {t('common.browse')}
                  </button>
                </div>
                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  rows={5}
                  spellCheck={false}
                  placeholder='{ "name": "Group", "items": [] }'
                  className="font-mono-tabular w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] p-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </>
            ) : (
              <input
                type="text"
                autoFocus
                value={groupNameInput}
                onChange={(e) => setGroupNameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleConfirmGroupDialog();
                  if (e.key === 'Escape') setGroupDialog(null);
                }}
                placeholder={t('serial.quick.groupNamePrompt')}
                className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
              />
            )}
            <div className="flex justify-end gap-1">
              <button
                type="button"
                onClick={() => setGroupDialog(null)}
                className="h-6 rounded border border-[var(--border-default)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmGroupDialog()}
                className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
              >
                <Check className="h-3 w-3" />
                <span>{t('serial.action.save')}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inline item editor */}
      {editingItem && (
        <div className="flex flex-col gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-primary)]">
              {isNewItem ? t('serial.quick.addItem') : t('serial.action.edit')}
            </span>
            <button
              type="button"
              onClick={() => setEditingItem(null)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            type="text"
            value={editingItem.name}
            onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
            placeholder={t('serial.quick.itemName')}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          />

          <div className="grid grid-cols-3 gap-1">
            <select
              value={editingItem.mode}
              onChange={(e) =>
                setEditingItem({ ...editingItem, mode: e.target.value as QuickSendMode })
              }
              className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            >
              <option value="hex">{t('serial.send.modeHex')}</option>
              <option value="ascii">{t('serial.send.modeAscii')}</option>
            </select>

            <select
              value={editingItem.eol}
              onChange={(e) =>
                setEditingItem({ ...editingItem, eol: e.target.value as QuickSendEol })
              }
              className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            >
              <option value="none">{t('serial.send.eolNone')}</option>
              <option value="cr_lf">{t('serial.send.eolCrLf')}</option>
              <option value="lf">{t('serial.send.eolLf')}</option>
              <option value="cr">{t('serial.send.eolCr')}</option>
            </select>

            <select
              value={editingItem.checksum_mode}
              onChange={(e) =>
                setEditingItem({
                  ...editingItem,
                  checksum_mode: e.target.value as FrameChecksumMode,
                })
              }
              className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1 text-[11px] text-[var(--text-primary)]"
            >
              {CHECKSUM_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
          </div>

          {editingItem.checksum_mode !== 'none' && (
            <label className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.checksum.skipBytes')}</span>
              <select
                value={editingItem.checksum_skip_bytes ?? 0}
                onChange={(e) =>
                  setEditingItem({
                    ...editingItem,
                    checksum_skip_bytes: Number.parseInt(e.target.value, 10) || 0,
                  })
                }
                className="font-mono-tabular h-6 w-20 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              >
                {[0, 1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} B
                  </option>
                ))}
              </select>
            </label>
          )}

          <textarea
            value={editingItem.payload}
            onChange={(e) => setEditingItem({ ...editingItem, payload: e.target.value })}
            rows={2}
            spellCheck={false}
            placeholder={
              editingItem.mode === 'hex'
                ? '01 03 00 00 00 02'
                : t('serial.quick.itemPayload')
            }
            className="font-mono-tabular w-full resize-none rounded border border-[var(--border-default)] bg-[var(--bg-input)] p-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          />

          {editingPreview && (
            <div
              className="font-mono-tabular truncate text-[10px]"
              style={{
                color: editingPreview.error
                  ? 'var(--status-error)'
                  : 'var(--text-muted)',
              }}
            >
              {editingPreview.error
                ? t('serial.send.invalidHex')
                : editingPreview.bytes.length > 0
                  ? t('serial.send.checksumPreview', {
                      hex: bytesToHex(editingPreview.bytes),
                    })
                  : ''}
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.quick.delayMs')}</span>
              <input
                type="number"
                min={0}
                value={editingItem.delay_ms}
                onChange={(e) =>
                  setEditingItem({
                    ...editingItem,
                    delay_ms: Number.parseInt(e.target.value, 10) || 0,
                  })
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.quick.intervalMs')}</span>
              <input
                type="number"
                min={20}
                value={editingItem.interval_ms}
                onChange={(e) =>
                  setEditingItem({
                    ...editingItem,
                    interval_ms: Number.parseInt(e.target.value, 10) || 1000,
                  })
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
          </div>

          <div className="flex justify-end gap-1 pt-0.5">
            <button
              type="button"
              onClick={() => setEditingItem(null)}
              className="h-6 rounded border border-[var(--border-default)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveItem()}
              className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
            >
              <Save className="h-3 w-3" />
              <span>{t('serial.action.save')}</span>
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div
          className="rounded px-2 py-1 text-[11px]"
          style={{
            backgroundColor:
              feedback.kind === 'ok'
                ? 'var(--status-connected-bg)'
                : 'var(--status-error-bg)',
            color:
              feedback.kind === 'ok'
                ? 'var(--status-connected)'
                : 'var(--status-error)',
          }}
        >
          {feedback.msg}
        </div>
      )}

      {/* Command list */}
      <div className="min-h-0 flex-1 space-y-1 overflow-auto pr-0.5">
        {!activeGroup || activeGroup.items.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded border border-dashed border-[var(--border-default)] p-4 text-center text-[11px] text-[var(--text-muted)]">
            {t('serial.quick.emptyItems')}
          </div>
        ) : (
          activeGroup.items.map((item, idx) => {
            const isSeqActive = activeSeqItemId === item.id;
            const isCyclic = cyclicItemIds.includes(item.id);
            const csumLabel = checksumShortLabel(item.checksum_mode);
            const skipBytes = item.checksum_skip_bytes ?? 0;
            const hotkeyLabel = hotkeysEnabled && idx < 10 ? `Alt+${idx === 9 ? 0 : idx + 1}` : null;

            return (
              <div
                key={item.id}
                className="flex flex-col gap-1 rounded border p-1.5 transition-colors"
                style={{
                  backgroundColor: isSeqActive
                    ? 'var(--accent-primary-soft)'
                    : 'var(--card-bg)',
                  borderColor: isSeqActive
                    ? 'var(--accent-primary-border)'
                    : isCyclic
                      ? 'var(--status-connected)'
                      : 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={() => void handleToggleItemChecked(item.id)}
                    className="h-3.5 w-3.5 shrink-0 accent-blue-500"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">
                    {item.name}
                  </span>
                  {hotkeyLabel && (
                    <kbd className="shrink-0 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-1 py-0.5 font-mono text-[8.5px] text-[var(--text-muted)]">
                      {hotkeyLabel}
                    </kbd>
                  )}
                  <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1 py-0.5 font-mono text-[9px] uppercase text-[var(--text-secondary)]">
                    {item.mode}
                  </span>
                  {csumLabel && (
                    <span className="shrink-0 rounded bg-[var(--accent-cyan-soft)] px-1 py-0.5 font-mono text-[9px] text-[var(--accent-cyan)]">
                      {csumLabel}
                      {skipBytes > 0 ? `+${skipBytes}` : ''}
                    </span>
                  )}
                </div>

                <div className="font-mono-tabular truncate pl-5 text-[10px] text-[var(--text-muted)]">
                  {item.payload || '—'}
                </div>

                <div className="flex items-center justify-between pl-5">
                  <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                    {item.delay_ms}ms / ↻{item.interval_ms}ms
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={!isConnected}
                      onClick={() => void sendItemOnce(item)}
                      title={t('serial.action.send')}
                      className="inline-flex h-5 items-center gap-0.5 rounded bg-[var(--accent-primary)] px-1.5 text-[10px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-35"
                    >
                      <Send className="h-2.5 w-2.5" />
                      <span>{t('serial.action.send')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleCyclic(item)}
                      title={
                        isCyclic
                          ? t('serial.send.cyclicStop')
                          : t('serial.send.cyclicStart')
                      }
                      className="inline-flex h-5 w-5 items-center justify-center rounded border text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      style={{
                        borderColor: isCyclic
                          ? 'var(--status-connected)'
                          : 'var(--border-default)',
                        color: isCyclic
                          ? 'var(--status-connected)'
                          : 'var(--text-secondary)',
                        backgroundColor: isCyclic
                          ? 'var(--status-connected-bg)'
                          : 'transparent',
                      }}
                    >
                      {isCyclic ? (
                        <Square className="h-2.5 w-2.5" />
                      ) : (
                        <Repeat className="h-2.5 w-2.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingItem({ ...item });
                        setIsNewItem(false);
                      }}
                      title={t('serial.action.edit')}
                      className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Edit3 className="h-2.5 w-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteItem(item.id)}
                      title={t('serial.action.delete')}
                      className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--border-default)] text-[var(--status-error)] hover:bg-[var(--status-error-bg)]"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Sequence Macro Queue footer */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center justify-between text-[11px]">
          <label className="flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={loopSequence}
              onChange={(e) => setLoopSequence(e.target.checked)}
              className="h-3.5 w-3.5 accent-blue-500"
            />
            <span>{t('serial.quick.loopSequence')}</span>
          </label>
          {seqProgress && (
            <span className="font-mono-tabular text-[10px] font-medium text-[var(--text-link)]">
              {t('serial.quick.sequenceProgress', {
                current: seqProgress.current,
                total: seqProgress.total,
              })}
            </span>
          )}
        </div>
        {seqRunning ? (
          <button
            type="button"
            onClick={stopSequence}
            className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded bg-[var(--status-error)] px-3 text-xs font-medium text-[var(--text-inverse)] hover:brightness-110"
          >
            <Square className="h-3 w-3" />
            <span>{t('serial.quick.stopSequence')}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={!isConnected || checkedCount === 0 || blockedByOtherTask}
            onClick={handleStartSequence}
            className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
          >
            <Play className="h-3 w-3" />
            <span>
              {t('serial.quick.sendSequence')} ({checkedCount})
            </span>
          </button>
        )}
      </div>
    </div>
  );
};

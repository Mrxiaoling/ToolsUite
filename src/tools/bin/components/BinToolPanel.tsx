import React, { useCallback, useEffect, useRef, useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  AlertCircle,
  FileSearch,
  FolderOpen,
  Layers,
  Loader2,
  Scissors,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import { binInspectFile, formatApiError } from '../api';
import {
  type BinToolTab,
  useBinToolkitStore,
} from '../store/binToolkitStore';
import { ExportCModal } from './ExportCModal';
import { InspectView } from './InspectView';
import { MergeView } from './MergeView';
import { SplitView } from './SplitView';

export interface BinToolPanelProps {
  sessionId: string;
  initialFilePath?: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

export const BinToolPanel: React.FC<BinToolPanelProps> = ({
  sessionId,
  initialFilePath,
  onTitleChange,
}) => {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const ensureSession = useBinToolkitStore((s) => s.ensureSession);
  const setActiveTab = useBinToolkitStore((s) => s.setActiveTab);
  const setSummary = useBinToolkitStore((s) => s.setSummary);
  const setLoading = useBinToolkitStore((s) => s.setLoading);
  const setError = useBinToolkitStore((s) => s.setError);
  const session = useBinToolkitStore((s) => s.sessions[sessionId]);

  const [exportCOpen, setExportCOpen] = useState(false);
  const initialLoadedRef = useRef(false);

  useEffect(() => {
    ensureSession(sessionId);
  }, [ensureSession, sessionId]);

  const activeTab: BinToolTab = session?.activeTab ?? 'inspect';
  const summary = session?.summary ?? null;
  const fillByte = session?.fillByte ?? 0xff;
  const loading = session?.loading ?? false;
  const error = session?.error ?? null;

  const loadFile = useCallback(
    async (path: string, customFillByte?: number) => {
      const targetFill = customFillByte ?? fillByte;
      setLoading(sessionId, true);
      setError(sessionId, null);
      try {
        const res = await binInspectFile(path, targetFill);
        setSummary(sessionId, res, targetFill);
        onTitleChange?.(res.file_name);
      } catch (err) {
        setLoading(sessionId, false);
        setError(
          sessionId,
          tRef.current('bin.error.loadFailed', { message: formatApiError(err) })
        );
      }
    },
    [fillByte, onTitleChange, sessionId, setError, setLoading, setSummary]
  );

  // Auto-load initialFilePath once if provided
  useEffect(() => {
    if (initialFilePath && !initialLoadedRef.current) {
      initialLoadedRef.current = true;
      void loadFile(initialFilePath);
    }
  }, [initialFilePath, loadFile]);

  const handleOpenFile = async () => {
    const selected = await open({
      multiple: false,
      directory: false,
      filters: [
        {
          name: 'Firmware Images',
          extensions: ['bin', 'hex', 'ihex', 'fw', 'img'],
        },
        { name: 'All Files', extensions: ['*'] },
      ],
    });
    if (!selected || typeof selected !== 'string') return;
    setActiveTab(sessionId, 'inspect');
    await loadFile(selected);
  };

  const handleOpenInInspector = useCallback(
    (path: string) => {
      setActiveTab(sessionId, 'inspect');
      void loadFile(path);
    },
    [loadFile, sessionId, setActiveTab]
  );

  const selection =
    session &&
    session.selectionStart !== null &&
    session.selectionEnd !== null
      ? {
          start: Math.min(session.selectionStart, session.selectionEnd),
          end: Math.max(session.selectionStart, session.selectionEnd),
        }
      : null;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Top Sub-Mode Bar */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        {/* Mode Switcher */}
        <div className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
          {(
            [
              { id: 'inspect', icon: FileSearch, label: t('bin.mode.inspect') },
              { id: 'merge', icon: Layers, label: t('bin.mode.merge') },
              { id: 'split', icon: Scissors, label: t('bin.mode.split') },
            ] as const
          ).map(({ id, icon: Icon, label }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(sessionId, id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Right File Actions */}
        <div className="flex min-w-0 items-center gap-2">
          {summary && (
            <div className="hidden items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] sm:flex">
              <span className="max-w-[200px] truncate font-medium text-[var(--text-primary)]">
                {summary.file_name}
              </span>
              <span className="rounded bg-[var(--accent-primary-soft)] px-1 py-0.2 text-[10px] font-medium text-[var(--text-link)]">
                {summary.source_format === 'ihex'
                  ? t('bin.format.ihex')
                  : t('bin.format.bin')}
              </span>
            </div>
          )}

          {summary?.source_format === 'ihex' && (
            <div className="flex items-center gap-1 text-[11px]">
              <span className="text-[var(--text-muted)]">{t('bin.fillByte')}</span>
              <select
                value={fillByte}
                onChange={(e) => {
                  const nextFill = Number(e.target.value);
                  if (summary) void loadFile(summary.path, nextFill);
                }}
                className="font-mono-tabular h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              >
                <option value={0xff}>0xFF</option>
                <option value={0x00}>0x00</option>
              </select>
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={() => void handleOpenFile()}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5" />
            )}
            <span>{t('bin.action.openFile')}</span>
          </button>
        </div>
      </header>

      {/* Error Banner */}
      {error && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-xs text-[var(--status-error)]">
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(sessionId, null)}
            className="shrink-0 opacity-80 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab === 'inspect' &&
          (summary ? (
            <InspectView
              sessionId={sessionId}
              onExportCArray={() => setExportCOpen(true)}
            />
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--accent-primary)]">
                <FileSearch className="h-6 w-6" />
              </div>
              <div>
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  {t('bin.empty.title')}
                </div>
                <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">
                  {t('bin.empty.hint')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleOpenFile()}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-4 text-xs font-medium text-[var(--text-inverse)] transition-colors hover:bg-[var(--accent-primary-hover)]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                <span>{t('bin.action.openFile')}</span>
              </button>
            </div>
          ))}

        {activeTab === 'merge' && (
          <MergeView
            sessionId={sessionId}
            onOpenInInspector={handleOpenInInspector}
          />
        )}

        {activeTab === 'split' && (
          <SplitView
            sessionId={sessionId}
            initialSourcePath={session?.filePath ?? null}
            onOpenInInspector={handleOpenInInspector}
          />
        )}
      </div>

      {/* Export C Array Modal */}
      {summary && (
        <ExportCModal
          open={exportCOpen}
          onClose={() => setExportCOpen(false)}
          filePath={summary.path}
          fileSize={summary.size}
          fillByte={fillByte}
          selection={selection}
        />
      )}
    </div>
  );
};

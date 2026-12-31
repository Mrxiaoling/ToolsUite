import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import {
  appGetDefaultLogDir,
  formatApiError,
  rttConnect,
  rttDisconnect,
  rttListPresets,
  rttSendDown,
  rttStartRecording,
  rttStopRecording,
} from '../api';
import {
  createDefaultRecordingConfig,
  createEmptyChannelBuffer,
  createEmptyHexBuffer,
  useRttSessionStore,
} from '../store/rttSessionStore';
import type {
  LogLevelFilter,
  RecordingConfig,
  RttPreset,
  RttTransportConfig,
  TimestampMode,
  ViewMode,
} from '../types';
import { compileMatcher, shouldShowLine } from '../utils/logFilter';
import { ConnectionBar } from './ConnectionBar';
import { ChannelAndFilterBar } from './ChannelAndFilterBar';
import { LogViewport } from './LogViewport';
import { DownlinkBar } from './DownlinkBar';
import { ConnectionConfigModal } from './ConnectionConfigModal';
import { RecordingModal } from './RecordingModal';
import { ExportModal } from './ExportModal';

export interface RttToolPanelProps {
  sessionId: string;
  initialPresetId?: string;
  autoConnectMock?: boolean;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

export const RttToolPanel: React.FC<RttToolPanelProps> = ({
  sessionId,
  initialPresetId,
  autoConnectMock = false,
  onTitleChange,
}) => {
  const ensureSession = useRttSessionStore((s) => s.ensureSession);
  const handleStreamEvent = useRttSessionStore((s) => s.handleStreamEvent);
  const setActiveChannel = useRttSessionStore((s) => s.setActiveChannel);
  const setEncoding = useRttSessionStore((s) => s.setEncoding);
  const clearChannel = useRttSessionStore((s) => s.clearChannel);
  const addCommandHistory = useRttSessionStore((s) => s.addCommandHistory);
  const updateConfig = useRttSessionStore((s) => s.updateConfig);
  const updateRecordingConfig = useRttSessionStore((s) => s.updateRecordingConfig);
  const setRecordingStatus = useRttSessionStore((s) => s.setRecordingStatus);
  const setStatus = useRttSessionStore((s) => s.setStatus);
  const setError = useRttSessionStore((s) => s.setError);

  const session = useRttSessionStore((s) => s.sessions[sessionId]);

  const [presets, setPresets] = useState<RttPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState(initialPresetId ?? '');
  const [defaultLogDir, setDefaultLogDir] = useState('');
  const [busy, setBusy] = useState(false);

  // Modals
  const [configOpen, setConfigOpen] = useState(false);
  const [recordingModalOpen, setRecordingModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);

  // View & Filter state (per panel)
  const [viewMode, setViewMode] = useState<ViewMode>('text');
  const [searchQuery, setSearchQuery] = useState('');
  const [isRegex, setIsRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [filterMode, setFilterMode] = useState<'filter' | 'highlight'>('filter');
  const [levelFilter, setLevelFilter] = useState<LogLevelFilter>('ALL');
  const [timestampMode, setTimestampMode] = useState<TimestampMode>('abs');
  const [autoColorizePrefix, setAutoColorizePrefix] = useState(true);
  const [paused, setPaused] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [jumpRequestToken, setJumpRequestToken] = useState(0);

  const autoStartedRef = useRef(false);

  // Ensure session exists immediately
  useEffect(() => {
    ensureSession(sessionId);
  }, [ensureSession, sessionId]);

  const connectWithConfig = useCallback(
    async (cfg: RttTransportConfig, recCfg: RecordingConfig | null) => {
      setBusy(true);
      setError(sessionId, null);
      setStatus(sessionId, 'connecting');
      try {
        const autoRec =
          recCfg && recCfg.auto_record_on_connect && recCfg.output_dir ? recCfg : null;
        const result = await rttConnect(sessionId, cfg, autoRec, (event) => {
          handleStreamEvent(sessionId, event);
        });
        handleStreamEvent(sessionId, { event: 'connected', data: result });
        onTitleChange?.(result.target_label);
      } catch (err) {
        const message = formatApiError(err);
        setStatus(sessionId, 'error', message);
      } finally {
        setBusy(false);
      }
    },
    [handleStreamEvent, onTitleChange, sessionId, setError, setStatus]
  );

  // Load presets + default log dir + handle initialPresetId / autoConnectMock
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let resolvedDir = '';
      try {
        resolvedDir = await appGetDefaultLogDir();
        if (!cancelled) {
          setDefaultLogDir(resolvedDir);
          const current = useRttSessionStore.getState().sessions[sessionId];
          if (current && !current.recordingConfig.output_dir) {
            updateRecordingConfig(sessionId, {
              ...current.recordingConfig,
              output_dir: resolvedDir,
            });
          }
        }
      } catch {
        // Ignore when running in browser preview without Tauri backend
      }

      let loadedPresets: RttPreset[] = [];
      try {
        loadedPresets = await rttListPresets();
        if (!cancelled) {
          setPresets(loadedPresets);
        }
      } catch {
        // Ignore when running in browser preview
      }

      if (cancelled || autoStartedRef.current) return;

      if (initialPresetId) {
        const match = loadedPresets.find((p) => p.id === initialPresetId);
        if (match) {
          autoStartedRef.current = true;
          updateConfig(sessionId, match.config);
          if (match.default_recording) {
            updateRecordingConfig(sessionId, match.default_recording);
          }
          setSelectedPresetId(match.id);
          onTitleChange?.(match.name);
        }
      } else if (autoConnectMock) {
        autoStartedRef.current = true;
        const mockCfg: RttTransportConfig = {
          kind: 'mock',
          interval_ms: 250,
          burst_lines: 1,
          with_ansi: true,
        };
        updateConfig(sessionId, mockCfg);
        const recCfg = createDefaultRecordingConfig(resolvedDir);
        await connectWithConfig(mockCfg, recCfg);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    autoConnectMock,
    connectWithConfig,
    initialPresetId,
    onTitleChange,
    sessionId,
    updateConfig,
    updateRecordingConfig,
  ]);

  const activeChannel = session?.activeChannel ?? 0;
  const channelBuffer = session?.channelBuffers[activeChannel] ?? createEmptyChannelBuffer();
  const hexBuffer = session?.rawHexChunks[activeChannel] ?? createEmptyHexBuffer();

  const allLines = useMemo(() => {
    if (!channelBuffer.partialLine) return channelBuffer.lines;
    return [...channelBuffer.lines, channelBuffer.partialLine];
  }, [channelBuffer.lines, channelBuffer.partialLine]);

  const matcher = useMemo(
    () => compileMatcher(searchQuery, isRegex, caseSensitive),
    [searchQuery, isRegex, caseSensitive]
  );

  const filterOptions = useMemo(
    () => ({
      query: searchQuery,
      isRegex,
      caseSensitive,
      level: levelFilter,
      mode: filterMode,
    }),
    [searchQuery, isRegex, caseSensitive, levelFilter, filterMode]
  );

  const visibleLines = useMemo(() => {
    if (levelFilter === 'ALL' && (filterMode !== 'filter' || !matcher.hasQuery)) {
      return allLines;
    }
    return allLines.filter((line) => shouldShowLine(line.plain, filterOptions, matcher));
  }, [allLines, filterOptions, levelFilter, filterMode, matcher]);

  const matchingLineIndices = useMemo(() => {
    if (!matcher.hasQuery) return [];
    const indices: number[] = [];
    for (let i = 0; i < visibleLines.length; i++) {
      if (matcher.test(visibleLines[i].plain)) {
        indices.push(i);
      }
    }
    return indices;
  }, [visibleLines, matcher]);

  // Keep activeMatchIdx bounded
  useEffect(() => {
    if (matchingLineIndices.length === 0) {
      setActiveMatchIdx(0);
    } else if (activeMatchIdx >= matchingLineIndices.length) {
      setActiveMatchIdx(matchingLineIndices.length - 1);
    }
  }, [matchingLineIndices.length, activeMatchIdx]);

  const activeMatchLineIndex =
    matchingLineIndices.length > 0 && activeMatchIdx < matchingLineIndices.length
      ? matchingLineIndices[activeMatchIdx]
      : null;

  const handleToggleConnect = async () => {
    if (!session) return;
    if (
      session.status === 'connected' ||
      session.status === 'connecting' ||
      session.status === 'reconnecting'
    ) {
      setBusy(true);
      try {
        await rttDisconnect(sessionId);
        setStatus(sessionId, 'disconnected');
      } catch (err) {
        setError(sessionId, formatApiError(err));
      } finally {
        setBusy(false);
      }
    } else {
      await connectWithConfig(session.config, session.recordingConfig);
    }
  };

  const handleToggleRecording = async () => {
    if (!session) return;
    if (session.recording.is_recording) {
      try {
        const status = await rttStopRecording(sessionId);
        setRecordingStatus(sessionId, status);
      } catch (err) {
        setError(sessionId, formatApiError(err));
      }
      return;
    }

    let outputDir = session.recordingConfig.output_dir || defaultLogDir;
    if (!outputDir) {
      try {
        outputDir = await appGetDefaultLogDir();
        setDefaultLogDir(outputDir);
      } catch {
        setRecordingModalOpen(true);
        return;
      }
    }

    const recCfg: RecordingConfig = {
      ...session.recordingConfig,
      output_dir: outputDir,
    };
    updateRecordingConfig(sessionId, recCfg);

    try {
      const status = await rttStartRecording(sessionId, recCfg);
      setRecordingStatus(sessionId, status);
    } catch (err) {
      setError(sessionId, formatApiError(err));
    }
  };

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const p = presets.find((item) => item.id === presetId);
    if (!p) return;
    updateConfig(sessionId, p.config);
    if (p.default_recording) {
      updateRecordingConfig(sessionId, p.default_recording);
    }
    onTitleChange?.(p.name);
  };

  const handleApplyConfig = (cfg: RttTransportConfig, connectNow: boolean) => {
    updateConfig(sessionId, cfg);
    if (connectNow && session) {
      void connectWithConfig(cfg, session.recordingConfig);
    }
  };

  const handleSendDown = async (channel: number, bytes: number[], rawInput: string) => {
    try {
      await rttSendDown(sessionId, channel, bytes);
      if (rawInput) {
        addCommandHistory(sessionId, rawInput);
      }
    } catch (err) {
      setError(sessionId, formatApiError(err));
    }
  };

  const handleCycleTimestampMode = () => {
    setTimestampMode((prev) =>
      prev === 'off' ? 'abs' : prev === 'abs' ? 'delta' : 'off'
    );
  };

  const handlePrevMatch = () => {
    if (matchingLineIndices.length === 0) return;
    setPaused(true);
    setActiveMatchIdx(
      (prev) => (prev - 1 + matchingLineIndices.length) % matchingLineIndices.length
    );
    setJumpRequestToken((n) => n + 1);
  };

  const handleNextMatch = () => {
    if (matchingLineIndices.length === 0) return;
    setPaused(true);
    setActiveMatchIdx((prev) => (prev + 1) % matchingLineIndices.length);
    setJumpRequestToken((n) => n + 1);
  };

  if (!session) return null;

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{
        backgroundColor: 'var(--bg-panel)',
        color: 'var(--text-primary)',
      }}
    >
      <ConnectionBar
        status={session.status}
        config={session.config}
        targetLabel={session.targetLabel}
        controlBlockAddr={session.controlBlockAddr}
        presets={presets}
        selectedPresetId={selectedPresetId}
        recording={session.recording}
        stats={session.stats}
        busy={busy}
        onSelectPreset={handleSelectPreset}
        onOpenConfig={() => setConfigOpen(true)}
        onToggleConnect={() => void handleToggleConnect()}
        onToggleRecording={() => void handleToggleRecording()}
        onOpenRecordingModal={() => setRecordingModalOpen(true)}
        onOpenExportModal={() => setExportModalOpen(true)}
      />

      {session.lastError && (
        <div
          className="flex items-center gap-2 border-b px-3 py-1.5 text-xs"
          style={{
            backgroundColor: 'var(--status-error-bg)',
            borderColor: 'var(--status-error)',
            color: 'var(--status-error)',
          }}
        >
          <AlertCircle size={14} className="shrink-0" />
          <span className="min-w-0 flex-1 break-all">{session.lastError}</span>
          <button
            type="button"
            onClick={() => setError(sessionId, null)}
            className="rounded p-0.5 hover:opacity-75"
          >
            <X size={13} />
          </button>
        </div>
      )}

      <ChannelAndFilterBar
        upChannels={session.upChannels}
        channelBuffers={session.channelBuffers}
        activeChannel={activeChannel}
        viewMode={viewMode}
        encoding={session.encoding}
        searchQuery={searchQuery}
        isRegex={isRegex}
        caseSensitive={caseSensitive}
        filterMode={filterMode}
        invalidRegex={matcher.invalidRegex}
        levelFilter={levelFilter}
        timestampMode={timestampMode}
        autoColorizePrefix={autoColorizePrefix}
        paused={paused}
        matchCount={matchingLineIndices.length}
        activeMatchIdx={activeMatchIdx}
        onSelectChannel={(ch) => setActiveChannel(sessionId, ch)}
        onChangeViewMode={setViewMode}
        onChangeEncoding={(enc) => setEncoding(sessionId, enc)}
        onChangeSearch={setSearchQuery}
        onToggleRegex={() => setIsRegex((v) => !v)}
        onToggleCase={() => setCaseSensitive((v) => !v)}
        onToggleFilterMode={() =>
          setFilterMode((m) => (m === 'filter' ? 'highlight' : 'filter'))
        }
        onPrevMatch={handlePrevMatch}
        onNextMatch={handleNextMatch}
        onChangeLevel={setLevelFilter}
        onCycleTimestampMode={handleCycleTimestampMode}
        onToggleAutoColorizePrefix={() => setAutoColorizePrefix((v) => !v)}
        onTogglePaused={() => setPaused((v) => !v)}
        onClearChannel={() => clearChannel(sessionId, activeChannel)}
      />

      <LogViewport
        status={session.status}
        viewMode={viewMode}
        lines={visibleLines}
        allLinesCount={allLines.length}
        evictedCount={channelBuffer.evictedCount}
        hexBuffer={hexBuffer}
        timestampMode={timestampMode}
        paused={paused}
        autoColorizePrefix={autoColorizePrefix}
        matcher={matcher}
        highlightEnabled={matcher.hasQuery}
        activeMatchLineIndex={activeMatchLineIndex}
        jumpRequestToken={jumpRequestToken}
        onUserScrollPause={setPaused}
      />

      <DownlinkBar
        connected={session.status === 'connected'}
        downChannels={session.downChannels}
        commandHistory={session.commandHistory}
        onSend={handleSendDown}
      />

      <ConnectionConfigModal
        open={configOpen}
        initialConfig={session.config}
        recordingConfig={session.recordingConfig}
        presets={presets}
        onClose={() => setConfigOpen(false)}
        onApply={handleApplyConfig}
        onPresetsChange={setPresets}
      />

      <RecordingModal
        open={recordingModalOpen}
        config={session.recordingConfig}
        defaultLogDir={defaultLogDir}
        onClose={() => setRecordingModalOpen(false)}
        onSave={(nextRec) => updateRecordingConfig(sessionId, nextRec)}
      />

      <ExportModal
        open={exportModalOpen}
        channel={activeChannel}
        allLines={allLines}
        filteredLines={visibleLines}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
};

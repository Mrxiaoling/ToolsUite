import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Code2,
  Cpu,
  Microscope,
  Send,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import { appGetDefaultLogDir } from '@/tools/rtt/api';
import {
  formatSerialError,
  serialConnect,
  serialDisconnect,
  serialDisconnectTcpClient,
  serialListAutoReplies,
  serialListPorts,
  serialListPresets,
  serialSend,
  serialSetSignals,
  serialStartRecording,
  serialStopRecording,
  serialUpdateParser,
} from '../api';
import {
  createDefaultFrameParserConfig,
  createDefaultSerialRecordingConfig,
  useSerialSessionStore,
} from '../store/serialSessionStore';
import type {
  AutoReplyRule,
  FrameParserConfig,
  SerialDirectionFilter,
  SerialDrawerTab,
  SerialFrame,
  SerialPortInfo,
  SerialPreset,
  SerialRecordingConfig,
  SerialStreamEvent,
  SerialTransportConfig,
  SerialTxTaskKind,
  SerialViewMode,
} from '../types';
import { matchAutoReplyRule } from '../utils/autoReply';
import { buildTxPayload, bytesToHex } from '../utils/checksum';
import { SerialScriptRunner } from '../utils/scriptRunner';
import { AutoReplyDrawer } from './AutoReplyDrawer';
import { ConnectionBar } from './ConnectionBar';
import { ConnectionConfigModal } from './ConnectionConfigModal';
import { FileSendTab } from './FileSendTab';
import { FrameInspectorDrawer } from './FrameInspectorDrawer';
import { ManualSendBar } from './ManualSendBar';
import { ModbusMasterDrawer } from './ModbusMasterDrawer';
import { MonitorViewport } from './MonitorViewport';
import { QuickSendDrawer } from './QuickSendDrawer';
import { ScriptRunnerDrawer } from './ScriptRunnerDrawer';
import { SerialExportModal } from './SerialExportModal';
import { SerialRecordingModal } from './SerialRecordingModal';

export interface SerialToolPanelProps {
  sessionId: string;
  initialPresetId?: string;
  autoConnectMock?: boolean;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

export const SerialToolPanel: React.FC<SerialToolPanelProps> = ({
  sessionId,
  initialPresetId,
  autoConnectMock = false,
  onTitleChange,
}) => {
  const t = useT();

  const ensureSession = useSerialSessionStore((s) => s.ensureSession);
  const handleStreamEvent = useSerialSessionStore((s) => s.handleStreamEvent);
  const clearFrames = useSerialSessionStore((s) => s.clearFrames);
  const setSelectedFrame = useSerialSessionStore((s) => s.setSelectedFrame);
  const updateConfig = useSerialSessionStore((s) => s.updateConfig);
  const updateParserConfig = useSerialSessionStore((s) => s.updateParserConfig);
  const setEncoding = useSerialSessionStore((s) => s.setEncoding);
  const updateRecordingConfig = useSerialSessionStore((s) => s.updateRecordingConfig);
  const setSignalsLocal = useSerialSessionStore((s) => s.setSignalsLocal);
  const setRecordingStatus = useSerialSessionStore((s) => s.setRecordingStatus);
  const setStatus = useSerialSessionStore((s) => s.setStatus);
  const setError = useSerialSessionStore((s) => s.setError);
  const addSendHistory = useSerialSessionStore((s) => s.addSendHistory);
  const setScriptRunning = useSerialSessionStore((s) => s.setScriptRunning);
  const appendScriptLog = useSerialSessionStore((s) => s.appendScriptLog);
  const clearScriptLogs = useSerialSessionStore((s) => s.clearScriptLogs);
  const incrementAutoReplyHit = useSerialSessionStore((s) => s.incrementAutoReplyHit);
  const tryAcquireTxTask = useSerialSessionStore((s) => s.tryAcquireTxTask);
  const releaseTxTask = useSerialSessionStore((s) => s.releaseTxTask);

  const session = useSerialSessionStore((s) => s.sessions[sessionId]);

  const [ports, setPorts] = useState<SerialPortInfo[]>([]);
  const [portsLoading, setPortsLoading] = useState(false);
  const [presets, setPresets] = useState<SerialPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState(initialPresetId ?? '');
  const [defaultLogDir, setDefaultLogDir] = useState('');
  const [busy, setBusy] = useState(false);

  // Auto-reply rules loaded once and kept synced with AutoReplyDrawer
  const [autoReplyRules, setAutoReplyRules] = useState<AutoReplyRule[]>([]);
  const autoReplyRulesRef = useRef<AutoReplyRule[]>([]);
  useEffect(() => {
    autoReplyRulesRef.current = autoReplyRules;
  }, [autoReplyRules]);

  // Modals
  const [configOpen, setConfigOpen] = useState(false);
  const [recordingModalOpen, setRecordingModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);

  // Viewport controls
  const [viewMode, setViewMode] = useState<SerialViewMode>('frames');
  const [directionFilter, setDirectionFilter] = useState<SerialDirectionFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Right drawer state
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<SerialDrawerTab>('quick');

  // Bottom send panel state
  const [sendExpanded, setSendExpanded] = useState(true);
  const [selectedTargetClientId, setSelectedTargetClientId] = useState<string | null>(
    null
  );

  // Script runner & pending auto-reply timers
  const scriptRunnerRef = useRef<SerialScriptRunner>(new SerialScriptRunner());
  const replyTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const autoStartedRef = useRef(false);

  // Ensure session exists on mount
  useEffect(() => {
    ensureSession(sessionId);
  }, [ensureSession, sessionId]);

  const clearReplyTimers = useCallback(() => {
    for (const timer of replyTimersRef.current) {
      clearTimeout(timer);
    }
    replyTimersRef.current.clear();
  }, []);

  // Cleanup script worker & timers on unmount
  useEffect(() => {
    const runner = scriptRunnerRef.current;
    return () => {
      runner.stop();
      releaseTxTask(sessionId, 'script');
      clearReplyTimers();
    };
  }, [clearReplyTimers, releaseTxTask, sessionId]);

  const sendBytesRaw = useCallback(
    async (bytes: Uint8Array, targetClientId: string | null = null) => {
      await serialSend(sessionId, Array.from(bytes), targetClientId);
    },
    [sessionId]
  );

  const processIncomingRxFrames = useCallback(
    (frames: SerialFrame[]) => {
      const currentSession = useSerialSessionStore.getState().sessions[sessionId];
      if (!currentSession) return;
      const isLive =
        currentSession.status === 'connected' ||
        currentSession.status === 'listening';

      for (const frame of frames) {
        if (frame.direction !== 'rx') continue;

        // Forward to isolated script worker sandbox
        scriptRunnerRef.current.feedRxFrame(frame);

        // Evaluate auto-reply rules if enabled
        if (isLive && currentSession.autoReplyEnabled) {
          const rules = autoReplyRulesRef.current;
          for (const rule of rules) {
            if (!matchAutoReplyRule(rule, frame.bytes, frame.text)) continue;
            const built = buildTxPayload(
              rule.reply_mode,
              rule.reply_payload,
              rule.reply_eol,
              rule.reply_checksum_mode,
              rule.checksum_skip_bytes ?? 0
            );
            if (built.error || built.bytes.length === 0) continue;

            incrementAutoReplyHit(sessionId, rule.id);
            const target = frame.client_id ?? null;
            const delay = Math.max(0, rule.delay_ms || 0);

            if (delay === 0) {
              void sendBytesRaw(built.bytes, target).catch((err) => {
                setError(sessionId, formatSerialError(err));
              });
            } else {
              const timer = setTimeout(() => {
                replyTimersRef.current.delete(timer);
                void sendBytesRaw(built.bytes, target).catch((err) => {
                  setError(sessionId, formatSerialError(err));
                });
              }, delay);
              replyTimersRef.current.add(timer);
            }
          }
        }
      }
    },
    [incrementAutoReplyHit, sendBytesRaw, sessionId, setError]
  );

  const handleBackendEvent = useCallback(
    (event: SerialStreamEvent) => {
      handleStreamEvent(sessionId, event);
      if (event.event === 'frame_batch') {
        processIncomingRxFrames(event.data.frames);
      } else if (
        event.event === 'status_changed' &&
        (event.data.status === 'disconnected' || event.data.status === 'error')
      ) {
        clearReplyTimers();
      }
    },
    [clearReplyTimers, handleStreamEvent, processIncomingRxFrames, sessionId]
  );

  const refreshPorts = useCallback(async () => {
    setPortsLoading(true);
    try {
      const list = await serialListPorts();
      setPorts(list);
    } catch {
      // Ignore in browser preview without Tauri backend
    } finally {
      setPortsLoading(false);
    }
  }, []);

  const connectWithConfig = useCallback(
    async (
      cfg: SerialTransportConfig,
      parserCfg: FrameParserConfig,
      recCfg: SerialRecordingConfig | null
    ) => {
      setBusy(true);
      setError(sessionId, null);
      setStatus(sessionId, 'connecting');
      try {
        const autoRec =
          recCfg && recCfg.auto_record_on_connect && recCfg.output_dir ? recCfg : null;
        const result = await serialConnect(
          sessionId,
          cfg,
          parserCfg,
          autoRec,
          handleBackendEvent
        );
        handleStreamEvent(sessionId, { event: 'connected', data: result });
        onTitleChange?.(result.target_label);
      } catch (err) {
        const message = formatSerialError(err);
        setStatus(sessionId, 'error', message);
      } finally {
        setBusy(false);
      }
    },
    [handleBackendEvent, handleStreamEvent, onTitleChange, sessionId, setError, setStatus]
  );

  // Initial load: default log dir, presets, ports, auto-reply rules, initialPresetId/autoConnectMock
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let resolvedDir = '';
      try {
        resolvedDir = await appGetDefaultLogDir();
        if (!cancelled) {
          setDefaultLogDir(resolvedDir);
          const current = useSerialSessionStore.getState().sessions[sessionId];
          if (current && !current.recordingConfig.output_dir) {
            updateRecordingConfig(sessionId, {
              ...current.recordingConfig,
              output_dir: resolvedDir,
            });
          }
        }
      } catch {
        // Ignore in browser preview
      }

      void refreshPorts();

      let loadedPresets: SerialPreset[] = [];
      try {
        loadedPresets = await serialListPresets();
        if (!cancelled) setPresets(loadedPresets);
      } catch {
        // Ignore in browser preview
      }

      try {
        const rules = await serialListAutoReplies();
        if (!cancelled) setAutoReplyRules(rules);
      } catch {
        // Ignore in browser preview
      }

      if (cancelled || autoStartedRef.current) return;

      if (initialPresetId) {
        const match = loadedPresets.find((p) => p.id === initialPresetId);
        if (match) {
          autoStartedRef.current = true;
          updateConfig(sessionId, match.config);
          updateParserConfig(sessionId, match.parser_config);
          if (match.default_recording) {
            updateRecordingConfig(sessionId, match.default_recording);
          }
          setSelectedPresetId(match.id);
          onTitleChange?.(match.name);
        }
      } else if (autoConnectMock) {
        autoStartedRef.current = true;
        const mockCfg: SerialTransportConfig = {
          kind: 'mock',
          profile: 'modbus_slave',
          interval_ms: 1500,
        };
        const parserCfg: FrameParserConfig = {
          ...createDefaultFrameParserConfig(),
          checksum_mode: 'crc16_modbus_le',
          protocol_mode: 'modbus_rtu',
        };
        updateConfig(sessionId, mockCfg);
        updateParserConfig(sessionId, parserCfg);
        const recCfg = createDefaultSerialRecordingConfig(resolvedDir);
        await connectWithConfig(mockCfg, parserCfg, recCfg);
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
    refreshPorts,
    sessionId,
    updateConfig,
    updateParserConfig,
    updateRecordingConfig,
  ]);

  const filteredFrames = useMemo(() => {
    const all = session?.frames ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (directionFilter === 'ALL' && !q) return all;

    return all.filter((frame) => {
      if (directionFilter === 'RX' && frame.direction !== 'rx') return false;
      if (directionFilter === 'TX' && frame.direction !== 'tx') return false;
      if (!q) return true;
      if (frame.text && frame.text.toLowerCase().includes(q)) return true;
      if (frame.protocol_summary && frame.protocol_summary.toLowerCase().includes(q)) {
        return true;
      }
      const hex = bytesToHex(frame.bytes).toLowerCase();
      if (hex.includes(q) || hex.replace(/\s+/g, '').includes(q.replace(/\s+/g, ''))) {
        return true;
      }
      return false;
    });
  }, [session?.frames, directionFilter, searchQuery]);

  const handleAcquireTxTask = useCallback(
    (kind: Exclude<SerialTxTaskKind, null>) => tryAcquireTxTask(sessionId, kind),
    [sessionId, tryAcquireTxTask]
  );

  const handleReleaseTxTask = useCallback(
    (kind?: SerialTxTaskKind) => releaseTxTask(sessionId, kind),
    [releaseTxTask, sessionId]
  );

  if (!session) return null;

  const isLive = session.status === 'connected' || session.status === 'listening';
  const isConnecting =
    session.status === 'connecting' || session.status === 'reconnecting';

  const handleToggleConnect = async () => {
    if (isLive || isConnecting) {
      setBusy(true);
      scriptRunnerRef.current.stop();
      clearReplyTimers();
      try {
        await serialDisconnect(sessionId);
        setStatus(sessionId, 'disconnected');
      } catch (err) {
        setError(sessionId, formatSerialError(err));
      } finally {
        setBusy(false);
      }
    } else {
      await connectWithConfig(
        session.config,
        session.parserConfig,
        session.recordingConfig
      );
    }
  };

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    const p = presets.find((item) => item.id === presetId);
    if (!p) return;
    updateConfig(sessionId, p.config);
    updateParserConfig(sessionId, p.parser_config);
    if (p.default_recording) {
      updateRecordingConfig(sessionId, p.default_recording);
    }
    onTitleChange?.(p.name);
  };

  const handleQuickChangePort = (portName: string) => {
    if (session.config.kind !== 'uart') return;
    updateConfig(sessionId, { ...session.config, port_name: portName });
  };

  const handleQuickChangeBaud = (baudRate: number) => {
    if (session.config.kind !== 'uart') return;
    updateConfig(sessionId, { ...session.config, baud_rate: baudRate });
  };

  const handleToggleDtr = async () => {
    const nextDtr = !session.dtr;
    setSignalsLocal(sessionId, nextDtr, session.rts);
    if (session.config.kind === 'uart') {
      updateConfig(sessionId, { ...session.config, dtr: nextDtr });
    }
    if (isLive) {
      try {
        await serialSetSignals(sessionId, nextDtr, session.rts);
      } catch (err) {
        setError(sessionId, formatSerialError(err));
      }
    }
  };

  const handleToggleRts = async () => {
    const nextRts = !session.rts;
    setSignalsLocal(sessionId, session.dtr, nextRts);
    if (session.config.kind === 'uart') {
      updateConfig(sessionId, { ...session.config, rts: nextRts });
    }
    if (isLive) {
      try {
        await serialSetSignals(sessionId, session.dtr, nextRts);
      } catch (err) {
        setError(sessionId, formatSerialError(err));
      }
    }
  };

  const handleDisconnectClient = async (clientId: string) => {
    try {
      await serialDisconnectTcpClient(sessionId, clientId);
    } catch (err) {
      setError(sessionId, formatSerialError(err));
    }
  };

  const handleApplyConfig = (cfg: SerialTransportConfig, connectNow: boolean) => {
    updateConfig(sessionId, cfg);
    if (connectNow) {
      void connectWithConfig(cfg, session.parserConfig, session.recordingConfig);
    }
  };

  const handleApplyParserConfig = async (cfg: FrameParserConfig) => {
    updateParserConfig(sessionId, cfg);
    if (isLive) {
      try {
        await serialUpdateParser(sessionId, cfg);
      } catch (err) {
        setError(sessionId, formatSerialError(err));
        throw err;
      }
    }
  };

  const handleToggleRecording = async () => {
    if (session.recording.is_recording) {
      try {
        const status = await serialStopRecording(sessionId);
        setRecordingStatus(sessionId, status);
      } catch (err) {
        setError(sessionId, formatSerialError(err));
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

    const recCfg: SerialRecordingConfig = {
      ...session.recordingConfig,
      output_dir: outputDir,
    };
    updateRecordingConfig(sessionId, recCfg);

    try {
      const status = await serialStartRecording(sessionId, recCfg);
      setRecordingStatus(sessionId, status);
    } catch (err) {
      setError(sessionId, formatSerialError(err));
    }
  };

  const handleManualSend = async (
    bytes: Uint8Array,
    targetClientId: string | null,
    rawInput: string
  ) => {
    try {
      await sendBytesRaw(bytes, targetClientId);
      if (rawInput) addSendHistory(sessionId, rawInput);
    } catch (err) {
      setError(sessionId, formatSerialError(err));
    }
  };

  const handleQuickSendBytes = async (bytes: Uint8Array) => {
    try {
      await sendBytesRaw(bytes, null);
    } catch (err) {
      setError(sessionId, formatSerialError(err));
      throw err;
    }
  };

  const handleRunScript = (code: string) => {
    if (!tryAcquireTxTask(sessionId, 'script')) {
      appendScriptLog(sessionId, 'warn', t('serial.mutex.stopFirst'));
      return;
    }
    scriptRunnerRef.current.start(code, {
      sendBytes: async (bytes) => {
        await sendBytesRaw(bytes, null);
        appendScriptLog(sessionId, 'tx', bytesToHex(bytes));
      },
      onLog: (level, message) => {
        appendScriptLog(sessionId, level, message);
      },
      onStateChange: (running) => {
        setScriptRunning(sessionId, running);
        if (!running) {
          releaseTxTask(sessionId, 'script');
        }
      },
    });
  };

  const handleStopScript = () => {
    scriptRunnerRef.current.stop();
    releaseTxTask(sessionId, 'script');
  };

  const handleToggleDrawer = (tab?: SerialDrawerTab) => {
    if (tab) {
      if (drawerOpen && drawerTab === tab) {
        setDrawerOpen(false);
      } else {
        setDrawerTab(tab);
        setDrawerOpen(true);
      }
    } else {
      setDrawerOpen((v) => !v);
    }
  };

  const handleSelectFrame = (seq: number) => {
    setSelectedFrame(sessionId, seq);
    if (!drawerOpen) {
      setDrawerTab('inspector');
      setDrawerOpen(true);
    }
  };

  const drawerTabs: Array<{
    id: SerialDrawerTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: 'quick', label: t('serial.drawer.quick'), icon: <Send size={13} /> },
    {
      id: 'inspector',
      label: t('serial.drawer.inspector'),
      icon: <Microscope size={13} />,
    },
    { id: 'modbus', label: t('serial.modbus.tab'), icon: <Cpu size={13} /> },
    {
      id: 'autoReply',
      label: t('serial.drawer.autoReply'),
      icon: <Bot size={13} />,
    },
    { id: 'script', label: t('serial.drawer.script'), icon: <Code2 size={13} /> },
  ];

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
        ports={ports}
        portsLoading={portsLoading}
        presets={presets}
        selectedPresetId={selectedPresetId}
        dtr={session.dtr}
        rts={session.rts}
        isServer={session.isServer}
        clients={session.clients}
        recording={session.recording}
        busy={busy}
        drawerOpen={drawerOpen}
        drawerTab={drawerTab}
        onSelectPreset={handleSelectPreset}
        onRefreshPorts={() => void refreshPorts()}
        onQuickChangePort={handleQuickChangePort}
        onQuickChangeBaud={handleQuickChangeBaud}
        onToggleDtr={() => void handleToggleDtr()}
        onToggleRts={() => void handleToggleRts()}
        onDisconnectClient={(id) => void handleDisconnectClient(id)}
        onOpenConfig={() => setConfigOpen(true)}
        onToggleConnect={() => void handleToggleConnect()}
        onToggleRecording={() => void handleToggleRecording()}
        onOpenRecordingModal={() => setRecordingModalOpen(true)}
        onOpenExportModal={() => setExportModalOpen(true)}
        onToggleDrawer={handleToggleDrawer}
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

      {/* Main split: left viewport + manual send, right collapsible drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <MonitorViewport
            status={session.status}
            frames={filteredFrames}
            totalFramesCount={session.frames.length}
            evictedFrames={session.evictedFrames}
            selectedFrameSeq={session.selectedFrameSeq}
            viewMode={viewMode}
            encoding={session.encoding}
            directionFilter={directionFilter}
            searchQuery={searchQuery}
            stats={session.stats}
            onChangeViewMode={setViewMode}
            onChangeEncoding={(enc) => setEncoding(sessionId, enc)}
            onChangeDirectionFilter={setDirectionFilter}
            onChangeSearch={setSearchQuery}
            onSelectFrame={handleSelectFrame}
            onClear={() => clearFrames(sessionId)}
          />

          <ManualSendBar
            connected={isLive}
            isServer={session.isServer}
            clients={session.clients}
            sendHistory={session.sendHistory}
            activeTxTask={session.activeTxTask}
            onAcquireTxTask={handleAcquireTxTask}
            onReleaseTxTask={handleReleaseTxTask}
            sendExpanded={sendExpanded}
            onToggleSendExpanded={() => setSendExpanded((v) => !v)}
            onTargetClientChange={setSelectedTargetClientId}
            fileSendContent={
              <FileSendTab
                sessionId={sessionId}
                connected={isLive}
                isServer={session.isServer}
                clients={session.clients}
                progress={session.fileSendProgress}
                activeTxTask={session.activeTxTask}
                onAcquireTxTask={handleAcquireTxTask}
                onReleaseTxTask={handleReleaseTxTask}
              />
            }
            onSend={handleManualSend}
          />
        </div>

        {drawerOpen && (
          <div
            className="flex w-[340px] shrink-0 flex-col border-l xl:w-[392px]"
            style={{
              backgroundColor: 'var(--bg-sidebar)',
              borderColor: 'var(--border-default)',
            }}
          >
            {/* Drawer Tab Header */}
            <div
              className="flex shrink-0 items-center overflow-x-auto border-b px-1 pt-1 select-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {drawerTabs.map((item) => {
                const active = drawerTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDrawerTab(item.id)}
                    className="flex flex-1 items-center justify-center gap-1 border-b-2 px-1.5 pb-1.5 text-[11px] font-medium whitespace-nowrap transition-colors"
                    style={{
                      borderColor: active ? 'var(--accent-primary)' : 'transparent',
                      color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Active Drawer Body */}
            <div className="min-h-0 flex-1 overflow-hidden">
              {drawerTab === 'quick' && (
                <QuickSendDrawer
                  sessionId={sessionId}
                  onSendBytes={handleQuickSendBytes}
                  isConnected={isLive}
                  activeTxTask={session.activeTxTask}
                  onAcquireTxTask={handleAcquireTxTask}
                  onReleaseTxTask={handleReleaseTxTask}
                />
              )}
              {drawerTab === 'inspector' && (
                <FrameInspectorDrawer
                  sessionId={sessionId}
                  isConnected={isLive}
                  onApplyParserConfig={handleApplyParserConfig}
                />
              )}
              {drawerTab === 'modbus' && (
                <ModbusMasterDrawer
                  sessionId={sessionId}
                  connected={isLive}
                  transportKind={session.config.kind}
                  targetClientId={selectedTargetClientId}
                  activeTxTask={session.activeTxTask}
                  onAcquireTxTask={handleAcquireTxTask}
                  onReleaseTxTask={handleReleaseTxTask}
                />
              )}
              {drawerTab === 'autoReply' && (
                <AutoReplyDrawer
                  sessionId={sessionId}
                  rules={autoReplyRules}
                  onRulesChange={setAutoReplyRules}
                />
              )}
              {drawerTab === 'script' && (
                <ScriptRunnerDrawer
                  sessionId={sessionId}
                  isConnected={isLive}
                  scriptRunning={session.scriptRunning}
                  scriptLogs={session.scriptLogs}
                  onRunScript={handleRunScript}
                  onStopScript={handleStopScript}
                  onClearLogs={() => clearScriptLogs(sessionId)}
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      <ConnectionConfigModal
        open={configOpen}
        initialConfig={session.config}
        parserConfig={session.parserConfig}
        recordingConfig={session.recordingConfig}
        ports={ports}
        portsLoading={portsLoading}
        presets={presets}
        onClose={() => setConfigOpen(false)}
        onRefreshPorts={() => void refreshPorts()}
        onApply={handleApplyConfig}
        onPresetsChange={setPresets}
      />

      <SerialRecordingModal
        open={recordingModalOpen}
        onClose={() => setRecordingModalOpen(false)}
        config={session.recordingConfig}
        onSaveConfig={(nextCfg) => updateRecordingConfig(sessionId, nextCfg)}
        defaultLogDir={defaultLogDir}
      />

      <SerialExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        frames={session.frames}
        filteredFrames={filteredFrames}
      />
    </div>
  );
};

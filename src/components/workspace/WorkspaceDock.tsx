import React, {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewHeaderActionsProps,
  type IDockviewPanelProps,
} from 'dockview';
import { Loader2, Plus } from 'lucide-react';
import { t as translateNow, useT } from '@/core/i18n';
import { getToolById, type ToolId } from '@/core/tool-registry';
import { useToolBridgeStore } from '@/core/tool-bridge';
import { RttToolPanel } from '@/tools/rtt/components/RttToolPanel';
import { useRttSessionStore } from '@/tools/rtt/store/rttSessionStore';
import { rttDisconnect, rttStopRecording } from '@/tools/rtt/api';
import { BinToolPanel } from '@/tools/bin/components/BinToolPanel';
import { useBinToolkitStore } from '@/tools/bin/store/binToolkitStore';
import { SerialToolPanel } from '@/tools/serial/components/SerialToolPanel';
import { useSerialSessionStore } from '@/tools/serial/store/serialSessionStore';
import { serialDisconnect, serialStopRecording } from '@/tools/serial/api';
import { WaveformToolPanel } from '@/tools/waveform/components/WaveformToolPanel';
import { useWaveformStore } from '@/tools/waveform/store/waveformStore';
import {
  TabCloseContext,
  TabHeader,
  type WorkspaceTabParams,
} from './TabHeader';
import { WelcomePanel } from './WelcomePanel';

export interface SimpleToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

// Lazy-loaded Phase 5 Wave 1 panels
const LazyMapFileToolPanel = lazy(() =>
  import('@/tools/map-file/components/MapFileToolPanel').then((m) => ({
    default: m.MapFileToolPanel,
  })),
);
const LazyCrcToolPanel = lazy(() =>
  import('@/tools/crc/components/CrcToolPanel').then((m) => ({
    default: m.CrcToolPanel,
  })),
);
const LazyBccToolPanel = lazy(() =>
  import('@/tools/bcc/components/BccToolPanel').then((m) => ({
    default: m.BccToolPanel,
  })),
);
const LazyFileSummaryToolPanel = lazy(() =>
  import('@/tools/file-summary/components/FileSummaryToolPanel').then((m) => ({
    default: m.FileSummaryToolPanel,
  })),
);
const LazyHexToolPanel = lazy(() =>
  import('@/tools/hex/components/HexToolPanel').then((m) => ({
    default: m.HexToolPanel,
  })),
);
const LazyBase64ToolPanel = lazy(() =>
  import('@/tools/base64/components/Base64ToolPanel').then((m) => ({
    default: m.Base64ToolPanel,
  })),
);
const LazyTimestampToolPanel = lazy(() =>
  import('@/tools/timestamp/components/TimestampToolPanel').then((m) => ({
    default: m.TimestampToolPanel,
  })),
);
const LazyLoopbackToolPanel = lazy(() =>
  import('@/tools/loopback/components/LoopbackToolPanel').then((m) => ({
    default: m.LoopbackToolPanel,
  })),
);

// Lazy-loaded Phase 5 Wave 2 panels
const LazyJsonToolPanel = lazy(() =>
  import('@/tools/json/components/JsonToolPanel').then((m) => ({
    default: m.JsonToolPanel,
  })),
);
const LazyXmlToolPanel = lazy(() =>
  import('@/tools/xml/components/XmlToolPanel').then((m) => ({
    default: m.XmlToolPanel,
  })),
);
const LazyIpPortToolPanel = lazy(() =>
  import('@/tools/ip-port/components/IpPortToolPanel').then((m) => ({
    default: m.IpPortToolPanel,
  })),
);
const LazyWebSocketToolPanel = lazy(() =>
  import('@/tools/websocket/components/WebSocketToolPanel').then((m) => ({
    default: m.WebSocketToolPanel,
  })),
);
const LazyQrCodeToolPanel = lazy(() =>
  import('@/tools/qrcode/components/QrCodeToolPanel').then((m) => ({
    default: m.QrCodeToolPanel,
  })),
);
const LazyMermaidToolPanel = lazy(() =>
  import('@/tools/mermaid/components/MermaidToolPanel').then((m) => ({
    default: m.MermaidToolPanel,
  })),
);
const LazyDrawioToolPanel = lazy(() =>
  import('@/tools/drawio/components/DrawioToolPanel').then((m) => ({
    default: m.DrawioToolPanel,
  })),
);
const LazyOfflineFlowToolPanel = lazy(() =>
  import('@/tools/offline-flow/components/OfflineFlowToolPanel').then((m) => ({
    default: m.OfflineFlowToolPanel,
  })),
);

export interface OpenRttSessionOptions {
  initialPresetId?: string;
  autoConnectMock?: boolean;
  title?: string;
}

export interface OpenBinToolkitOptions {
  initialFilePath?: string;
  title?: string;
}

export interface OpenSerialSessionOptions {
  initialPresetId?: string;
  autoConnectMock?: boolean;
  title?: string;
}

export interface OpenWaveformPlotterOptions {
  title?: string;
}

export interface WorkspaceDockProps {
  onOpenPalette?: () => void;
}

export interface WorkspaceDockHandle {
  openRttSession: (options?: OpenRttSessionOptions) => void;
  openBinToolkit: (options?: OpenBinToolkitOptions) => void;
  openSerialSession: (options?: OpenSerialSessionOptions) => void;
  openWaveformPlotter: (options?: OpenWaveformPlotterOptions) => void;
  openTool: (toolId: ToolId) => void;
  startMockDemo: () => void;
}

function generateSessionId(prefix = 'rtt'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const DockviewActionsContext = React.createContext<{
  openTool: (toolId: ToolId) => void;
  isUserRenamed: (panelId: string) => boolean;
}>({
  openTool: () => {},
  isUserRenamed: () => false,
});

function usePanelActive(api: IDockviewPanelProps['api']): boolean {
  const [isActive, setIsActive] = useState<boolean>(api.isActive);

  useEffect(() => {
    setIsActive(api.isActive);
    const disposable = api.onDidActiveChange((e) => {
      setIsActive(e.isActive);
    });
    return () => disposable.dispose();
  }, [api]);

  return isActive;
}

const PanelLoadingFallback: React.FC = () => {
  const t = useT();
  return (
    <div className="flex h-full w-full items-center justify-center gap-2 bg-[var(--bg-panel)] text-[12.5px] text-[var(--text-muted)]">
      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent-primary)]" />
      <span>{t('shell.loadingPanel')}</span>
    </div>
  );
};

function createLazyToolWrapper(
  LazyComponent: React.LazyExoticComponent<React.ComponentType<SimpleToolPanelProps>>,
): React.FC<IDockviewPanelProps<WorkspaceTabParams>> {
  return function LazyToolPanelWrapper({ api, params }) {
    const { isUserRenamed } = React.useContext(DockviewActionsContext);
    const isActive = usePanelActive(api);

    const handleTitleChange = useCallback(
      (nextTitle: string) => {
        const trimmed = nextTitle.trim();
        if (!trimmed || isUserRenamed(api.id)) {
          return;
        }
        api.setTitle(trimmed);
      },
      [api, isUserRenamed],
    );

    return (
      <div className="h-full w-full overflow-hidden bg-[var(--bg-panel)]">
        <Suspense fallback={<PanelLoadingFallback />}>
          <LazyComponent
            sessionId={params.sessionId}
            isActive={isActive}
            onTitleChange={handleTitleChange}
          />
        </Suspense>
      </div>
    );
  };
}

const RttPanelWrapper: React.FC<IDockviewPanelProps<WorkspaceTabParams>> = ({
  api,
  params,
}) => {
  const { isUserRenamed } = React.useContext(DockviewActionsContext);
  const isActive = usePanelActive(api);

  const handleTitleChange = useCallback(
    (nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || isUserRenamed(api.id)) {
        return;
      }
      api.setTitle(trimmed);
    },
    [api, isUserRenamed],
  );

  return (
    <div className="h-full w-full overflow-hidden bg-[var(--bg-panel)]">
      <RttToolPanel
        sessionId={params.sessionId}
        initialPresetId={params.initialPresetId}
        autoConnectMock={params.autoConnectMock}
        isActive={isActive}
        onTitleChange={handleTitleChange}
      />
    </div>
  );
};

const BinPanelWrapper: React.FC<IDockviewPanelProps<WorkspaceTabParams>> = ({
  api,
  params,
}) => {
  const { isUserRenamed } = React.useContext(DockviewActionsContext);
  const isActive = usePanelActive(api);

  const handleTitleChange = useCallback(
    (nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || isUserRenamed(api.id)) {
        return;
      }
      api.setTitle(trimmed);
    },
    [api, isUserRenamed],
  );

  return (
    <div className="h-full w-full overflow-hidden bg-[var(--bg-panel)]">
      <BinToolPanel
        sessionId={params.sessionId}
        initialFilePath={params.initialFilePath}
        isActive={isActive}
        onTitleChange={handleTitleChange}
      />
    </div>
  );
};

const SerialPanelWrapper: React.FC<IDockviewPanelProps<WorkspaceTabParams>> = ({
  api,
  params,
}) => {
  const { isUserRenamed } = React.useContext(DockviewActionsContext);
  const isActive = usePanelActive(api);

  const handleTitleChange = useCallback(
    (nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || isUserRenamed(api.id)) {
        return;
      }
      api.setTitle(trimmed);
    },
    [api, isUserRenamed],
  );

  return (
    <div className="h-full w-full overflow-hidden bg-[var(--bg-panel)]">
      <SerialToolPanel
        sessionId={params.sessionId}
        initialPresetId={params.initialPresetId}
        autoConnectMock={params.autoConnectMock}
        isActive={isActive}
        onTitleChange={handleTitleChange}
      />
    </div>
  );
};

const WaveformPanelWrapper: React.FC<IDockviewPanelProps<WorkspaceTabParams>> = ({
  api,
  params,
}) => {
  const { isUserRenamed } = React.useContext(DockviewActionsContext);
  const isActive = usePanelActive(api);

  const handleTitleChange = useCallback(
    (nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed || isUserRenamed(api.id)) {
        return;
      }
      api.setTitle(trimmed);
    },
    [api, isUserRenamed],
  );

  return (
    <div className="h-full w-full overflow-hidden bg-[var(--bg-panel)]">
      <WaveformToolPanel
        sessionId={params.sessionId}
        isActive={isActive}
        onTitleChange={handleTitleChange}
      />
    </div>
  );
};

const RightHeaderActions: React.FC<IDockviewHeaderActionsProps> = ({
  containerApi,
}) => {
  const t = useT();
  const { openTool } = React.useContext(DockviewActionsContext);

  const handleNewTab = () => {
    const activeParams = containerApi?.activePanel?.params as
      | Partial<WorkspaceTabParams>
      | undefined;
    const toolId = activeParams?.toolId;
    if (toolId && getToolById(toolId)?.status === 'active') {
      openTool(toolId);
      return;
    }
    openTool('rtt-viewer');
  };

  return (
    <div className="flex h-full items-center px-1">
      <button
        type="button"
        onClick={handleNewTab}
        title={t('shell.activityBar.newToolTab')}
        aria-label={t('shell.activityBar.newToolTab')}
        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};

const PANEL_COMPONENTS: Record<string, React.FC<IDockviewPanelProps<WorkspaceTabParams>>> = {
  // Core Phase 1-4 tools
  'rtt-viewer': RttPanelWrapper,
  'bin-toolkit': BinPanelWrapper,
  'serial-monitor': SerialPanelWrapper,
  'waveform-plotter': WaveformPanelWrapper,
  // Phase 5 Wave 1 lazy tools
  'map-file-visualizer': createLazyToolWrapper(LazyMapFileToolPanel),
  'crc-calculator': createLazyToolWrapper(LazyCrcToolPanel),
  'bcc-lrc-checksum': createLazyToolWrapper(LazyBccToolPanel),
  'file-summary-tool': createLazyToolWrapper(LazyFileSummaryToolPanel),
  'hex-converter': createLazyToolWrapper(LazyHexToolPanel),
  'base64-tool': createLazyToolWrapper(LazyBase64ToolPanel),
  'timestamp-tool': createLazyToolWrapper(LazyTimestampToolPanel),
  'loopback-test': createLazyToolWrapper(LazyLoopbackToolPanel),
  // Phase 5 Wave 2 lazy tools
  'json-visualizer': createLazyToolWrapper(LazyJsonToolPanel),
  'xml-formatter': createLazyToolWrapper(LazyXmlToolPanel),
  'ip-port-tool': createLazyToolWrapper(LazyIpPortToolPanel),
  'websocket-tool': createLazyToolWrapper(LazyWebSocketToolPanel),
  'qrcode-tool': createLazyToolWrapper(LazyQrCodeToolPanel),
  'mermaid-tool': createLazyToolWrapper(LazyMermaidToolPanel),
  'drawio-tool': createLazyToolWrapper(LazyDrawioToolPanel),
  'offline-flow-tool': createLazyToolWrapper(LazyOfflineFlowToolPanel),
};

const TAB_COMPONENTS = {
  'eu-tab': TabHeader,
};

const EMBEDDED_DOCKVIEW_THEME = {
  name: 'embedded-utils',
  className: 'eu-dockview',
};

export const WorkspaceDock = forwardRef<WorkspaceDockHandle, WorkspaceDockProps>(
  function WorkspaceDock({ onOpenPalette }, ref) {
    const apiRef = useRef<DockviewApi | null>(null);
    const countersRef = useRef<Partial<Record<string, number>>>({});
    const mockCounterRef = useRef(0);
    const userRenamedIdsRef = useRef<Set<string>>(new Set());
    const closingIdsRef = useRef<Set<string>>(new Set());
    const [panelCount, setPanelCount] = useState(0);

    const nextToolCounter = useCallback((key: string) => {
      const next = (countersRef.current[key] ?? 0) + 1;
      countersRef.current[key] = next;
      return next;
    }, []);

    const openRttSession = useCallback(
      (options?: OpenRttSessionOptions) => {
        const api = apiRef.current;
        if (!api) {
          return;
        }

        const sessionId = generateSessionId('rtt');
        let title = options?.title?.trim();

        if (!title) {
          if (options?.autoConnectMock) {
            mockCounterRef.current += 1;
            title = translateNow('shell.tab.mockDemoTitle', {
              index: mockCounterRef.current,
            });
          } else {
            title = translateNow('shell.tab.defaultRttTitle', {
              index: nextToolCounter('rtt-viewer'),
            });
          }
        }

        const params: WorkspaceTabParams = {
          toolId: 'rtt-viewer',
          sessionId,
          initialPresetId: options?.initialPresetId,
          autoConnectMock: options?.autoConnectMock,
        };

        api.addPanel({
          id: sessionId,
          component: 'rtt-viewer',
          tabComponent: 'eu-tab',
          title,
          params,
        });
      },
      [nextToolCounter],
    );

    const openBinToolkit = useCallback(
      (options?: OpenBinToolkitOptions) => {
        const api = apiRef.current;
        if (!api) {
          return;
        }

        const sessionId = generateSessionId('bin');
        const title =
          options?.title?.trim() ||
          translateNow('shell.tab.defaultBinTitle', {
            index: nextToolCounter('bin-toolkit'),
          });

        const params: WorkspaceTabParams = {
          toolId: 'bin-toolkit',
          sessionId,
          initialFilePath: options?.initialFilePath,
        };

        api.addPanel({
          id: sessionId,
          component: 'bin-toolkit',
          tabComponent: 'eu-tab',
          title,
          params,
        });
      },
      [nextToolCounter],
    );

    const openSerialSession = useCallback(
      (options?: OpenSerialSessionOptions) => {
        const api = apiRef.current;
        if (!api) {
          return;
        }

        const sessionId = generateSessionId('serial');
        const title =
          options?.title?.trim() ||
          translateNow('shell.tab.defaultSerialTitle', {
            index: nextToolCounter('serial-monitor'),
          });

        const params: WorkspaceTabParams = {
          toolId: 'serial-monitor',
          sessionId,
          initialPresetId: options?.initialPresetId,
          autoConnectMock: options?.autoConnectMock,
        };

        api.addPanel({
          id: sessionId,
          component: 'serial-monitor',
          tabComponent: 'eu-tab',
          title,
          params,
        });
      },
      [nextToolCounter],
    );

    const openWaveformPlotter = useCallback(
      (options?: OpenWaveformPlotterOptions) => {
        const api = apiRef.current;
        if (!api) {
          return;
        }

        const sessionId = generateSessionId('wave');
        const title =
          options?.title?.trim() ||
          translateNow('shell.tab.defaultWaveformTitle', {
            index: nextToolCounter('waveform-plotter'),
          });

        const params: WorkspaceTabParams = {
          toolId: 'waveform-plotter',
          sessionId,
        };

        api.addPanel({
          id: sessionId,
          component: 'waveform-plotter',
          tabComponent: 'eu-tab',
          title,
          params,
        });
      },
      [nextToolCounter],
    );

    const openTool = useCallback(
      (toolId: ToolId) => {
        if (toolId === 'rtt-viewer') {
          openRttSession();
          return;
        }
        if (toolId === 'bin-toolkit') {
          openBinToolkit();
          return;
        }
        if (toolId === 'serial-monitor') {
          openSerialSession();
          return;
        }
        if (toolId === 'waveform-plotter') {
          openWaveformPlotter();
          return;
        }

        const api = apiRef.current;
        const tool = getToolById(toolId);
        if (!api || !tool || tool.status !== 'active' || !(toolId in PANEL_COMPONENTS)) {
          return;
        }

        const sessionId = generateSessionId(toolId);
        const title = translateNow('shell.tab.defaultTitle', {
          name: translateNow(tool.shortNameKey),
          index: nextToolCounter(toolId),
        });

        const params: WorkspaceTabParams = {
          toolId,
          sessionId,
        };

        api.addPanel({
          id: sessionId,
          component: toolId,
          tabComponent: 'eu-tab',
          title,
          params,
        });
      },
      [
        openRttSession,
        openBinToolkit,
        openSerialSession,
        openWaveformPlotter,
        nextToolCounter,
      ],
    );

    const startMockDemo = useCallback(() => {
      openRttSession({ autoConnectMock: true });
    }, [openRttSession]);

    useImperativeHandle(
      ref,
      () => ({
        openRttSession,
        openBinToolkit,
        openSerialSession,
        openWaveformPlotter,
        openTool,
        startMockDemo,
      }),
      [
        openRttSession,
        openBinToolkit,
        openSerialSession,
        openWaveformPlotter,
        openTool,
        startMockDemo,
      ],
    );

    // Subscribe to tool-bridge requests
    const openToolRequest = useToolBridgeStore((s) => s.openToolRequest);
    const pendingMermaidImport = useToolBridgeStore((s) => s.pendingMermaidImport);
    const clearOpenToolRequest = useToolBridgeStore((s) => s.clearOpenToolRequest);

    useEffect(() => {
      if (!openToolRequest) {
        return;
      }
      openTool(openToolRequest.toolId);
      clearOpenToolRequest(openToolRequest.id);
    }, [openToolRequest, openTool, clearOpenToolRequest]);

    useEffect(() => {
      if (!pendingMermaidImport) {
        return;
      }
      const api = apiRef.current;
      if (!api) {
        return;
      }
      const existing = api.panels.find((p) => {
        const params = p.params as Partial<WorkspaceTabParams> | undefined;
        return params?.toolId === 'mermaid-tool';
      });
      if (existing) {
        existing.api.setActive();
      } else {
        openTool('mermaid-tool');
      }
    }, [pendingMermaidImport, openTool]);

    const markUserRenamed = useCallback((panelId: string) => {
      userRenamedIdsRef.current.add(panelId);
    }, []);

    const isUserRenamed = useCallback((panelId: string) => {
      return userRenamedIdsRef.current.has(panelId);
    }, []);

    const requestClose = useCallback(async (panelId: string) => {
      const api = apiRef.current;
      if (!api) {
        return;
      }
      const panel = api.getPanel(panelId);
      if (!panel) {
        return;
      }
      if (closingIdsRef.current.has(panelId)) {
        return;
      }

      const params = panel.params as Partial<WorkspaceTabParams> | undefined;
      const toolId = params?.toolId;

      if (toolId === 'bin-toolkit') {
        closingIdsRef.current.add(panelId);
        try {
          useBinToolkitStore.getState().removeSession(panelId);
          userRenamedIdsRef.current.delete(panelId);
          panel.api.close();
        } finally {
          closingIdsRef.current.delete(panelId);
        }
        return;
      }

      if (toolId === 'waveform-plotter') {
        closingIdsRef.current.add(panelId);
        try {
          useWaveformStore.getState().removeSession(panelId);
          userRenamedIdsRef.current.delete(panelId);
          panel.api.close();
        } finally {
          closingIdsRef.current.delete(panelId);
        }
        return;
      }

      if (toolId === 'serial-monitor') {
        const session = useSerialSessionStore.getState().sessions[panelId];
        const isConnected =
          session?.status === 'connected' ||
          session?.status === 'listening' ||
          session?.status === 'connecting' ||
          session?.status === 'reconnecting';
        const isRecording = Boolean(session?.recording?.is_recording);

        if (isConnected || isRecording) {
          const title = panel.title || panelId;
          const confirmKey =
            isConnected && isRecording
              ? 'shell.tab.closeConfirmBoth'
              : isRecording
                ? 'shell.tab.closeConfirmRecording'
                : 'shell.tab.closeConfirmConnected';
          const confirmed = window.confirm(translateNow(confirmKey, { title }));
          if (!confirmed) {
            return;
          }
        }

        closingIdsRef.current.add(panelId);
        try {
          if (isRecording) {
            await serialStopRecording(panelId).catch(() => undefined);
          }
          if (isConnected) {
            await serialDisconnect(panelId).catch(() => undefined);
          }
          useSerialSessionStore.getState().removeSession(panelId);
          userRenamedIdsRef.current.delete(panelId);
          panel.api.close();
        } finally {
          closingIdsRef.current.delete(panelId);
        }
        return;
      }

      if (toolId === 'rtt-viewer') {
        const session = useRttSessionStore.getState().sessions[panelId];
        const isConnected =
          session?.status === 'connected' ||
          session?.status === 'connecting' ||
          session?.status === 'reconnecting';
        const isRecording = Boolean(session?.recording?.is_recording);

        if (isConnected || isRecording) {
          const title = panel.title || panelId;
          const confirmKey =
            isConnected && isRecording
              ? 'shell.tab.closeConfirmBoth'
              : isRecording
                ? 'shell.tab.closeConfirmRecording'
                : 'shell.tab.closeConfirmConnected';
          const confirmed = window.confirm(translateNow(confirmKey, { title }));
          if (!confirmed) {
            return;
          }
        }

        closingIdsRef.current.add(panelId);
        try {
          if (isRecording) {
            await rttStopRecording(panelId).catch(() => undefined);
          }
          if (isConnected) {
            await rttDisconnect(panelId).catch(() => undefined);
          }
          useRttSessionStore.getState().removeSession(panelId);
          userRenamedIdsRef.current.delete(panelId);
          panel.api.close();
        } finally {
          closingIdsRef.current.delete(panelId);
        }
        return;
      }

      // Generic stateless/utility tool panels close directly with no confirm prompt
      closingIdsRef.current.add(panelId);
      try {
        userRenamedIdsRef.current.delete(panelId);
        panel.api.close();
      } finally {
        closingIdsRef.current.delete(panelId);
      }
    }, []);

    const onReady = useCallback((event: DockviewReadyEvent) => {
      const api = event.api;
      apiRef.current = api;
      setPanelCount(api.panels.length);

      api.onDidAddPanel(() => {
        setPanelCount(api.panels.length);
      });

      api.onDidRemovePanel((removed) => {
        setPanelCount(api.panels.length);
        const id = removed.id;
        if (!closingIdsRef.current.has(id)) {
          const params = removed.params as Partial<WorkspaceTabParams> | undefined;
          if (params?.toolId === 'bin-toolkit') {
            useBinToolkitStore.getState().removeSession(id);
          } else if (params?.toolId === 'waveform-plotter') {
            useWaveformStore.getState().removeSession(id);
          } else if (params?.toolId === 'serial-monitor') {
            const session = useSerialSessionStore.getState().sessions[id];
            if (session) {
              if (session.recording?.is_recording) {
                void serialStopRecording(id).catch(() => undefined);
              }
              if (
                session.status === 'connected' ||
                session.status === 'listening' ||
                session.status === 'connecting' ||
                session.status === 'reconnecting'
              ) {
                void serialDisconnect(id).catch(() => undefined);
              }
              useSerialSessionStore.getState().removeSession(id);
            }
          } else if (params?.toolId === 'rtt-viewer') {
            const session = useRttSessionStore.getState().sessions[id];
            if (session) {
              if (session.recording?.is_recording) {
                void rttStopRecording(id).catch(() => undefined);
              }
              if (
                session.status === 'connected' ||
                session.status === 'connecting' ||
                session.status === 'reconnecting'
              ) {
                void rttDisconnect(id).catch(() => undefined);
              }
              useRttSessionStore.getState().removeSession(id);
            }
          }
          userRenamedIdsRef.current.delete(id);
        }
      });
    }, []);

    const tabCloseCtx = useMemo(
      () => ({ requestClose, markUserRenamed }),
      [requestClose, markUserRenamed],
    );

    const dockActionsCtx = useMemo(
      () => ({ openTool, isUserRenamed }),
      [openTool, isUserRenamed],
    );

    return (
      <TabCloseContext.Provider value={tabCloseCtx}>
        <DockviewActionsContext.Provider value={dockActionsCtx}>
          <div className="relative h-full w-full overflow-hidden">
            <DockviewReact
              className="eu-dockview"
              theme={EMBEDDED_DOCKVIEW_THEME}
              components={PANEL_COMPONENTS}
              tabComponents={TAB_COMPONENTS}
              rightHeaderActionsComponent={RightHeaderActions}
              onReady={onReady}
            />
            {panelCount === 0 && (
              <WelcomePanel
                onOpenTool={openTool}
                onStartMockDemo={startMockDemo}
                onOpenPalette={onOpenPalette}
              />
            )}
          </div>
        </DockviewActionsContext.Provider>
      </TabCloseContext.Provider>
    );
  },
);

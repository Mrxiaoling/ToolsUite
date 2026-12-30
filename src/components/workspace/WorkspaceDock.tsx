import React, {
  forwardRef,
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
import { Plus } from 'lucide-react';
import { t as translateNow, useT } from '@/core/i18n';
import type { ToolId } from '@/core/tool-registry';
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
  openRttSession: (options?: OpenRttSessionOptions) => void;
  openBinToolkit: (options?: OpenBinToolkitOptions) => void;
  openSerialSession: (options?: OpenSerialSessionOptions) => void;
  openWaveformPlotter: (options?: OpenWaveformPlotterOptions) => void;
  isUserRenamed: (panelId: string) => boolean;
}>({
  openRttSession: () => {},
  openBinToolkit: () => {},
  openSerialSession: () => {},
  openWaveformPlotter: () => {},
  isUserRenamed: () => false,
});

const RttPanelWrapper: React.FC<IDockviewPanelProps<WorkspaceTabParams>> = ({
  api,
  params,
}) => {
  const { isUserRenamed } = React.useContext(DockviewActionsContext);
  const [isActive, setIsActive] = useState<boolean>(api.isActive);

  useEffect(() => {
    setIsActive(api.isActive);
    const disposable = api.onDidActiveChange((e) => {
      setIsActive(e.isActive);
    });
    return () => disposable.dispose();
  }, [api]);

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
  const [isActive, setIsActive] = useState<boolean>(api.isActive);

  useEffect(() => {
    setIsActive(api.isActive);
    const disposable = api.onDidActiveChange((e) => {
      setIsActive(e.isActive);
    });
    return () => disposable.dispose();
  }, [api]);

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
  const [isActive, setIsActive] = useState<boolean>(api.isActive);

  useEffect(() => {
    setIsActive(api.isActive);
    const disposable = api.onDidActiveChange((e) => {
      setIsActive(e.isActive);
    });
    return () => disposable.dispose();
  }, [api]);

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
  const [isActive, setIsActive] = useState<boolean>(api.isActive);

  useEffect(() => {
    setIsActive(api.isActive);
    const disposable = api.onDidActiveChange((e) => {
      setIsActive(e.isActive);
    });
    return () => disposable.dispose();
  }, [api]);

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
  const {
    openRttSession,
    openBinToolkit,
    openSerialSession,
    openWaveformPlotter,
  } = React.useContext(DockviewActionsContext);

  const handleNewTab = () => {
    const activeParams = containerApi?.activePanel?.params as
      | Partial<WorkspaceTabParams>
      | undefined;
    if (activeParams?.toolId === 'bin-toolkit') {
      openBinToolkit();
      return;
    }
    if (activeParams?.toolId === 'serial-monitor') {
      openSerialSession();
      return;
    }
    if (activeParams?.toolId === 'waveform-plotter') {
      openWaveformPlotter();
      return;
    }
    openRttSession();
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

const PANEL_COMPONENTS = {
  'rtt-viewer': RttPanelWrapper,
  'bin-toolkit': BinPanelWrapper,
  'serial-monitor': SerialPanelWrapper,
  'waveform-plotter': WaveformPanelWrapper,
};

const TAB_COMPONENTS = {
  'eu-tab': TabHeader,
};

const EMBEDDED_DOCKVIEW_THEME = {
  name: 'embedded-utils',
  className: 'eu-dockview',
};

export const WorkspaceDock = forwardRef<WorkspaceDockHandle>(function WorkspaceDock(
  _props,
  ref,
) {
  const apiRef = useRef<DockviewApi | null>(null);
  const rttCounterRef = useRef(0);
  const binCounterRef = useRef(0);
  const serialCounterRef = useRef(0);
  const waveformCounterRef = useRef(0);
  const mockCounterRef = useRef(0);
  const userRenamedIdsRef = useRef<Set<string>>(new Set());
  const closingIdsRef = useRef<Set<string>>(new Set());
  const [panelCount, setPanelCount] = useState(0);

  const openRttSession = useCallback((options?: OpenRttSessionOptions) => {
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
        rttCounterRef.current += 1;
        title = translateNow('shell.tab.defaultRttTitle', {
          index: rttCounterRef.current,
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
  }, []);

  const openBinToolkit = useCallback((options?: OpenBinToolkitOptions) => {
    const api = apiRef.current;
    if (!api) {
      return;
    }

    const sessionId = generateSessionId('bin');
    let title = options?.title?.trim();

    if (!title) {
      binCounterRef.current += 1;
      title = translateNow('shell.tab.defaultBinTitle', {
        index: binCounterRef.current,
      });
    }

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
  }, []);

  const openSerialSession = useCallback((options?: OpenSerialSessionOptions) => {
    const api = apiRef.current;
    if (!api) {
      return;
    }

    const sessionId = generateSessionId('serial');
    let title = options?.title?.trim();

    if (!title) {
      serialCounterRef.current += 1;
      title = translateNow('shell.tab.defaultSerialTitle', {
        index: serialCounterRef.current,
      });
    }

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
  }, []);

  const openWaveformPlotter = useCallback(
    (options?: OpenWaveformPlotterOptions) => {
      const api = apiRef.current;
      if (!api) {
        return;
      }

      const sessionId = generateSessionId('wave');
      let title = options?.title?.trim();

      if (!title) {
        waveformCounterRef.current += 1;
        title = translateNow('shell.tab.defaultWaveformTitle', {
          index: waveformCounterRef.current,
        });
      }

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
    [],
  );

  const openTool = useCallback(
    (toolId: ToolId) => {
      if (toolId === 'rtt-viewer') {
        openRttSession();
      } else if (toolId === 'bin-toolkit') {
        openBinToolkit();
      } else if (toolId === 'serial-monitor') {
        openSerialSession();
      } else if (toolId === 'waveform-plotter') {
        openWaveformPlotter();
      }
    },
    [openRttSession, openBinToolkit, openSerialSession, openWaveformPlotter],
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

    const session =
      toolId === 'rtt-viewer'
        ? useRttSessionStore.getState().sessions[panelId]
        : undefined;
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
      if (toolId === 'rtt-viewer') {
        useRttSessionStore.getState().removeSession(panelId);
      }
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
    () => ({
      openRttSession,
      openBinToolkit,
      openSerialSession,
      openWaveformPlotter,
      isUserRenamed,
    }),
    [
      openRttSession,
      openBinToolkit,
      openSerialSession,
      openWaveformPlotter,
      isUserRenamed,
    ],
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
            />
          )}
        </div>
      </DockviewActionsContext.Provider>
    </TabCloseContext.Provider>
  );
});

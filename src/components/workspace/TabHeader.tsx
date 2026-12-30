import React, { useEffect, useRef, useState } from 'react';
import type { IDockviewPanelHeaderProps } from 'dockview';
import { X } from 'lucide-react';
import { getToolById, type ToolId } from '@/core/tool-registry';
import { useT } from '@/core/i18n';
import { useRttSessionStore } from '@/tools/rtt/store/rttSessionStore';
import { useSerialSessionStore } from '@/tools/serial/store/serialSessionStore';

export interface WorkspaceTabParams {
  toolId: ToolId;
  sessionId: string;
  initialPresetId?: string;
  initialFilePath?: string;
  autoConnectMock?: boolean;
}

export interface TabCloseContextValue {
  requestClose: (panelId: string) => void;
  markUserRenamed: (panelId: string) => void;
}

export const TabCloseContext = React.createContext<TabCloseContextValue>({
  requestClose: () => {},
  markUserRenamed: () => {},
});

function getStatusDotStyle(status: string | undefined): {
  color: string;
  titleKey:
    | 'rtt.status.connected'
    | 'rtt.status.connecting'
    | 'rtt.status.reconnecting'
    | 'rtt.status.error'
    | 'rtt.status.disconnected'
    | 'serial.status.listening';
  pulse: boolean;
} {
  switch (status) {
    case 'connected':
      return {
        color: 'var(--status-connected)',
        titleKey: 'rtt.status.connected',
        pulse: false,
      };
    case 'listening':
      return {
        color: 'var(--status-connected)',
        titleKey: 'serial.status.listening',
        pulse: false,
      };
    case 'connecting':
      return {
        color: 'var(--status-connecting)',
        titleKey: 'rtt.status.connecting',
        pulse: true,
      };
    case 'reconnecting':
      return {
        color: 'var(--status-connecting)',
        titleKey: 'rtt.status.reconnecting',
        pulse: true,
      };
    case 'error':
      return {
        color: 'var(--status-error)',
        titleKey: 'rtt.status.error',
        pulse: false,
      };
    default:
      return {
        color: 'var(--status-disconnected)',
        titleKey: 'rtt.status.disconnected',
        pulse: false,
      };
  }
}

export const TabHeader: React.FC<IDockviewPanelHeaderProps<WorkspaceTabParams>> = ({
  api,
  params,
}) => {
  const t = useT();
  const { requestClose, markUserRenamed } = React.useContext(TabCloseContext);
  const tool = getToolById(params.toolId);
  const Icon = tool?.icon;

  const isRtt = params.toolId === 'rtt-viewer';
  const isSerial = params.toolId === 'serial-monitor';
  const hasLiveStatus = isRtt || isSerial;

  const rttSession = useRttSessionStore((s) =>
    isRtt ? s.sessions[params.sessionId] : undefined,
  );
  const serialSession = useSerialSessionStore((s) =>
    isSerial ? s.sessions[params.sessionId] : undefined,
  );

  const status = isRtt
    ? (rttSession?.status ?? 'disconnected')
    : isSerial
      ? (serialSession?.status ?? 'disconnected')
      : 'disconnected';
  const isRecording = isRtt
    ? Boolean(rttSession?.recording?.is_recording)
    : isSerial
      ? Boolean(serialSession?.recording?.is_recording)
      : false;

  const [title, setTitle] = useState<string>(api.title ?? params.sessionId);
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTitle(api.title ?? '');
    const disposable = api.onDidTitleChange((e) => {
      setTitle(e.title);
    });
    return () => disposable.dispose();
  }, [api]);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  const startEditing = (e: React.MouseEvent) => {
    e.stopPropagation();
    setDraftTitle(title);
    setIsEditing(true);
  };

  const commitEdit = () => {
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== title) {
      markUserRenamed(api.id);
      api.setTitle(trimmed);
      setTitle(trimmed);
    }
    setIsEditing(false);
  };

  const cancelEdit = () => {
    setIsEditing(false);
    setDraftTitle(title);
  };

  const handleClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    requestClose(api.id);
  };

  const statusMeta = getStatusDotStyle(status);

  return (
    <div
      className="group flex h-full w-full items-center gap-1.5 px-2.5 select-none text-[12px]"
      onDoubleClick={startEditing}
      title={t('shell.tab.doubleClickRename')}
    >
      {/* Connection status indicator (RTT & Serial) */}
      {hasLiveStatus && (
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${statusMeta.pulse ? 'eu-connecting-pulse' : ''}`}
          style={{ backgroundColor: statusMeta.color }}
          title={t(statusMeta.titleKey)}
          aria-label={t(statusMeta.titleKey)}
        />
      )}

      {/* Tool icon */}
      {Icon && (
        <Icon
          className="h-3.5 w-3.5 shrink-0 opacity-75"
          style={{ color: tool?.accentColor }}
        />
      )}

      {/* Title or inline rename input */}
      {isEditing ? (
        <input
          ref={inputRef}
          type="text"
          value={draftTitle}
          onChange={(e) => setDraftTitle(e.target.value)}
          onBlur={commitEdit}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              commitEdit();
            } else if (e.key === 'Escape') {
              cancelEdit();
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="h-5 min-w-[64px] flex-1 rounded border border-[var(--border-focus)] bg-[var(--bg-input)] px-1 text-[12px] text-[var(--text-primary)] outline-none"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate font-medium">
          {title}
        </span>
      )}

      {/* Recording pulsing dot (RTT & Serial) */}
      {hasLiveStatus && isRecording && (
        <span
          className="eu-recording-pulse h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: 'var(--status-recording)' }}
          title={isSerial ? t('serial.record.recording') : t('rtt.record.recording')}
          aria-label={isSerial ? t('serial.record.recording') : t('rtt.record.recording')}
        />
      )}

      {/* Close button */}
      <button
        type="button"
        onClick={handleClose}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        title={t('shell.tab.close')}
        aria-label={t('shell.tab.close')}
        className="ml-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] opacity-60 transition-colors hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] hover:opacity-100 group-hover:opacity-100"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
};

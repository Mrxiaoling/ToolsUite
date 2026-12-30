import React from 'react';
import {
  Activity,
  Languages,
  Layers,
  Moon,
  Sun,
} from 'lucide-react';
import { useThemeStore } from '@/core/theme/useThemeStore';
import { useI18nStore, useT } from '@/core/i18n';
import { useRttSessionStore } from '@/tools/rtt/store/rttSessionStore';
import { useSerialSessionStore } from '@/tools/serial/store/serialSessionStore';

function formatByteRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) {
    return '0 B/s';
  }
  if (bytesPerSec < 1024) {
    return `${Math.round(bytesPerSec)} B/s`;
  }
  if (bytesPerSec < 1024 * 1024) {
    return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  }
  return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
}

export const StatusBar: React.FC = () => {
  const t = useT();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const toggleLocale = useI18nStore((s) => s.toggleLocale);
  const rttSessions = useRttSessionStore((s) => s.sessions);
  const serialSessions = useSerialSessionStore((s) => s.sessions);

  const rttList = Object.values(rttSessions);
  const serialList = Object.values(serialSessions);
  const sessionCount = rttList.length + serialList.length;
  let connectedCount = 0;
  let recordingCount = 0;
  let totalRxBytesPerSec = 0;

  for (const session of rttList) {
    if (session.status === 'connected') {
      connectedCount += 1;
    }
    if (session.recording?.is_recording) {
      recordingCount += 1;
    }
    totalRxBytesPerSec += session.stats?.rx_bytes_per_sec ?? 0;
  }

  for (const session of serialList) {
    if (session.status === 'connected' || session.status === 'listening') {
      connectedCount += 1;
    }
    if (session.recording?.is_recording) {
      recordingCount += 1;
    }
    totalRxBytesPerSec += session.stats?.rx_bytes_per_sec ?? 0;
  }

  return (
    <footer className="flex h-6 shrink-0 items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-statusbar)] px-2.5 text-[11px] text-[var(--text-secondary)] select-none">
      {/* Left: Aggregated Session Telemetry */}
      <div className="flex min-w-0 items-center gap-3">
        {/* Connection count */}
        <div className="flex items-center gap-1.5">
          <span
            className="h-2 w-2 rounded-full"
            style={{
              backgroundColor:
                connectedCount > 0
                  ? 'var(--status-connected)'
                  : 'var(--status-disconnected)',
            }}
          />
          <span className="font-mono-tabular">
            {connectedCount > 0
              ? t('shell.status.connections', { count: connectedCount })
              : t('shell.status.connectionsZero')}
          </span>
        </div>

        {/* Recording count */}
        {recordingCount > 0 && (
          <>
            <span className="h-3 w-px bg-[var(--border-default)]" />
            <div
              className="flex items-center gap-1.5 font-medium"
              style={{ color: 'var(--status-recording)' }}
            >
              <span
                className="eu-recording-pulse h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--status-recording)' }}
              />
              <span className="font-mono-tabular">
                {t('shell.status.recording', { count: recordingCount })}
              </span>
            </div>
          </>
        )}

        {/* Total Rx throughput */}
        <span className="h-3 w-px bg-[var(--border-default)]" />
        <div className="flex items-center gap-1 text-[var(--text-muted)]">
          <Activity className="h-3 w-3" />
          <span>{t('shell.status.totalRx')}:</span>
          <span className="font-mono-tabular text-[var(--text-primary)]">
            {formatByteRate(totalRxBytesPerSec)}
          </span>
        </div>

        {/* Session count */}
        {sessionCount > 0 && (
          <>
            <span className="hidden h-3 w-px bg-[var(--border-default)] sm:inline-block" />
            <div className="hidden items-center gap-1 text-[var(--text-muted)] sm:flex">
              <Layers className="h-3 w-3" />
              <span className="font-mono-tabular">
                {t('shell.status.sessions', { count: sessionCount })}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Right: Theme & Locale quick toggles */}
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={toggleTheme}
          title={t('shell.status.switchThemeTooltip')}
          className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          {theme === 'dark' ? (
            <>
              <Moon className="h-3 w-3" />
              <span>{t('shell.status.themeDark')}</span>
            </>
          ) : (
            <>
              <Sun className="h-3 w-3" />
              <span>{t('shell.status.themeLight')}</span>
            </>
          )}
        </button>

        <span className="h-3 w-px bg-[var(--border-default)]" />

        <button
          type="button"
          onClick={toggleLocale}
          title={t('shell.status.switchLocaleTooltip')}
          className="inline-flex h-5 cursor-pointer items-center gap-1 rounded px-1.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <Languages className="h-3 w-3" />
          <span>{t('shell.status.localeLabel')}</span>
        </button>
      </div>
    </footer>
  );
};

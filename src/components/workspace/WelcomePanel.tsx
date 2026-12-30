import React from 'react';
import {
  ArrowRight,
  Cpu,
  Keyboard,
  Play,
  Plus,
  ShieldCheck,
  SplitSquareHorizontal,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  getActiveTools,
  getComingSoonTools,
  type ToolId,
} from '@/core/tool-registry';

export interface WelcomePanelProps {
  onOpenTool: (toolId: ToolId) => void;
  onStartMockDemo: () => void;
}

export const WelcomePanel: React.FC<WelcomePanelProps> = ({
  onOpenTool,
  onStartMockDemo,
}) => {
  const t = useT();
  const activeTools = getActiveTools();
  const upcomingTools = getComingSoonTools();

  return (
    <div className="absolute inset-0 z-10 overflow-y-auto bg-[var(--bg-app)]">
      <div className="mx-auto flex min-h-full max-w-4xl flex-col justify-center px-8 py-10">
        {/* Header */}
        <div className="mb-8 flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <div
              className="flex h-10 w-10 items-center justify-center rounded-lg border"
              style={{
                backgroundColor: 'var(--accent-primary-soft)',
                borderColor: 'var(--accent-primary-border)',
                color: 'var(--accent-primary)',
              }}
            >
              <Cpu className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-[20px] font-semibold tracking-tight text-[var(--text-primary)]">
                {t('shell.welcome.title')}
              </h1>
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                {t('shell.welcome.subtitle')}
              </p>
            </div>
          </div>

          {/* Primary Quick Start Banner */}
          <div
            className="mt-2 flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
            style={{
              backgroundColor: 'var(--card-bg)',
              borderColor: 'var(--accent-primary-border)',
              boxShadow: 'var(--shadow-sm)',
            }}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: 'var(--accent-cyan)' }}
                />
                <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                  {t('shell.welcome.quickStartMock')}
                </span>
              </div>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                {t('shell.welcome.quickStartMockDesc')}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={onStartMockDemo}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-3.5 text-[12.5px] font-medium text-white transition-colors"
                style={{ backgroundColor: 'var(--accent-primary)' }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = 'var(--accent-primary-hover)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = 'var(--accent-primary)';
                }}
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {t('shell.welcome.quickStartMock')}
              </button>
              <button
                type="button"
                onClick={() => onOpenTool('rtt-viewer')}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
              >
                <Plus className="h-3.5 w-3.5" />
                {t('shell.welcome.newRttSession')}
              </button>
            </div>
          </div>
        </div>

        {/* Active Tools */}
        <section className="mb-7">
          <h2 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t('shell.welcome.sectionActive')}
          </h2>
          <div className="grid grid-cols-1 gap-3">
            {activeTools.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => onOpenTool(tool.id)}
                  className="group flex w-full cursor-pointer items-start gap-4 rounded-xl border border-[var(--border-default)] bg-[var(--card-bg)] p-4 text-left transition-all hover:border-[var(--accent-primary-border)] hover:bg-[var(--card-hover-bg)]"
                  style={{ boxShadow: 'var(--shadow-sm)' }}
                >
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border"
                    style={{
                      backgroundColor: 'var(--accent-primary-soft)',
                      borderColor: 'var(--accent-primary-border)',
                      color: tool.accentColor,
                    }}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                        {t(tool.nameKey)}
                      </span>
                      {tool.badgeText && (
                        <span className="rounded bg-[var(--accent-primary-soft)] px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold uppercase text-[var(--accent-primary)]">
                          {tool.badgeText}
                        </span>
                      )}
                      {tool.allowMultiple && (
                        <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          Multi-Tab
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                      {t(tool.descriptionKey)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 self-center text-[12px] font-medium text-[var(--accent-primary)] transition-transform group-hover:translate-x-0.5">
                    <span>{t('shell.welcome.launch')}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Coming Soon Suite */}
        <section className="mb-8">
          <h2 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t('shell.welcome.sectionUpcoming')}
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {upcomingTools.map((tool) => {
              const Icon = tool.icon;
              return (
                <div
                  key={tool.id}
                  className="flex flex-col rounded-xl border border-dashed border-[var(--border-default)] bg-[var(--bg-surface)] p-3.5 opacity-80"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <div
                      className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]"
                      style={{ color: tool.accentColor }}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                      {t('common.comingSoon')}
                    </span>
                  </div>
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    {t(tool.nameKey)}
                  </div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                    {t(tool.descriptionKey)}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Compact Tips Row */}
        <footer className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[var(--border-subtle)] pt-4 text-[11.5px] text-[var(--text-muted)]">
          <div className="flex items-center gap-1.5">
            <Keyboard className="h-3.5 w-3.5 opacity-75" />
            <span>{t('shell.welcome.shortcutRename')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <SplitSquareHorizontal className="h-3.5 w-3.5 opacity-75" />
            <span>{t('shell.welcome.shortcutSplit')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 opacity-75" />
            <span>{t('shell.welcome.shortcutClose')}</span>
          </div>
        </footer>
      </div>
    </div>
  );
};

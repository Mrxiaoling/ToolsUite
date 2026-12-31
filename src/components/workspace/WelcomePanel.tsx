import React from 'react';
import {
  Cpu,
  Keyboard,
  Play,
  Plus,
  Search,
  ShieldCheck,
  SplitSquareHorizontal,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  TOOL_CATEGORIES,
  getComingSoonTools,
  getToolsByCategory,
  type ToolId,
} from '@/core/tool-registry';

export interface WelcomePanelProps {
  onOpenTool: (toolId: ToolId) => void;
  onStartMockDemo: () => void;
  onOpenPalette?: () => void;
}

export const WelcomePanel: React.FC<WelcomePanelProps> = ({
  onOpenTool,
  onStartMockDemo,
  onOpenPalette,
}) => {
  const t = useT();
  const upcomingTools = getComingSoonTools();

  return (
    <div className="absolute inset-0 z-10 overflow-y-auto bg-[var(--bg-app)]">
      <div className="mx-auto flex min-h-full max-w-5xl flex-col justify-center px-8 py-8">
        {/* Header */}
        <div className="mb-6 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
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

            {onOpenPalette && (
              <button
                type="button"
                onClick={onOpenPalette}
                className="hidden h-8 cursor-pointer items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] sm:inline-flex"
              >
                <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span>{t('shell.drawer.searchPlaceholder')}</span>
                <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
                  Ctrl+K
                </kbd>
              </button>
            )}
          </div>

          {/* Primary Quick Start Banner */}
          <div
            className="mt-1 flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"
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

        {/* Categorized Active Tool Grid */}
        <section className="mb-6">
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            {t('shell.welcome.sectionActive')}
          </h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {TOOL_CATEGORIES.map((category) => {
              const tools = getToolsByCategory(category.id).filter(
                (tool) => tool.status === 'active',
              );
              if (tools.length === 0) {
                return null;
              }
              const CatIcon = category.icon;
              return (
                <div
                  key={category.id}
                  className="rounded-xl border border-[var(--border-default)] bg-[var(--card-bg)] p-3.5"
                  style={{ boxShadow: 'var(--shadow-sm)' }}
                >
                  <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <CatIcon className="h-3.5 w-3.5 opacity-80" />
                    <span>{t(category.nameKey)}</span>
                    <span className="ml-auto font-mono-tabular text-[10px] opacity-70">
                      {tools.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {tools.map((tool) => {
                      const Icon = tool.icon;
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          onClick={() => onOpenTool(tool.id)}
                          title={t(tool.descriptionKey)}
                          className="group flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-2 text-left transition-all hover:border-[var(--accent-primary-border)] hover:bg-[var(--card-hover-bg)]"
                        >
                          <div
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)]"
                            style={{ color: tool.accentColor }}
                          >
                            <Icon className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-primary)]">
                              {t(tool.nameKey)}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Coming Soon */}
        {upcomingTools.length > 0 && (
          <section className="mb-6">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t('shell.welcome.sectionUpcoming')}
            </h2>
            <div className="flex flex-wrap gap-2">
              {upcomingTools.map((tool) => {
                const Icon = tool.icon;
                return (
                  <div
                    key={tool.id}
                    className="inline-flex items-center gap-2 rounded-lg border border-dashed border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1.5 opacity-80"
                  >
                    <Icon className="h-3.5 w-3.5" style={{ color: tool.accentColor }} />
                    <span className="text-[12px] font-medium text-[var(--text-primary)]">
                      {t(tool.nameKey)}
                    </span>
                    <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {t('common.comingSoon')}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Compact Tips Row */}
        <footer className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[var(--border-subtle)] pt-4 text-[11.5px] text-[var(--text-muted)]">
          <div className="flex items-center gap-1.5">
            <Search className="h-3.5 w-3.5 opacity-75" />
            <span>{t('shell.welcome.shortcutPalette')}</span>
          </div>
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

import React, { useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Languages,
  LayoutGrid,
  Moon,
  Play,
  Search,
  Sun,
} from 'lucide-react';
import { useThemeStore } from '@/core/theme/useThemeStore';
import { useI18nStore, useT } from '@/core/i18n';
import { getPinnedTools, type ToolId } from '@/core/tool-registry';
import { CommandPalette } from './CommandPalette';
import { StatusBar } from './StatusBar';
import { ToolsDrawer } from './ToolsDrawer';
import { WorkspaceDock, type WorkspaceDockHandle } from './WorkspaceDock';

export const AppShell: React.FC = () => {
  const t = useT();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const toggleLocale = useI18nStore((s) => s.toggleLocale);
  const dockRef = useRef<WorkspaceDockHandle | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const pinnedTools = getPinnedTools();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleOpenTool = (toolId: ToolId) => {
    dockRef.current?.openTool(toolId);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Main IDE Area: Activity Bar + Optional ToolsDrawer + Dockable Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Activity Bar */}
        <aside
          aria-label={t('shell.activityBar.tools')}
          className="flex w-12 shrink-0 flex-col items-center border-r border-[var(--border-subtle)] bg-[var(--bg-activity)] py-2 select-none"
        >
          {/* Brand Emblem */}
          <div
            title={t('shell.appName')}
            className="mb-2.5 flex h-8 w-8 items-center justify-center rounded-lg border"
            style={{
              backgroundColor: 'var(--accent-primary-soft)',
              borderColor: 'var(--accent-primary-border)',
              color: 'var(--accent-primary)',
            }}
          >
            <Cpu className="h-4.5 w-4.5" />
          </div>

          {/* All Tools Drawer Toggle */}
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            title={t('shell.activityBar.allTools')}
            aria-label={t('shell.activityBar.allTools')}
            aria-pressed={drawerOpen}
            className={`mb-1 flex h-9 w-9 cursor-pointer items-center justify-center rounded-md transition-colors ${
              drawerOpen
                ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <LayoutGrid className="h-4.5 w-4.5" />
          </button>

          {/* Command Palette (Ctrl+K) */}
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title={t('shell.activityBar.commandPalette')}
            aria-label={t('shell.activityBar.commandPalette')}
            className="mb-1.5 flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Search className="h-4 w-4" />
          </button>

          <div className="mb-2 h-px w-6 bg-[var(--border-subtle)]" />

          {/* 5 Pinned Tools */}
          <nav className="flex flex-1 flex-col items-center gap-1.5">
            {pinnedTools.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => handleOpenTool(tool.id)}
                  title={`${t(tool.nameKey)} — ${t('shell.activityBar.newToolTab')}`}
                  aria-label={t(tool.nameKey)}
                  className="relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <span
                    className="absolute left-0 h-4 w-0.5 rounded-r"
                    style={{ backgroundColor: tool.accentColor }}
                  />
                  <Icon className="h-4.5 w-4.5" />
                </button>
              );
            })}

            <div className="my-1.5 h-px w-6 bg-[var(--border-subtle)]" />

            {/* Quick Mock Demo */}
            <button
              type="button"
              onClick={() => dockRef.current?.startMockDemo()}
              title={t('shell.activityBar.newMock')}
              aria-label={t('shell.activityBar.newMock')}
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-[var(--accent-cyan-soft)]"
              style={{ color: 'var(--accent-cyan)' }}
            >
              <Play className="h-4 w-4 fill-current" />
            </button>
          </nav>

          {/* Bottom Utility Controls */}
          <div className="flex flex-col items-center gap-1.5 pt-2">
            <div className="mb-1 h-px w-6 bg-[var(--border-subtle)]" />

            <button
              type="button"
              onClick={toggleTheme}
              title={
                theme === 'dark'
                  ? t('shell.activityBar.themeLight')
                  : t('shell.activityBar.themeDark')
              }
              aria-label={t('shell.activityBar.toggleTheme')}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={toggleLocale}
              title={t('shell.activityBar.toggleLocale')}
              aria-label={t('shell.activityBar.toggleLocale')}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <Languages className="h-4 w-4" />
            </button>
          </div>
        </aside>

        {/* Collapsible Categorized Tools Drawer */}
        <ToolsDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          onOpenTool={handleOpenTool}
        />

        {/* Dockview Multi-Tab / Split Workspace */}
        <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <WorkspaceDock
            ref={dockRef}
            onOpenPalette={() => setPaletteOpen(true)}
          />
        </main>
      </div>

      {/* Bottom Status Bar */}
      <StatusBar />

      {/* Global Ctrl+K Command Palette */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectTool={handleOpenTool}
      />
    </div>
  );
};

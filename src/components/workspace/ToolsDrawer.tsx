import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  TOOL_CATEGORIES,
  TOOL_REGISTRY,
  type ToolCategoryId,
  type ToolId,
} from '@/core/tool-registry';

export interface ToolsDrawerProps {
  open: boolean;
  onClose: () => void;
  onOpenTool: (toolId: ToolId) => void;
}

export const ToolsDrawer: React.FC<ToolsDrawerProps> = ({
  open,
  onClose,
  onOpenTool,
}) => {
  const t = useT();
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Partial<Record<ToolCategoryId, boolean>>>({});

  const normalized = query.trim().toLowerCase();

  const grouped = useMemo(() => {
    return TOOL_CATEGORIES.map((category) => {
      const catLabel = t(category.nameKey).toLowerCase();
      const tools = TOOL_REGISTRY.filter((tool) => {
        if (tool.categoryId !== category.id) {
          return false;
        }
        if (!normalized) {
          return true;
        }
        const name = t(tool.nameKey).toLowerCase();
        const shortName = t(tool.shortNameKey).toLowerCase();
        const desc = t(tool.descriptionKey).toLowerCase();
        const kwMatch = tool.keywords.some((kw) => kw.toLowerCase().includes(normalized));
        return (
          name.includes(normalized) ||
          shortName.includes(normalized) ||
          desc.includes(normalized) ||
          catLabel.includes(normalized) ||
          kwMatch
        );
      });
      return { category, tools };
    }).filter((entry) => entry.tools.length > 0);
  }, [normalized, t]);

  if (!open) {
    return null;
  }

  const toggleCategory = (id: ToolCategoryId) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <aside
      aria-label={t('shell.drawer.title')}
      className="flex h-full w-[248px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] select-none"
    >
      {/* Header */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3">
        <span className="text-[12px] font-semibold tracking-tight text-[var(--text-primary)]">
          {t('shell.drawer.title')}
        </span>
        <button
          type="button"
          onClick={onClose}
          title={t('shell.drawer.close')}
          aria-label={t('shell.drawer.close')}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Search */}
      <div className="shrink-0 border-b border-[var(--border-subtle)] p-2">
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('shell.drawer.searchPlaceholder')}
            className="h-7 w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] pr-6 pl-7 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={t('common.clear')}
              className="absolute right-1.5 flex h-4 w-4 cursor-pointer items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Categorized Tool List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
        {grouped.length === 0 ? (
          <div className="px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">
            {t('shell.drawer.empty')}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {grouped.map(({ category, tools }) => {
              const CatIcon = category.icon;
              const isCollapsed = !normalized && Boolean(collapsed[category.id]);
              return (
                <div key={category.id} className="mb-1">
                  <button
                    type="button"
                    onClick={() => toggleCategory(category.id)}
                    className="flex w-full cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-secondary)]"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-3 w-3 shrink-0" />
                    ) : (
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    )}
                    <CatIcon className="h-3 w-3 shrink-0 opacity-80" />
                    <span className="min-w-0 flex-1 truncate text-left">
                      {t(category.nameKey)}
                    </span>
                    <span className="font-mono-tabular text-[10px] opacity-75">
                      {tools.length}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="mt-0.5 flex flex-col gap-0.5 pl-2">
                      {tools.map((tool) => {
                        const Icon = tool.icon;
                        const active = tool.status === 'active';
                        return (
                          <button
                            key={tool.id}
                            type="button"
                            disabled={!active}
                            onClick={() => {
                              if (active) {
                                onOpenTool(tool.id);
                              }
                            }}
                            title={t(tool.descriptionKey)}
                            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors ${
                              active
                                ? 'cursor-pointer text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                                : 'cursor-not-allowed text-[var(--text-disabled)] opacity-60'
                            }`}
                          >
                            <Icon
                              className="h-3.5 w-3.5 shrink-0"
                              style={{ color: active ? tool.accentColor : undefined }}
                            />
                            <span className="min-w-0 flex-1 truncate font-medium">
                              {t(tool.nameKey)}
                            </span>
                            {!active && (
                              <span className="shrink-0 rounded border border-[var(--border-subtle)] px-1 text-[9px] text-[var(--text-muted)]">
                                {t('common.comingSoon')}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};

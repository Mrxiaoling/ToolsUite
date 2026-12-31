import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search } from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  TOOL_CATEGORIES,
  TOOL_REGISTRY,
  type ToolDefinition,
  type ToolId,
} from '@/core/tool-registry';

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onSelectTool: (toolId: ToolId) => void;
}

function fuzzyScore(haystack: string, needle: string): number {
  if (!needle) {
    return 1;
  }
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  const idx = h.indexOf(n);
  if (idx !== -1) {
    return 100 - Math.min(idx, 50) + (idx === 0 ? 25 : 0);
  }
  // Subsequence fuzzy fallback
  let ni = 0;
  let score = 0;
  for (let hi = 0; hi < h.length && ni < n.length; hi += 1) {
    if (h[hi] === n[ni]) {
      ni += 1;
      score += 1;
    }
  }
  return ni === n.length ? score : 0;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onSelectTool,
}) => {
  const t = useT();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const categoryNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of TOOL_CATEGORIES) {
      map.set(c.id, t(c.nameKey));
    }
    return map;
  }, [t]);

  const matches = useMemo<ToolDefinition[]>(() => {
    const q = query.trim();
    const activeTools = TOOL_REGISTRY.filter((tool) => tool.status === 'active');
    if (!q) {
      return activeTools;
    }
    return activeTools
      .map((tool) => {
        const name = t(tool.nameKey);
        const shortName = t(tool.shortNameKey);
        const desc = t(tool.descriptionKey);
        const cat = categoryNameMap.get(tool.categoryId) ?? '';
        const best = Math.max(
          fuzzyScore(name, q) * 3,
          fuzzyScore(shortName, q) * 2.5,
          fuzzyScore(tool.keywords.join(' '), q) * 2,
          fuzzyScore(cat, q) * 1.5,
          fuzzyScore(desc, q),
        );
        return { tool, score: best };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.tool);
  }, [query, t, categoryNameMap]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (matches.length === 0) {
        return 0;
      }
      return Math.min(prev, matches.length - 1);
    });
  }, [matches.length]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) {
    return null;
  }

  const handleConfirm = (tool: ToolDefinition | undefined) => {
    if (!tool) {
      return;
    }
    onSelectTool(tool.id);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (matches.length > 0 ? (prev + 1) % matches.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        matches.length > 0 ? (prev - 1 + matches.length) % matches.length : 0,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      handleConfirm(matches[activeIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh]"
      style={{ backgroundColor: 'var(--bg-modal-backdrop)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('shell.activityBar.commandPalette')}
        className="w-full max-w-[540px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)]"
        style={{ boxShadow: 'var(--shadow-lg)' }}
      >
        {/* Search Input */}
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder={t('shell.palette.placeholder')}
            className="w-full border-0 bg-transparent text-[13.5px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="shrink-0 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
            Esc
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[340px] overflow-y-auto p-1.5">
          {matches.length === 0 ? (
            <div className="px-4 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
              {t('shell.palette.empty')}
            </div>
          ) : (
            matches.map((tool, index) => {
              const Icon = tool.icon;
              const isSelected = index === activeIndex;
              const catLabel = categoryNameMap.get(tool.categoryId) ?? '';
              return (
                <button
                  key={tool.id}
                  type="button"
                  data-palette-index={index}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => handleConfirm(tool)}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                    isSelected
                      ? 'bg-[var(--accent-primary-soft)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                    style={{ color: tool.accentColor }}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                        {t(tool.nameKey)}
                      </span>
                      <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                        {catLabel}
                      </span>
                    </div>
                    <div className="truncate text-[11.5px] text-[var(--text-muted)]">
                      {t(tool.descriptionKey)}
                    </div>
                  </div>
                  {isSelected && (
                    <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Footer Hint */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[11px] text-[var(--text-muted)]">
          <span>{t('shell.palette.hint')}</span>
          <span className="font-mono-tabular">{matches.length}</span>
        </div>
      </div>
    </div>
  );
};

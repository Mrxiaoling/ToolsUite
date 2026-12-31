import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Filter,
  Highlighter,
  Languages,
  Palette,
  Pause,
  Play,
  Search,
  Trash2,
  AlertTriangle,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import { RTT_ENCODINGS } from '../utils/encoding';
import type {
  ChannelBuffer,
  LogLevelFilter,
  RttChannelInfo,
  RttEncoding,
  TimestampMode,
  ViewMode,
} from '../types';

export interface ChannelAndFilterBarProps {
  upChannels: RttChannelInfo[];
  channelBuffers: Record<number, ChannelBuffer>;
  activeChannel: number;
  viewMode: ViewMode;
  encoding: RttEncoding;
  searchQuery: string;
  isRegex: boolean;
  caseSensitive: boolean;
  filterMode: 'filter' | 'highlight';
  invalidRegex: boolean;
  levelFilter: LogLevelFilter;
  timestampMode: TimestampMode;
  autoColorizePrefix: boolean;
  paused: boolean;
  matchCount: number;
  activeMatchIdx: number;
  onSelectChannel: (channel: number) => void;
  onChangeViewMode: (mode: ViewMode) => void;
  onChangeEncoding: (encoding: RttEncoding) => void;
  onChangeSearch: (query: string) => void;
  onToggleRegex: () => void;
  onToggleCase: () => void;
  onToggleFilterMode: () => void;
  onPrevMatch: () => void;
  onNextMatch: () => void;
  onChangeLevel: (level: LogLevelFilter) => void;
  onCycleTimestampMode: () => void;
  onToggleAutoColorizePrefix: () => void;
  onTogglePaused: () => void;
  onClearChannel: () => void;
}

const LEVELS: LogLevelFilter[] = ['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG'];

export const ChannelAndFilterBar: React.FC<ChannelAndFilterBarProps> = ({
  upChannels,
  channelBuffers,
  activeChannel,
  viewMode,
  encoding,
  searchQuery,
  isRegex,
  caseSensitive,
  filterMode,
  invalidRegex,
  levelFilter,
  timestampMode,
  autoColorizePrefix,
  paused,
  matchCount,
  activeMatchIdx,
  onSelectChannel,
  onChangeViewMode,
  onChangeEncoding,
  onChangeSearch,
  onToggleRegex,
  onToggleCase,
  onToggleFilterMode,
  onPrevMatch,
  onNextMatch,
  onChangeLevel,
  onCycleTimestampMode,
  onToggleAutoColorizePrefix,
  onTogglePaused,
  onClearChannel,
}) => {
  const t = useT();

  const levelColor = (level: LogLevelFilter): string => {
    switch (level) {
      case 'ERROR':
        return 'var(--log-error)';
      case 'WARN':
        return 'var(--log-warn)';
      case 'INFO':
        return 'var(--log-info)';
      case 'DEBUG':
        return 'var(--log-debug)';
      default:
        return 'var(--text-primary)';
    }
  };

  const levelLabel = (level: LogLevelFilter): string => {
    switch (level) {
      case 'ERROR':
        return t('rtt.filter.levelError');
      case 'WARN':
        return t('rtt.filter.levelWarn');
      case 'INFO':
        return t('rtt.filter.levelInfo');
      case 'DEBUG':
        return t('rtt.filter.levelDebug');
      default:
        return t('rtt.filter.levelAll');
    }
  };

  const timestampLabel =
    timestampMode === 'off'
      ? t('rtt.timestamp.off')
      : timestampMode === 'abs'
        ? t('rtt.timestamp.abs')
        : t('rtt.timestamp.delta');

  return (
    <div
      className="flex flex-col border-b select-none"
      style={{
        backgroundColor: 'var(--bg-panel)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Row 1: Up channels + View mode + Timestamp + Pause + Clear */}
      <div
        className="flex items-center gap-2 border-b px-2 py-1"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {upChannels.length === 0 ? (
            <span className="px-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              {t('rtt.channel.noChannels')}
            </span>
          ) : (
            upChannels.map((ch) => {
              const active = ch.number === activeChannel;
              const buf = channelBuffers[ch.number];
              const unread = buf?.unreadActivity ?? 0;
              return (
                <button
                  key={ch.number}
                  type="button"
                  onClick={() => onSelectChannel(ch.number)}
                  className="flex h-6 shrink-0 items-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--accent-primary-soft)',
                          color: 'var(--accent-primary)',
                          border: '1px solid var(--accent-primary-border)',
                        }
                      : {
                          backgroundColor: 'transparent',
                          color: 'var(--text-secondary)',
                          border: '1px solid transparent',
                        }
                  }
                >
                  <span className="font-mono opacity-80">#{ch.number}</span>
                  <span>{ch.name || `CH${ch.number}`}</span>
                  {unread > 0 && !active && (
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: 'var(--accent-cyan)' }}
                      title={`${unread}`}
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Text / Hex segmented toggle */}
        <div
          className="flex h-6 items-center rounded border p-0.5 text-[11px]"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
          }}
        >
          <button
            type="button"
            onClick={() => onChangeViewMode('text')}
            className="h-full rounded px-2 font-medium transition-colors"
            style={
              viewMode === 'text'
                ? { backgroundColor: 'var(--bg-active)', color: 'var(--text-primary)' }
                : { color: 'var(--text-muted)' }
            }
          >
            {t('rtt.view.text')}
          </button>
          <button
            type="button"
            onClick={() => onChangeViewMode('hex')}
            className="h-full rounded px-2 font-medium transition-colors"
            style={
              viewMode === 'hex'
                ? { backgroundColor: 'var(--bg-active)', color: 'var(--text-primary)' }
                : { color: 'var(--text-muted)' }
            }
          >
            {t('rtt.view.hex')}
          </button>
        </div>

        {/* Text display encoding selector */}
        <label
          className="flex h-6 shrink-0 items-center gap-1 rounded border px-1.5 text-[11px]"
          title={t('rtt.encoding.tooltip')}
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <Languages size={12} style={{ color: 'var(--text-muted)' }} />
          <select
            aria-label={t('rtt.encoding.label')}
            value={encoding}
            onChange={(e) => onChangeEncoding(e.target.value as RttEncoding)}
            className="h-full cursor-pointer bg-transparent text-[11px] outline-none"
            style={{ color: 'var(--text-secondary)' }}
          >
            {RTT_ENCODINGS.map((enc) => (
              <option
                key={enc.id}
                value={enc.id}
                style={{ backgroundColor: 'var(--bg-panel)', color: 'var(--text-primary)' }}
              >
                {enc.label}
              </option>
            ))}
          </select>
        </label>

        {/* Timestamp mode cycle */}
        <button
          type="button"
          onClick={onCycleTimestampMode}
          className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] transition-colors hover:brightness-110"
          style={{
            backgroundColor:
              timestampMode === 'off' ? 'transparent' : 'var(--bg-surface)',
            borderColor: 'var(--border-default)',
            color:
              timestampMode === 'off' ? 'var(--text-muted)' : 'var(--text-secondary)',
          }}
          title={timestampLabel}
        >
          <Clock size={12} />
          <span className="hidden md:inline">{timestampLabel}</span>
        </button>

        {/* Prefix auto-colorize toggle */}
        <button
          type="button"
          onClick={onToggleAutoColorizePrefix}
          title={t('rtt.log.autoColorizeTooltip')}
          aria-pressed={autoColorizePrefix}
          className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] transition-colors hover:brightness-110"
          style={
            autoColorizePrefix
              ? {
                  backgroundColor: 'var(--accent-primary-soft)',
                  borderColor: 'var(--accent-primary-border)',
                  color: 'var(--accent-primary)',
                }
              : {
                  backgroundColor: 'transparent',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-muted)',
                }
          }
        >
          <Palette size={12} />
          <span className="hidden lg:inline">{t('rtt.log.autoColorize')}</span>
        </button>

        {/* Pause auto-scroll */}
        <button
          type="button"
          onClick={onTogglePaused}
          title={paused ? t('rtt.viewport.resume') : t('rtt.viewport.pause')}
          className="flex h-6 items-center gap-1 rounded border px-1.5 text-[11px] transition-colors"
          style={
            paused
              ? {
                  backgroundColor: 'var(--status-connecting-bg)',
                  borderColor: 'var(--status-connecting)',
                  color: 'var(--status-connecting)',
                }
              : {
                  backgroundColor: 'transparent',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-secondary)',
                }
          }
        >
          {paused ? <Play size={11} /> : <Pause size={11} />}
        </button>

        {/* Clear active channel */}
        <button
          type="button"
          onClick={onClearChannel}
          title={t('rtt.viewport.clear')}
          className="flex h-6 w-6 items-center justify-center rounded border transition-colors hover:brightness-110"
          style={{
            backgroundColor: 'transparent',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          <Trash2 size={12} />
        </button>
      </div>

      {/* Row 2: Search input + toggles + match nav + level pills */}
      <div className="flex flex-wrap items-center gap-2 px-2 py-1">
        <div
          className="flex h-6 min-w-[220px] flex-1 items-center gap-1 rounded border px-1.5"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: invalidRegex ? 'var(--status-connecting)' : 'var(--border-default)',
          }}
        >
          <Search size={12} style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (e.shiftKey) onPrevMatch();
                else onNextMatch();
              }
            }}
            placeholder={t('rtt.filter.placeholder')}
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
          {invalidRegex && (
            <span
              title={t('rtt.filter.invalidRegex')}
              className="flex items-center"
              style={{ color: 'var(--status-connecting)' }}
            >
              <AlertTriangle size={12} />
            </span>
          )}
          {searchQuery && (
            <button
              type="button"
              onClick={() => onChangeSearch('')}
              className="rounded p-0.5 hover:opacity-80"
              style={{ color: 'var(--text-muted)' }}
              aria-label={t('common.clear')}
            >
              <X size={11} />
            </button>
          )}
          <div
            className="mx-0.5 h-3.5 w-px"
            style={{ backgroundColor: 'var(--border-default)' }}
          />
          <button
            type="button"
            onClick={onToggleCase}
            title={t('rtt.filter.caseSensitive')}
            className="rounded px-1 font-mono text-[10px] font-semibold"
            style={
              caseSensitive
                ? { backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
                : { color: 'var(--text-muted)' }
            }
          >
            Aa
          </button>
          <button
            type="button"
            onClick={onToggleRegex}
            title={t('rtt.filter.regex')}
            className="rounded px-1 font-mono text-[10px] font-semibold"
            style={
              isRegex
                ? { backgroundColor: 'var(--accent-primary-soft)', color: 'var(--accent-primary)' }
                : { color: 'var(--text-muted)' }
            }
          >
            .*
          </button>
          <button
            type="button"
            onClick={onToggleFilterMode}
            title={
              filterMode === 'filter'
                ? t('rtt.filter.modeFilter')
                : t('rtt.filter.modeHighlight')
            }
            className="flex h-4 w-5 items-center justify-center rounded"
            style={{
              backgroundColor: 'var(--accent-primary-soft)',
              color: 'var(--accent-primary)',
            }}
          >
            {filterMode === 'filter' ? <Filter size={11} /> : <Highlighter size={11} />}
          </button>
        </div>

        {/* Match counter + prev/next jump */}
        {searchQuery && (
          <div className="flex items-center gap-0.5">
            <span
              className="font-mono-tabular min-w-[44px] text-center text-[11px]"
              style={{ color: matchCount > 0 ? 'var(--text-secondary)' : 'var(--text-muted)' }}
            >
              {matchCount > 0
                ? t('rtt.filter.matchCount', {
                    current: activeMatchIdx + 1,
                    total: matchCount,
                  })
                : t('rtt.filter.noMatch')}
            </span>
            <button
              type="button"
              onClick={onPrevMatch}
              disabled={matchCount === 0}
              title={t('rtt.filter.prevMatch')}
              className="flex h-6 w-6 items-center justify-center rounded border disabled:opacity-40"
              style={{
                borderColor: 'var(--border-default)',
                color: 'var(--text-secondary)',
              }}
            >
              <ArrowUp size={11} />
            </button>
            <button
              type="button"
              onClick={onNextMatch}
              disabled={matchCount === 0}
              title={t('rtt.filter.nextMatch')}
              className="flex h-6 w-6 items-center justify-center rounded border disabled:opacity-40"
              style={{
                borderColor: 'var(--border-default)',
                color: 'var(--text-secondary)',
              }}
            >
              <ArrowDown size={11} />
            </button>
          </div>
        )}

        {/* Quick level pills */}
        <div className="flex items-center gap-1">
          {LEVELS.map((lvl) => {
            const active = levelFilter === lvl;
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => onChangeLevel(lvl)}
                className="h-5 rounded px-1.5 font-mono text-[10px] font-semibold transition-colors"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--bg-active)',
                        color: levelColor(lvl),
                        border: `1px solid ${lvl === 'ALL' ? 'var(--border-strong)' : levelColor(lvl)}`,
                      }
                    : {
                        backgroundColor: 'transparent',
                        color: 'var(--text-muted)',
                        border: '1px solid transparent',
                      }
                }
              >
                {levelLabel(lvl)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

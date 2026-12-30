import React, { useState } from 'react';
import { Send } from 'lucide-react';
import { useT } from '@/core/i18n';
import type { LineEnding, RttChannelInfo } from '../types';
import { encodeUtf8, parseHexBytes } from '../utils/format';

export interface DownlinkBarProps {
  connected: boolean;
  downChannels: RttChannelInfo[];
  commandHistory: string[];
  onSend: (channel: number, bytes: number[], rawInput: string) => Promise<void>;
}

export const DownlinkBar: React.FC<DownlinkBarProps> = ({
  connected,
  downChannels,
  commandHistory,
  onSend,
}) => {
  const t = useT();
  const [selectedChannel, setSelectedChannel] = useState<number>(
    downChannels[0]?.number ?? 0
  );
  const [input, setInput] = useState('');
  const [hexMode, setHexMode] = useState(false);
  const [eol, setEol] = useState<LineEnding>('\r\n');
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const [draft, setDraft] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const effectiveChannel = downChannels.some((c) => c.number === selectedChannel)
    ? selectedChannel
    : (downChannels[0]?.number ?? 0);

  const handleSubmit = async () => {
    setLocalError(null);
    if (!connected) {
      setLocalError(t('rtt.downlink.notConnected'));
      return;
    }

    let payload: number[];
    if (hexMode) {
      const parsed = parseHexBytes(input);
      if (parsed === null) {
        setLocalError(t('rtt.downlink.invalidHex'));
        return;
      }
      if (parsed.length === 0) return;
      payload = parsed;
    } else {
      if (!input && eol === '') return;
      payload = encodeUtf8(input + eol);
    }

    setSending(true);
    try {
      await onSend(effectiveChannel, payload, input);
      setInput('');
      setDraft('');
      setHistoryIndex(-1);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
      return;
    }

    if (e.key === 'ArrowUp') {
      if (commandHistory.length === 0) return;
      e.preventDefault();
      if (historyIndex === -1) {
        setDraft(input);
        const nextIdx = commandHistory.length - 1;
        setHistoryIndex(nextIdx);
        setInput(commandHistory[nextIdx]);
      } else if (historyIndex > 0) {
        const nextIdx = historyIndex - 1;
        setHistoryIndex(nextIdx);
        setInput(commandHistory[nextIdx]);
      }
    } else if (e.key === 'ArrowDown') {
      if (historyIndex === -1) return;
      e.preventDefault();
      if (historyIndex < commandHistory.length - 1) {
        const nextIdx = historyIndex + 1;
        setHistoryIndex(nextIdx);
        setInput(commandHistory[nextIdx]);
      } else {
        setHistoryIndex(-1);
        setInput(draft);
      }
    }
  };

  const channels =
    downChannels.length > 0 ? downChannels : [{ number: 0, name: 'Terminal' }];

  return (
    <div
      className="flex flex-col gap-1 border-t px-2 py-1.5"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <div className="flex items-center gap-1.5">
        <select
          aria-label={t('rtt.channel.down')}
          value={effectiveChannel}
          onChange={(e) => setSelectedChannel(Number(e.target.value))}
          className="h-7 rounded border px-1.5 font-mono text-[11px]"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: 'var(--border-default)',
            color: 'var(--text-secondary)',
          }}
        >
          {channels.map((ch) => (
            <option key={ch.number} value={ch.number}>
              D{ch.number}: {ch.name || `CH${ch.number}`}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            if (localError) setLocalError(null);
            if (historyIndex !== -1) setHistoryIndex(-1);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            hexMode ? t('rtt.downlink.placeholderHex') : t('rtt.downlink.placeholder')
          }
          className="h-7 min-w-0 flex-1 rounded border px-2 font-mono text-xs outline-none"
          style={{
            backgroundColor: 'var(--bg-input)',
            borderColor: localError ? 'var(--status-error)' : 'var(--border-default)',
            color: 'var(--text-primary)',
          }}
        />

        {!hexMode && (
          <select
            aria-label={t('rtt.downlink.eolLabel')}
            value={eol}
            onChange={(e) => setEol(e.target.value as LineEnding)}
            className="h-7 rounded border px-1.5 font-mono text-[11px]"
            style={{
              backgroundColor: 'var(--bg-input)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            <option value={'\r\n'}>{t('rtt.downlink.eolCrLf')}</option>
            <option value={'\n'}>{t('rtt.downlink.eolLf')}</option>
            <option value={'\r'}>{t('rtt.downlink.eolCr')}</option>
            <option value={''}>{t('rtt.downlink.eolNone')}</option>
          </select>
        )}

        <button
          type="button"
          onClick={() => {
            setHexMode((v) => !v);
            setLocalError(null);
          }}
          className="h-7 rounded border px-2 font-mono text-[11px] font-semibold transition-colors"
          style={
            hexMode
              ? {
                  backgroundColor: 'var(--accent-primary-soft)',
                  borderColor: 'var(--accent-primary-border)',
                  color: 'var(--accent-primary)',
                }
              : {
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-muted)',
                }
          }
        >
          {t('rtt.downlink.hexMode')}
        </button>

        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={!connected || sending}
          className="flex h-7 items-center gap-1 rounded px-2.5 text-xs font-medium transition-opacity disabled:opacity-45"
          style={{
            backgroundColor: 'var(--accent-primary)',
            color: 'var(--text-inverse)',
          }}
        >
          <Send size={12} />
          <span>{t('rtt.downlink.send')}</span>
        </button>
      </div>

      {localError && (
        <div className="px-1 text-[11px]" style={{ color: 'var(--status-error)' }}>
          {localError}
        </div>
      )}
    </div>
  );
};

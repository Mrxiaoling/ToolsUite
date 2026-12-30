import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Play,
  Plus,
  Save,
  Square,
  Trash2,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  formatSerialError,
  serialDeleteScript,
  serialListScripts,
  serialSaveScript,
} from '../api';
import type { AutomationScript, ScriptLogEntry, ScriptLogLevel } from '../types';

export interface ScriptRunnerDrawerProps {
  sessionId: string;
  isConnected: boolean;
  scriptRunning: boolean;
  scriptLogs: ScriptLogEntry[];
  onRunScript: (code: string) => void;
  onStopScript: () => void;
  onClearLogs: () => void;
}

const API_CHEAT_SHEET: { sig: string; snippet: string }[] = [
  { sig: 'await send(textOrBytes)', snippet: "await send('AT\\r\\n');" },
  { sig: 'await sendHex(hexStr)', snippet: "await sendHex('01 03 00 00 00 02 C4 0B');" },
  { sig: 'await waitFor(pattern, timeoutMs?)', snippet: "const rx = await waitFor('OK', 1000);" },
  { sig: 'await sleep(ms)', snippet: 'await sleep(200);' },
  { sig: 'crc16Modbus(bytes)', snippet: 'const crc = crc16Modbus(bytes);' },
  { sig: 'crc16Ccitt(bytes)', snippet: 'const crc = crc16Ccitt(bytes);' },
  { sig: 'crc32(bytes)', snippet: 'const crc = crc32(bytes);' },
  { sig: 'checksum8(bytes)', snippet: 'const sum = checksum8(bytes);' },
  { sig: 'xor8(bytes)', snippet: 'const x = xor8(bytes);' },
  { sig: 'hexToBytes(hex)', snippet: "const b = hexToBytes('AA 55 01');" },
  { sig: 'bytesToHex(bytes)', snippet: 'const h = bytesToHex(rx.bytes);' },
  { sig: 'utf8ToBytes(str)', snippet: "const b = utf8ToBytes('hello');" },
  { sig: 'bytesToUtf8(bytes)', snippet: 'const s = bytesToUtf8(rx.bytes);' },
  { sig: 'log(msg, level?)', snippet: "log('done', 'info');" },
  { sig: 'vars', snippet: 'vars.count = (vars.count || 0) + 1;' },
];

const NEW_SCRIPT_TEMPLATE = `// Async JS automation script (runs in isolated Web Worker)
log('Script started', 'info');
await sendHex('01 03 00 00 00 02 C4 0B');
const reply = await waitFor('01 03', 1000);
if (reply) {
  log('RX: ' + bytesToHex(reply.bytes), 'rx');
} else {
  log('Timeout waiting for response', 'warn');
}
`;

function formatTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

function levelColor(level: ScriptLogLevel): string {
  switch (level) {
    case 'error':
      return 'var(--log-error)';
    case 'warn':
      return 'var(--log-warn)';
    case 'tx':
      return 'var(--accent-cyan)';
    case 'rx':
      return 'var(--status-connected)';
    case 'info':
    default:
      return 'var(--log-info)';
  }
}

export const ScriptRunnerDrawer: React.FC<ScriptRunnerDrawerProps> = ({
  sessionId,
  isConnected,
  scriptRunning,
  scriptLogs,
  onRunScript,
  onStopScript,
  onClearLogs,
}) => {
  const t = useT();
  const [scripts, setScripts] = useState<AutomationScript[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [code, setCode] = useState<string>(NEW_SCRIPT_TEMPLATE);
  const [showApi, setShowApi] = useState(false);
  const [creatingNew, setCreatingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const logsEndRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const selectedScript = useMemo(
    () => scripts.find((s) => s.id === selectedId) ?? null,
    [scripts, selectedId]
  );

  const loadScripts = useCallback(async (keepId?: string) => {
    try {
      const list = await serialListScripts();
      setScripts(list);
      if (list.length > 0) {
        const target =
          (keepId ? list.find((s) => s.id === keepId) : undefined) ?? list[0];
        setSelectedId(target.id);
        setCode(target.code);
      }
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  }, []);

  useEffect(() => {
    void loadScripts();
  }, [loadScripts, sessionId]);

  useEffect(() => {
    logsEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [scriptLogs.length]);

  const handleSelectScript = (id: string) => {
    setSelectedId(id);
    const found = scripts.find((s) => s.id === id);
    if (found) {
      setCode(found.code);
    }
    setFeedback(null);
  };

  const handleCreateScript = async () => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setFeedback(null);
    const script: AutomationScript = {
      id: `scr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      description: null,
      code: code || NEW_SCRIPT_TEMPLATE,
      builtin: false,
      updated_at: new Date().toISOString(),
    };
    try {
      const updated = await serialSaveScript(script);
      setScripts(updated);
      setSelectedId(script.id);
      setCreatingNew(false);
      setNewName('');
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const handleSaveScript = async () => {
    if (!selectedScript) {
      setCreatingNew(true);
      return;
    }
    if (selectedScript.builtin) {
      setFeedback({
        kind: 'err',
        msg: t('serial.script.cannotModifyBuiltin'),
      });
      return;
    }
    setFeedback(null);
    try {
      const updated = await serialSaveScript({
        ...selectedScript,
        code,
        builtin: false,
        updated_at: new Date().toISOString(),
      });
      setScripts(updated);
      setFeedback({ kind: 'ok', msg: t('serial.action.save') });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const handleDeleteScript = async () => {
    if (!selectedScript || selectedScript.builtin) return;
    if (
      !window.confirm(
        t('serial.script.deleteConfirm', { name: selectedScript.name })
      )
    ) {
      return;
    }
    setFeedback(null);
    try {
      const updated = await serialDeleteScript(selectedScript.id);
      setScripts(updated);
      if (updated.length > 0) {
        setSelectedId(updated[0].id);
        setCode(updated[0].code);
      } else {
        setSelectedId('');
        setCode(NEW_SCRIPT_TEMPLATE);
      }
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const handleInsertSnippet = (snippet: string) => {
    const el = editorRef.current;
    if (!el) {
      setCode((prev) => `${prev}\n${snippet}`);
      return;
    }
    const start = el.selectionStart ?? code.length;
    const end = el.selectionEnd ?? code.length;
    const next = code.slice(0, start) + snippet + code.slice(end);
    setCode(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden p-2.5 text-xs">
      {/* Script Selector + CRUD */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center gap-1">
          <select
            value={selectedId}
            onChange={(e) => handleSelectScript(e.target.value)}
            aria-label={t('serial.script.select')}
            className="h-7 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
          >
            {scripts.length === 0 && (
              <option value="">{t('serial.script.select')}</option>
            )}
            {scripts.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
                {s.builtin ? ` [${t('serial.script.builtinBadge')}]` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setNewName('');
              setCreatingNew((v) => !v);
            }}
            title={t('serial.script.new')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedScript || selectedScript.builtin}
            onClick={() => void handleSaveScript()}
            title={t('serial.script.save')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
          >
            <Save className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedScript || selectedScript.builtin}
            onClick={() => void handleDeleteScript()}
            title={t('serial.script.delete')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--status-error)] hover:bg-[var(--status-error-bg)] disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {creatingNew && (
          <div className="flex items-center gap-1">
            <input
              type="text"
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreateScript();
                if (e.key === 'Escape') setCreatingNew(false);
              }}
              placeholder={t('serial.script.namePrompt')}
              className="h-6 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCreateScript()}
              className="h-6 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
            >
              {t('serial.action.save')}
            </button>
          </div>
        )}

        {selectedScript?.builtin && (
          <div className="text-[10px] text-[var(--text-muted)]">
            {t('serial.script.cannotModifyBuiltin')}
          </div>
        )}
      </div>

      {/* Code editor */}
      <div className="flex min-h-[140px] flex-1 flex-col gap-1">
        <textarea
          ref={editorRef}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          spellCheck={false}
          className="font-mono-tabular min-h-0 w-full flex-1 resize-none rounded border border-[var(--border-default)] bg-[var(--bg-terminal)] p-2 text-[11px] leading-relaxed text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
        />

        {/* Run / Stop controls */}
        <div className="flex items-center gap-1.5">
          {scriptRunning ? (
            <button
              type="button"
              onClick={onStopScript}
              className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded bg-[var(--status-error)] px-3 text-xs font-medium text-[var(--text-inverse)] hover:brightness-110"
            >
              <Square className="h-3 w-3" />
              <span>{t('serial.script.forceStop')}</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!isConnected || !code.trim()}
              onClick={() => onRunScript(code)}
              className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded bg-[var(--accent-primary)] px-3 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              <span>{t('serial.script.run')}</span>
            </button>
          )}
          {scriptRunning && (
            <span className="inline-flex items-center gap-1 text-[10px] text-[var(--status-connected)]">
              <span className="eu-connecting-pulse h-2 w-2 rounded-full bg-[var(--status-connected)]" />
              {t('serial.script.running')}
            </span>
          )}
        </div>

        {/* Collapsible API Cheat Sheet */}
        <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          <button
            type="button"
            onClick={() => setShowApi((v) => !v)}
            className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <span>{t('serial.script.apiCheatSheet')}</span>
            {showApi ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>
          {showApi && (
            <div className="max-h-32 overflow-auto border-t border-[var(--border-subtle)] p-1.5">
              <div className="grid grid-cols-1 gap-0.5">
                {API_CHEAT_SHEET.map((item) => (
                  <button
                    key={item.sig}
                    type="button"
                    onClick={() => handleInsertSnippet(item.snippet)}
                    title={item.snippet}
                    className="font-mono-tabular rounded px-1.5 py-0.5 text-left text-[10px] text-[var(--accent-cyan)] hover:bg-[var(--bg-hover)]"
                  >
                    {item.sig}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className="rounded px-2 py-1 text-[11px]"
          style={{
            backgroundColor:
              feedback.kind === 'ok'
                ? 'var(--status-connected-bg)'
                : 'var(--status-error-bg)',
            color:
              feedback.kind === 'ok'
                ? 'var(--status-connected)'
                : 'var(--status-error)',
          }}
        >
          {feedback.msg}
        </div>
      )}

      {/* Script Console Log */}
      <div className="flex h-40 shrink-0 flex-col overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
            {t('serial.script.console')} ({scriptLogs.length})
          </span>
          <button
            type="button"
            onClick={onClearLogs}
            className="text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            {t('serial.script.clearLogs')}
          </button>
        </div>
        <div className="font-mono-tabular min-h-0 flex-1 overflow-auto p-1.5 text-[10px] leading-snug">
          {scriptLogs.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center text-[var(--text-muted)]">
              {t('serial.script.emptyLogs')}
            </div>
          ) : (
            scriptLogs.map((entry) => (
              <div
                key={entry.id}
                className="flex gap-1.5 py-0.5 break-all"
              >
                <span className="shrink-0 text-[var(--text-muted)]">
                  {formatTime(entry.timestamp_ms)}
                </span>
                <span
                  className="shrink-0 font-semibold uppercase"
                  style={{ color: levelColor(entry.level) }}
                >
                  [{entry.level}]
                </span>
                <span style={{ color: 'var(--text-primary)' }}>
                  {entry.message}
                </span>
              </div>
            ))
          )}
          <div ref={logsEndRef} />
        </div>
      </div>
    </div>
  );
};

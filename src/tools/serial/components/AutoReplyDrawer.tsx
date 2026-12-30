import React, { useEffect, useState } from 'react';
import {
  Edit3,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  formatSerialError,
  serialDeleteAutoReply,
  serialListAutoReplies,
  serialSaveAutoReply,
} from '../api';
import { useSerialSessionStore } from '../store/serialSessionStore';
import type {
  AutoReplyMatchMode,
  AutoReplyRule,
  FrameChecksumMode,
  QuickSendEol,
  QuickSendMode,
} from '../types';
import { buildTxPayload } from '../utils/checksum';

export interface AutoReplyDrawerProps {
  sessionId: string;
  rules: AutoReplyRule[];
  onRulesChange: (rules: AutoReplyRule[]) => void;
}

const CHECKSUM_OPTIONS: { value: FrameChecksumMode; labelKey: Parameters<ReturnType<typeof useT>>[0] }[] = [
  { value: 'none', labelKey: 'serial.checksum.none' },
  { value: 'crc16_modbus_le', labelKey: 'serial.checksum.crc16ModbusLe' },
  { value: 'crc16_modbus_be', labelKey: 'serial.checksum.crc16ModbusBe' },
  { value: 'crc16_ccitt_be', labelKey: 'serial.checksum.crc16CcittBe' },
  { value: 'crc32_le', labelKey: 'serial.checksum.crc32Le' },
  { value: 'crc32_be', labelKey: 'serial.checksum.crc32Be' },
  { value: 'checksum8', labelKey: 'serial.checksum.checksum8' },
  { value: 'xor8', labelKey: 'serial.checksum.xor8' },
];

const createEmptyRule = (): AutoReplyRule => ({
  id: `ar-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: '',
  enabled: true,
  match_mode: 'text',
  pattern: '',
  case_sensitive: false,
  reply_mode: 'ascii',
  reply_payload: '',
  reply_eol: 'cr_lf',
  reply_checksum_mode: 'none',
  checksum_skip_bytes: 0,
  delay_ms: 0,
  updated_at: new Date().toISOString(),
});

export const AutoReplyDrawer: React.FC<AutoReplyDrawerProps> = ({
  sessionId,
  rules,
  onRulesChange,
}) => {
  const t = useT();
  const autoReplyEnabled = useSerialSessionStore(
    (s) => s.sessions[sessionId]?.autoReplyEnabled ?? false
  );
  const autoReplyHits = useSerialSessionStore(
    (s) => s.sessions[sessionId]?.autoReplyHits ?? {}
  );
  const setAutoReplyEnabled = useSerialSessionStore((s) => s.setAutoReplyEnabled);
  const resetAutoReplyHits = useSerialSessionStore((s) => s.resetAutoReplyHits);

  const [editingRule, setEditingRule] = useState<AutoReplyRule | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void serialListAutoReplies()
      .then((list) => {
        if (active && list.length > 0 && rules.length === 0) {
          onRulesChange(list);
        }
      })
      .catch((err) => {
        if (active) setError(formatSerialError(err));
      });
    return () => {
      active = false;
    };
    // Initial hydration only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleToggleRule = async (rule: AutoReplyRule) => {
    setError(null);
    try {
      const updated = await serialSaveAutoReply({
        ...rule,
        enabled: !rule.enabled,
        updated_at: new Date().toISOString(),
      });
      onRulesChange(updated);
    } catch (err) {
      setError(formatSerialError(err));
    }
  };

  const handleSaveRule = async () => {
    if (!editingRule) return;
    setError(null);

    if (!editingRule.pattern.trim()) {
      setError(t('serial.autoReply.pattern'));
      return;
    }

    if (editingRule.match_mode === 'regex') {
      try {
        new RegExp(editingRule.pattern, editingRule.case_sensitive ? '' : 'i');
      } catch (err) {
        setError(formatSerialError(err));
        return;
      }
    }

    const built = buildTxPayload(
      editingRule.reply_mode,
      editingRule.reply_payload,
      editingRule.reply_eol,
      editingRule.reply_checksum_mode,
      editingRule.checksum_skip_bytes ?? 0
    );
    if (built.error) {
      setError(built.error);
      return;
    }

    const toSave: AutoReplyRule = {
      ...editingRule,
      name: editingRule.name.trim() || editingRule.pattern.slice(0, 18),
      delay_ms: Math.max(0, Math.round(editingRule.delay_ms || 0)),
      updated_at: new Date().toISOString(),
    };

    try {
      const updated = await serialSaveAutoReply(toSave);
      onRulesChange(updated);
      setEditingRule(null);
    } catch (err) {
      setError(formatSerialError(err));
    }
  };

  const handleDeleteRule = async (id: string) => {
    setError(null);
    try {
      const updated = await serialDeleteAutoReply(id);
      onRulesChange(updated);
    } catch (err) {
      setError(formatSerialError(err));
    }
  };

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden p-2.5 text-xs">
      {/* Master toggle + Reset hits + Add rule */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center justify-between">
          <label className="flex cursor-pointer items-center gap-2 font-medium text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={autoReplyEnabled}
              onChange={(e) => setAutoReplyEnabled(sessionId, e.target.checked)}
              className="h-3.5 w-3.5 accent-emerald-500"
            />
            <span>{t('serial.autoReply.masterToggle')}</span>
          </label>
          <span
            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
            style={{
              backgroundColor: autoReplyEnabled
                ? 'var(--status-connected-bg)'
                : 'var(--status-disconnected-bg)',
              color: autoReplyEnabled
                ? 'var(--status-connected)'
                : 'var(--text-muted)',
            }}
          >
            {autoReplyEnabled ? t('common.enabled') : t('common.disabled')}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setEditingRule(createEmptyRule());
            }}
            className="inline-flex h-6 flex-1 items-center justify-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
          >
            <Plus className="h-3 w-3" />
            <span>{t('serial.autoReply.addRule')}</span>
          </button>
          <button
            type="button"
            onClick={() => resetAutoReplyHits(sessionId)}
            className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{t('serial.autoReply.resetHits')}</span>
          </button>
        </div>
      </div>

      {/* Inline editor */}
      {editingRule && (
        <div className="flex flex-col gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-primary)]">
              {t('serial.autoReply.ruleName')}
            </span>
            <button
              type="button"
              onClick={() => setEditingRule(null)}
              className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <input
            type="text"
            value={editingRule.name}
            onChange={(e) => setEditingRule({ ...editingRule, name: e.target.value })}
            placeholder={t('serial.autoReply.ruleName')}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          />

          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.autoReply.matchMode')}</span>
              <select
                value={editingRule.match_mode}
                onChange={(e) =>
                  setEditingRule({
                    ...editingRule,
                    match_mode: e.target.value as AutoReplyMatchMode,
                  })
                }
                className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1 text-[11px] text-[var(--text-primary)]"
              >
                <option value="hex">{t('serial.autoReply.modeHex')}</option>
                <option value="text">{t('serial.autoReply.modeText')}</option>
                <option value="regex">{t('serial.autoReply.modeRegex')}</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.autoReply.replyDelay')}</span>
              <input
                type="number"
                min={0}
                value={editingRule.delay_ms}
                onChange={(e) =>
                  setEditingRule({
                    ...editingRule,
                    delay_ms: Number.parseInt(e.target.value, 10) || 0,
                  })
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
          </div>

          <input
            type="text"
            value={editingRule.pattern}
            onChange={(e) =>
              setEditingRule({ ...editingRule, pattern: e.target.value })
            }
            placeholder={
              editingRule.match_mode === 'hex'
                ? 'AA 55 ?? 01'
                : t('serial.autoReply.pattern')
            }
            className="font-mono-tabular h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          />

          {editingRule.match_mode !== 'hex' && (
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={editingRule.case_sensitive}
                onChange={(e) =>
                  setEditingRule({
                    ...editingRule,
                    case_sensitive: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 accent-blue-500"
              />
              <span>{t('serial.autoReply.caseSensitive')}</span>
            </label>
          )}

          <div className="grid grid-cols-3 gap-1">
            <select
              value={editingRule.reply_mode}
              onChange={(e) =>
                setEditingRule({
                  ...editingRule,
                  reply_mode: e.target.value as QuickSendMode,
                })
              }
              className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1 text-[11px] text-[var(--text-primary)]"
            >
              <option value="hex">{t('serial.send.modeHex')}</option>
              <option value="ascii">{t('serial.send.modeAscii')}</option>
            </select>
            <select
              value={editingRule.reply_eol}
              onChange={(e) =>
                setEditingRule({
                  ...editingRule,
                  reply_eol: e.target.value as QuickSendEol,
                })
              }
              className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1 text-[11px] text-[var(--text-primary)]"
            >
              <option value="none">{t('serial.send.eolNone')}</option>
              <option value="cr_lf">{t('serial.send.eolCrLf')}</option>
              <option value="lf">{t('serial.send.eolLf')}</option>
              <option value="cr">{t('serial.send.eolCr')}</option>
            </select>
            <select
              value={editingRule.reply_checksum_mode}
              onChange={(e) =>
                setEditingRule({
                  ...editingRule,
                  reply_checksum_mode: e.target.value as FrameChecksumMode,
                })
              }
              className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1 text-[10px] text-[var(--text-primary)]"
            >
              {CHECKSUM_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {t(opt.labelKey)}
                </option>
              ))}
            </select>
          </div>

          {editingRule.reply_checksum_mode !== 'none' && (
            <label className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.checksum.skipBytes')}</span>
              <select
                value={editingRule.checksum_skip_bytes ?? 0}
                onChange={(e) =>
                  setEditingRule({
                    ...editingRule,
                    checksum_skip_bytes: Number.parseInt(e.target.value, 10) || 0,
                  })
                }
                className="font-mono-tabular h-6 w-20 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              >
                {[0, 1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} B
                  </option>
                ))}
              </select>
            </label>
          )}

          <textarea
            value={editingRule.reply_payload}
            onChange={(e) =>
              setEditingRule({ ...editingRule, reply_payload: e.target.value })
            }
            rows={2}
            spellCheck={false}
            placeholder={t('serial.autoReply.replyPayload')}
            className="font-mono-tabular w-full resize-none rounded border border-[var(--border-default)] bg-[var(--bg-input)] p-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          />

          <div className="flex justify-end gap-1">
            <button
              type="button"
              onClick={() => setEditingRule(null)}
              className="h-6 rounded border border-[var(--border-default)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void handleSaveRule()}
              className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
            >
              <Save className="h-3 w-3" />
              <span>{t('serial.action.save')}</span>
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded bg-[var(--status-error-bg)] px-2 py-1 text-[11px] text-[var(--status-error)]">
          {error}
        </div>
      )}

      {/* Rules list */}
      <div className="min-h-0 flex-1 space-y-1 overflow-auto pr-0.5">
        {rules.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded border border-dashed border-[var(--border-default)] p-4 text-center text-[11px] text-[var(--text-muted)]">
            {t('serial.autoReply.emptyRules')}
          </div>
        ) : (
          rules.map((rule) => {
            const hits = autoReplyHits[rule.id] ?? 0;
            return (
              <div
                key={rule.id}
                className="flex flex-col gap-1 rounded border border-[var(--border-subtle)] bg-[var(--card-bg)] p-1.5"
                style={{ opacity: rule.enabled ? 1 : 0.65 }}
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={() => void handleToggleRule(rule)}
                    className="h-3.5 w-3.5 shrink-0 accent-emerald-500"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium text-[var(--text-primary)]">
                    {rule.name}
                  </span>
                  <span className="shrink-0 rounded bg-[var(--accent-primary-soft)] px-1.5 py-0.5 font-mono text-[9px] text-[var(--text-link)]">
                    {t('serial.autoReply.hits', { count: hits })}
                  </span>
                </div>

                <div className="flex items-center gap-1 pl-5 font-mono text-[10px] text-[var(--text-muted)]">
                  <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1 uppercase text-[var(--text-secondary)]">
                    {rule.match_mode}
                  </span>
                  {rule.match_mode !== 'hex' && rule.case_sensitive && (
                    <span className="shrink-0 rounded bg-[var(--bg-hover)] px-1 text-[var(--text-secondary)]">
                      Aa
                    </span>
                  )}
                  <span className="truncate">{rule.pattern}</span>
                </div>

                <div className="flex items-center justify-between gap-1 pl-5">
                  <div className="font-mono-tabular min-w-0 truncate text-[10px] text-[var(--status-connected)]">
                    → [{rule.reply_mode.toUpperCase()}] {rule.reply_payload}
                    {(rule.checksum_skip_bytes ?? 0) > 0
                      ? ` [skip ${rule.checksum_skip_bytes}B]`
                      : ''}
                    {rule.delay_ms > 0 ? ` (${rule.delay_ms}ms)` : ''}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setEditingRule({ ...rule })}
                      title={t('serial.action.edit')}
                      className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                    >
                      <Edit3 className="h-2.5 w-2.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRule(rule.id)}
                      title={t('serial.action.delete')}
                      className="inline-flex h-5 w-5 items-center justify-center rounded border border-[var(--border-default)] text-[var(--status-error)] hover:bg-[var(--status-error-bg)]"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

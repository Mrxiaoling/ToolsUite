import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Edit3,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  formatSerialError,
  serialDeleteFrameTemplate,
  serialListFrameTemplates,
  serialSaveFrameTemplate,
} from '../api';
import { useSerialSessionStore } from '../store/serialSessionStore';
import type {
  FrameChecksumMode,
  FrameEndian,
  FrameParserConfig,
  FrameProtocolMode,
  FramingConfig,
  SerialFrameTemplate,
} from '../types';
import { bytesToAscii, bytesToHex } from '../utils/checksum';

export interface FrameInspectorDrawerProps {
  sessionId: string;
  isConnected: boolean;
  onApplyParserConfig: (cfg: FrameParserConfig) => Promise<void>;
}

const CHECKSUM_MODES: { value: FrameChecksumMode; labelKey: Parameters<ReturnType<typeof useT>>[0] }[] = [
  { value: 'none', labelKey: 'serial.checksum.none' },
  { value: 'crc16_modbus_le', labelKey: 'serial.checksum.crc16ModbusLe' },
  { value: 'crc16_modbus_be', labelKey: 'serial.checksum.crc16ModbusBe' },
  { value: 'crc16_ccitt_be', labelKey: 'serial.checksum.crc16CcittBe' },
  { value: 'crc32_le', labelKey: 'serial.checksum.crc32Le' },
  { value: 'crc32_be', labelKey: 'serial.checksum.crc32Be' },
  { value: 'checksum8', labelKey: 'serial.checksum.checksum8' },
  { value: 'xor8', labelKey: 'serial.checksum.xor8' },
];

const NEW_TEMPLATE_SKELETON = (): SerialFrameTemplate => ({
  id: `serial-tpl-${Date.now()}`,
  name: 'Custom Frame',
  description: 'User-defined serial protocol frame',
  default_endian: 'little',
  base_offset: 0,
  builtin: false,
  updated_at: new Date().toISOString(),
  fields: [
    {
      name: 'header',
      field_type: 'u16',
      offset: 0,
      length: null,
      length_ref: null,
      endian: 'big',
      expected_magic: '0xAA55',
      description: 'Sync word',
      bit_labels: null,
    },
    {
      name: 'len',
      field_type: 'u8',
      offset: null,
      length: null,
      length_ref: null,
      endian: null,
      expected_magic: null,
      description: 'Payload length',
      bit_labels: null,
    },
    {
      name: 'payload',
      field_type: 'bytes',
      offset: null,
      length: null,
      length_ref: 'len',
      endian: null,
      expected_magic: null,
      description: 'Data payload',
      bit_labels: null,
    },
  ],
});

function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

export const FrameInspectorDrawer: React.FC<FrameInspectorDrawerProps> = ({
  sessionId,
  isConnected,
  onApplyParserConfig,
}) => {
  const t = useT();
  const session = useSerialSessionStore((s) => s.sessions[sessionId]);
  const updateParserConfigLocal = useSerialSessionStore((s) => s.updateParserConfig);

  const selectedFrame = useMemo(() => {
    if (!session || session.selectedFrameSeq === null) return null;
    return session.frames.find((f) => f.seq === session.selectedFrameSeq) ?? null;
  }, [session]);

  // Local editable parser config draft synced from store on session switch
  const [draft, setDraft] = useState<FrameParserConfig>(
    () =>
      session?.parserConfig ?? {
        framing: { mode: 'idle_timeout', timeout_ms: 20, max_frame_bytes: 4096 },
        checksum_mode: 'none',
        protocol_mode: 'none',
        template: null,
      }
  );
  const [applying, setApplying] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const [copiedHex, setCopiedHex] = useState(false);

  // Template manager state
  const [templates, setTemplates] = useState<SerialFrameTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [editingTemplate, setEditingTemplate] = useState(false);
  const [editorJson, setEditorJson] = useState('');
  const [editorError, setEditorError] = useState<string | null>(null);

  useEffect(() => {
    if (session?.parserConfig) {
      setDraft(session.parserConfig);
      if (session.parserConfig.template) {
        setSelectedTemplateId(session.parserConfig.template.id);
      }
    }
    // Sync only when switching session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const loadTemplates = useCallback(async (keepId?: string) => {
    try {
      const list = await serialListFrameTemplates();
      setTemplates(list);
      if (list.length > 0) {
        const target =
          (keepId ? list.find((tpl) => tpl.id === keepId)?.id : undefined) ??
          list[0].id;
        setSelectedTemplateId(target);
      }
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  }, []);

  useEffect(() => {
    void loadTemplates(session?.parserConfig.template?.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadTemplates]);

  const selectedTemplate = useMemo(
    () => templates.find((tpl) => tpl.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId]
  );

  const handleFramingModeChange = (mode: FramingConfig['mode']) => {
    switch (mode) {
      case 'idle_timeout':
        setDraft((prev) => ({
          ...prev,
          framing: { mode: 'idle_timeout', timeout_ms: 20, max_frame_bytes: 4096 },
        }));
        break;
      case 'delimiter':
        setDraft((prev) => ({
          ...prev,
          framing: {
            mode: 'delimiter',
            delimiter_hex: '0D 0A',
            include_delimiter: true,
            max_frame_bytes: 4096,
          },
        }));
        break;
      case 'header_length_tail':
        setDraft((prev) => ({
          ...prev,
          framing: {
            mode: 'header_length_tail',
            header_hex: 'AA 55',
            length_offset: 2,
            length_bytes: 1,
            length_endian: 'big',
            length_adjustment: 5,
            tail_hex: null,
            max_frame_bytes: 4096,
          },
        }));
        break;
      case 'fixed_length':
        setDraft((prev) => ({
          ...prev,
          framing: { mode: 'fixed_length', length: 8 },
        }));
        break;
    }
  };

  const handleApply = async () => {
    setFeedback(null);
    setApplying(true);
    const cfgToApply: FrameParserConfig = {
      ...draft,
      template:
        draft.protocol_mode === 'custom_template' ? selectedTemplate : null,
    };
    try {
      await onApplyParserConfig(cfgToApply);
      updateParserConfigLocal(sessionId, cfgToApply);
      setFeedback({ kind: 'ok', msg: t('serial.inspector.applied') });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    } finally {
      setApplying(false);
    }
  };

  const handleOpenNewTemplate = () => {
    const skel = NEW_TEMPLATE_SKELETON();
    setEditorJson(JSON.stringify(skel, null, 2));
    setEditorError(null);
    setEditingTemplate(true);
  };

  const handleOpenEditTemplate = () => {
    if (!selectedTemplate) return;
    const target: SerialFrameTemplate = selectedTemplate.builtin
      ? {
          ...selectedTemplate,
          id: `${selectedTemplate.id}-custom`,
          name: `${selectedTemplate.name} (Copy)`,
          builtin: false,
          updated_at: new Date().toISOString(),
        }
      : selectedTemplate;
    setEditorJson(JSON.stringify(target, null, 2));
    setEditorError(null);
    setEditingTemplate(true);
  };

  const handleSaveTemplate = async () => {
    setEditorError(null);
    let parsed: SerialFrameTemplate;
    try {
      parsed = JSON.parse(editorJson) as SerialFrameTemplate;
    } catch (err) {
      setEditorError(
        t('serial.inspector.invalidJson', { message: formatSerialError(err) })
      );
      return;
    }

    if (!parsed || !parsed.id || !parsed.name || !Array.isArray(parsed.fields)) {
      setEditorError(
        t('serial.inspector.invalidJson', {
          message: 'id, name, fields[] required',
        })
      );
      return;
    }

    const existing = templates.find((tpl) => tpl.id === parsed.id);
    if (existing?.builtin) {
      setEditorError(t('serial.inspector.cannotModifyBuiltin'));
      return;
    }

    const toSave: SerialFrameTemplate = {
      ...parsed,
      builtin: false,
      default_endian: parsed.default_endian === 'big' ? 'big' : 'little',
      base_offset: Number.isFinite(parsed.base_offset) ? parsed.base_offset : 0,
      updated_at: new Date().toISOString(),
    };

    try {
      const updated = await serialSaveFrameTemplate(toSave);
      setTemplates(updated);
      setSelectedTemplateId(toSave.id);
      if (draft.protocol_mode === 'custom_template') {
        setDraft((prev) => ({ ...prev, template: toSave }));
      }
      setEditingTemplate(false);
    } catch (err) {
      setEditorError(formatSerialError(err));
    }
  };

  const handleDeleteTemplate = async () => {
    if (!selectedTemplate || selectedTemplate.builtin) return;
    try {
      const updated = await serialDeleteFrameTemplate(selectedTemplate.id);
      setTemplates(updated);
      setSelectedTemplateId(updated[0]?.id ?? '');
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatSerialError(err) });
    }
  };

  const handleCopyRawHex = async () => {
    if (!selectedFrame) return;
    try {
      await navigator.clipboard.writeText(bytesToHex(selectedFrame.bytes));
      setCopiedHex(true);
      window.setTimeout(() => setCopiedHex(false), 1200);
    } catch {
      // Ignore clipboard failures
    }
  };

  const framing = draft.framing;

  return (
    <div className="flex h-full flex-col gap-2 overflow-auto p-2.5 text-xs">
      {/* Framing & Protocol hot-reload config */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--text-primary)]">
            {t('serial.inspector.framingMode')}
          </span>
          <span className="text-[10px] text-[var(--text-muted)]">
            {isConnected ? t('serial.status.connected') : t('serial.status.disconnected')}
          </span>
        </div>

        <select
          value={framing.mode}
          onChange={(e) =>
            handleFramingModeChange(e.target.value as FramingConfig['mode'])
          }
          className="h-7 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-primary)]"
        >
          <option value="idle_timeout">{t('serial.inspector.modeIdleTimeout')}</option>
          <option value="delimiter">{t('serial.inspector.modeDelimiter')}</option>
          <option value="header_length_tail">
            {t('serial.inspector.modeHeaderLengthTail')}
          </option>
          <option value="fixed_length">{t('serial.inspector.modeFixedLength')}</option>
        </select>

        {framing.mode === 'idle_timeout' && (
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.timeoutMs')}</span>
              <input
                type="number"
                min={1}
                value={framing.timeout_ms}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: {
                      ...framing,
                      timeout_ms: Math.max(1, Number.parseInt(e.target.value, 10) || 20),
                    },
                  }))
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.maxFrameBytes')}</span>
              <input
                type="number"
                min={1}
                max={262144}
                value={framing.max_frame_bytes}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: {
                      ...framing,
                      max_frame_bytes: Math.max(
                        1,
                        Number.parseInt(e.target.value, 10) || 4096
                      ),
                    },
                  }))
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
          </div>
        )}

        {framing.mode === 'delimiter' && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
                <span>{t('serial.inspector.delimiterHex')}</span>
                <input
                  type="text"
                  value={framing.delimiter_hex}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      framing: { ...framing, delimiter_hex: e.target.value },
                    }))
                  }
                  className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
                <span>{t('serial.inspector.maxFrameBytes')}</span>
                <input
                  type="number"
                  min={1}
                  max={262144}
                  value={framing.max_frame_bytes}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      framing: {
                        ...framing,
                        max_frame_bytes: Math.max(
                          1,
                          Number.parseInt(e.target.value, 10) || 4096
                        ),
                      },
                    }))
                  }
                  className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
                />
              </label>
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={framing.include_delimiter}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: { ...framing, include_delimiter: e.target.checked },
                  }))
                }
                className="h-3.5 w-3.5 accent-blue-500"
              />
              <span>{t('serial.inspector.includeDelimiter')}</span>
            </label>
          </div>
        )}

        {framing.mode === 'header_length_tail' && (
          <div className="grid grid-cols-2 gap-1.5">
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.headerHex')}</span>
              <input
                type="text"
                value={framing.header_hex}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: { ...framing, header_hex: e.target.value },
                  }))
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.tailHex')}</span>
              <input
                type="text"
                value={framing.tail_hex ?? ''}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: {
                      ...framing,
                      tail_hex: e.target.value.trim() ? e.target.value : null,
                    },
                  }))
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.lengthOffset')}</span>
              <input
                type="number"
                min={0}
                value={framing.length_offset}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: {
                      ...framing,
                      length_offset: Math.max(
                        0,
                        Number.parseInt(e.target.value, 10) || 0
                      ),
                    },
                  }))
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.lengthBytes')}</span>
              <select
                value={framing.length_bytes}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: {
                      ...framing,
                      length_bytes: Number.parseInt(e.target.value, 10) || 1,
                    },
                  }))
                }
                className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              >
                <option value={1}>1 B</option>
                <option value={2}>2 B</option>
                <option value={4}>4 B</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.lengthEndian')}</span>
              <select
                value={framing.length_endian}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: {
                      ...framing,
                      length_endian: e.target.value as FrameEndian,
                    },
                  }))
                }
                className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              >
                <option value="big">Big (BE)</option>
                <option value="little">Little (LE)</option>
              </select>
            </label>
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.inspector.lengthAdjustment')}</span>
              <input
                type="number"
                value={framing.length_adjustment}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    framing: {
                      ...framing,
                      length_adjustment: Number.parseInt(e.target.value, 10) || 0,
                    },
                  }))
                }
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
          </div>
        )}

        {framing.mode === 'fixed_length' && (
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.inspector.fixedLength')}</span>
            <input
              type="number"
              min={1}
              max={65536}
              value={framing.length}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  framing: {
                    mode: 'fixed_length',
                    length: Math.max(1, Number.parseInt(e.target.value, 10) || 8),
                  },
                }))
              }
              className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            />
          </label>
        )}

        <div className="grid grid-cols-2 gap-1.5 pt-0.5">
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.inspector.checksumMode')}</span>
            <select
              value={draft.checksum_mode}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  checksum_mode: e.target.value as FrameChecksumMode,
                }))
              }
              className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1 text-[11px] text-[var(--text-primary)]"
            >
              {CHECKSUM_MODES.map((m) => (
                <option key={m.value} value={m.value}>
                  {t(m.labelKey)}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.inspector.protocolMode')}</span>
            <select
              value={draft.protocol_mode}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  protocol_mode: e.target.value as FrameProtocolMode,
                }))
              }
              className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1 text-[11px] text-[var(--text-primary)]"
            >
              <option value="none">{t('serial.inspector.protocolNone')}</option>
              <option value="modbus_rtu">
                {t('serial.inspector.protocolModbusRtu')}
              </option>
              <option value="custom_template">
                {t('serial.inspector.protocolCustom')}
              </option>
            </select>
          </label>
        </div>

        {draft.checksum_mode !== 'none' && (
          <label className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.checksum.skipBytes')}</span>
            <select
              value={draft.checksum_skip_bytes ?? 0}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  checksum_skip_bytes: Number.parseInt(e.target.value, 10) || 0,
                }))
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

        <button
          type="button"
          disabled={applying}
          onClick={() => void handleApply()}
          className="mt-0.5 inline-flex h-7 w-full items-center justify-center gap-1.5 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-45"
        >
          <RefreshCw className={`h-3 w-3 ${applying ? 'animate-spin' : ''}`} />
          <span>{t('serial.inspector.applyHot')}</span>
        </button>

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
      </div>

      {/* Selected Frame Detail Card */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-[var(--text-primary)]">
            {t('serial.inspector.selectedFrame')}
          </span>
          {selectedFrame && (
            <button
              type="button"
              onClick={() => void handleCopyRawHex()}
              className="inline-flex h-5 items-center gap-1 rounded border border-[var(--border-default)] px-1.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            >
              {copiedHex ? (
                <Check className="h-2.5 w-2.5 text-[var(--status-connected)]" />
              ) : (
                <Copy className="h-2.5 w-2.5" />
              )}
              <span>{copiedHex ? t('common.copied') : t('common.copy')}</span>
            </button>
          )}
        </div>

        {!selectedFrame ? (
          <div className="rounded border border-dashed border-[var(--border-default)] p-3 text-center text-[11px] text-[var(--text-muted)]">
            {t('serial.inspector.noFrameSelected')}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span
                className="rounded px-1.5 py-0.5 font-mono font-semibold uppercase"
                style={{
                  backgroundColor:
                    selectedFrame.direction === 'rx'
                      ? 'var(--status-connected-bg)'
                      : selectedFrame.direction === 'tx'
                        ? 'var(--accent-primary-soft)'
                        : 'var(--status-connecting-bg)',
                  color:
                    selectedFrame.direction === 'rx'
                      ? 'var(--status-connected)'
                      : selectedFrame.direction === 'tx'
                        ? 'var(--text-link)'
                        : 'var(--status-connecting)',
                }}
              >
                {selectedFrame.direction}
              </span>
              <span className="font-mono-tabular text-[var(--text-muted)]">
                {formatTimestamp(selectedFrame.timestamp_ms)}
              </span>
              <span className="font-mono-tabular text-[var(--text-secondary)]">
                {selectedFrame.bytes.length}B
              </span>
              {selectedFrame.client_id && (
                <span className="font-mono rounded bg-[var(--bg-hover)] px-1 text-[var(--text-muted)]">
                  {selectedFrame.client_id}
                </span>
              )}
              {selectedFrame.checksum_valid !== null && (
                <span
                  className="rounded px-1.5 py-0.5 font-mono font-medium"
                  style={{
                    backgroundColor: selectedFrame.checksum_valid
                      ? 'var(--status-connected-bg)'
                      : 'var(--status-error-bg)',
                    color: selectedFrame.checksum_valid
                      ? 'var(--status-connected)'
                      : 'var(--status-error)',
                  }}
                >
                  CRC {selectedFrame.checksum_valid ? 'OK' : 'BAD'}
                </span>
              )}
            </div>

            {selectedFrame.checksum_detail && (
              <div className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                {selectedFrame.checksum_detail}
              </div>
            )}

            {selectedFrame.protocol_summary && (
              <div className="rounded bg-[var(--accent-cyan-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent-cyan)]">
                {selectedFrame.protocol_summary}
              </div>
            )}

            <div className="space-y-0.5">
              <div className="text-[10px] text-[var(--text-muted)]">
                {t('serial.inspector.rawHex')}
              </div>
              <div className="font-mono-tabular max-h-20 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)] p-1.5 text-[10px] break-all text-[var(--text-primary)]">
                {bytesToHex(selectedFrame.bytes)}
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-[10px] text-[var(--text-muted)]">
                {t('serial.inspector.rawAscii')}
              </div>
              <div className="font-mono-tabular max-h-14 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)] p-1.5 text-[10px] break-all text-[var(--text-secondary)]">
                {bytesToAscii(selectedFrame.bytes)}
              </div>
            </div>

            {selectedFrame.decoded_fields &&
              selectedFrame.decoded_fields.length > 0 && (
                <div className="space-y-0.5 pt-0.5">
                  <div className="text-[10px] font-medium text-[var(--text-secondary)]">
                    {t('serial.inspector.decodedFields')}
                  </div>
                  <div className="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)]">
                    <table className="w-full border-collapse text-left text-[10px]">
                      <thead className="border-b border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                        <tr>
                          <th className="px-1.5 py-1 font-medium">Field</th>
                          <th className="px-1.5 py-1 font-medium">Off</th>
                          <th className="px-1.5 py-1 font-medium">Value</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedFrame.decoded_fields.map((f, idx) => (
                          <tr
                            key={`${f.name}-${idx}`}
                            className="border-b border-[var(--border-subtle)] align-top last:border-b-0"
                          >
                            <td className="px-1.5 py-1 font-medium text-[var(--text-primary)]">
                              <div className="flex items-center gap-1">
                                <span>{f.name}</span>
                                {f.magic_matched === true && (
                                  <span
                                    title={t('serial.inspector.magicOk')}
                                    className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--status-connected-bg)] text-[var(--status-connected)]"
                                  >
                                    <Check className="h-2.5 w-2.5" />
                                  </span>
                                )}
                                {f.magic_matched === false && (
                                  <span
                                    title={t('serial.inspector.magicMismatch')}
                                    className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[var(--status-error-bg)] text-[var(--status-error)]"
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[9px] text-[var(--accent-cyan)]">
                                {f.field_type}
                              </div>
                            </td>
                            <td className="font-mono-tabular whitespace-nowrap px-1.5 py-1 text-[var(--text-muted)]">
                              {f.offset} ({f.length})
                            </td>
                            <td className="font-mono-tabular break-all px-1.5 py-1 text-[var(--text-primary)]">
                              {f.error ? (
                                <span className="text-[var(--status-error)]">
                                  {f.error}
                                </span>
                              ) : (
                                <>
                                  <div>{f.value}</div>
                                  {f.raw_hex && (
                                    <div className="text-[9px] text-[var(--text-muted)]">
                                      {f.raw_hex}
                                    </div>
                                  )}
                                  {f.bit_details && f.bit_details.length > 0 && (
                                    <div className="mt-0.5 flex flex-wrap gap-0.5">
                                      {f.bit_details.map((bd, bIdx) => (
                                        <span
                                          key={bIdx}
                                          className="rounded bg-[var(--accent-primary-soft)] px-1 py-0.5 text-[9px] text-[var(--text-link)]"
                                        >
                                          {bd}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
          </div>
        )}
      </div>

      {/* Custom JSON Frame Template Manager */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="text-[11px] font-semibold text-[var(--text-primary)]">
          {t('serial.inspector.template')}
        </div>
        <div className="flex items-center gap-1">
          <select
            value={selectedTemplateId}
            onChange={(e) => {
              const id = e.target.value;
              setSelectedTemplateId(id);
              const tpl = templates.find((x) => x.id === id) ?? null;
              setDraft((prev) => ({
                ...prev,
                template: prev.protocol_mode === 'custom_template' ? tpl : prev.template,
              }));
            }}
            className="h-7 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
          >
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
                {tpl.builtin ? ` [${t('serial.inspector.builtinBadge')}]` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleOpenNewTemplate}
            title={t('serial.inspector.newTemplate')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedTemplate}
            onClick={handleOpenEditTemplate}
            title={t('serial.inspector.editJson')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedTemplate || selectedTemplate.builtin}
            onClick={() => void handleDeleteTemplate()}
            title={t('serial.inspector.deleteTemplate')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--status-error)] hover:bg-[var(--status-error-bg)] disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {selectedTemplate?.description && !editingTemplate && (
          <div className="text-[10px] text-[var(--text-muted)]">
            {selectedTemplate.description}
          </div>
        )}

        {editingTemplate && (
          <div className="flex flex-col gap-1.5 pt-1">
            <textarea
              value={editorJson}
              onChange={(e) => setEditorJson(e.target.value)}
              rows={10}
              spellCheck={false}
              className="font-mono-tabular w-full resize-y rounded border border-[var(--border-default)] bg-[var(--bg-input)] p-1.5 text-[10px] leading-snug text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
            />
            {editorError && (
              <div className="rounded bg-[var(--status-error-bg)] px-2 py-1 text-[10px] text-[var(--status-error)]">
                {editorError}
              </div>
            )}
            <div className="flex justify-end gap-1">
              <button
                type="button"
                onClick={() => setEditingTemplate(false)}
                className="h-6 rounded border border-[var(--border-default)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleSaveTemplate()}
                className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
              >
                <Save className="h-3 w-3" />
                <span>{t('serial.inspector.saveTemplate')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

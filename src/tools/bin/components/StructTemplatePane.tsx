import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Edit3,
  Loader2,
  Play,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  binDeleteStructTemplate,
  binListStructTemplates,
  binParseStruct,
  binSaveStructTemplate,
  formatApiError,
} from '../api';
import { useBinToolkitStore } from '../store/binToolkitStore';
import type { StructTemplate } from '../types';
import { formatHexAddr, parseOffsetOrSize } from '../utils/format';

export interface StructTemplatePaneProps {
  sessionId: string;
}

const NEW_TEMPLATE_SKELETON = (): StructTemplate => ({
  id: `custom-${Date.now()}`,
  name: 'Custom Header',
  description: 'User-defined firmware structure',
  default_endian: 'little',
  base_offset: 0,
  builtin: false,
  updated_at: new Date().toISOString(),
  fields: [
    {
      name: 'magic',
      field_type: 'u32',
      offset: 0,
      length: null,
      length_ref: null,
      endian: null,
      expected_magic: '0xDEADBEEF',
      description: 'Magic identifier',
      bit_labels: null,
    },
    {
      name: 'version',
      field_type: 'u16',
      offset: null,
      length: null,
      length_ref: null,
      endian: null,
      expected_magic: null,
      description: 'Header version',
      bit_labels: null,
    },
    {
      name: 'flags',
      field_type: 'bitfield',
      offset: null,
      length: 2,
      length_ref: null,
      endian: null,
      expected_magic: null,
      description: 'Flags',
      bit_labels: ['enabled', 'encrypted'],
    },
  ],
});

export const StructTemplatePane: React.FC<StructTemplatePaneProps> = ({
  sessionId,
}) => {
  const t = useT();
  const tRef = React.useRef(t);
  tRef.current = t;
  const session = useBinToolkitStore((s) => s.sessions[sessionId]);
  const setStructResult = useBinToolkitStore((s) => s.setStructResult);
  const setSelection = useBinToolkitStore((s) => s.setSelection);
  const requestJump = useBinToolkitStore((s) => s.requestJump);

  const filePath = session?.filePath ?? null;
  const fillByte = session?.fillByte ?? 0xff;
  const structResult = session?.structResult ?? null;

  const [templates, setTemplates] = useState<StructTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [baseOffsetInput, setBaseOffsetInput] = useState('0x0');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [editorJson, setEditorJson] = useState('');
  const [editorError, setEditorError] = useState<string | null>(null);

  const selectedTemplate =
    templates.find((tpl) => tpl.id === selectedId) ?? null;

  const loadTemplates = useCallback(async (keepId?: string) => {
    try {
      const list = await binListStructTemplates();
      setTemplates(list);
      if (list.length > 0) {
        const target =
          (keepId && list.find((tpl) => tpl.id === keepId)?.id) ?? list[0].id;
        setSelectedId(target);
      }
    } catch (err) {
      setError(formatApiError(err));
    }
  }, []);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    if (selectedTemplate) {
      setBaseOffsetInput(formatHexAddr(selectedTemplate.base_offset, 0));
    }
  }, [selectedTemplate]);

  const runParse = useCallback(
    async (tpl: StructTemplate | null, offsetText: string) => {
      if (!filePath || !tpl) return;
      const parsedOffset = parseOffsetOrSize(offsetText);
      if (parsedOffset === null) {
        setError(tRef.current('bin.error.invalidNumber'));
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await binParseStruct(
          filePath,
          tpl,
          parsedOffset,
          fillByte
        );
        setStructResult(sessionId, res);
      } catch (err) {
        setError(formatApiError(err));
      } finally {
        setLoading(false);
      }
    },
    [filePath, fillByte, sessionId, setStructResult]
  );

  // Auto-parse when file or selected template changes
  useEffect(() => {
    if (filePath && selectedTemplate) {
      void runParse(
        selectedTemplate,
        formatHexAddr(selectedTemplate.base_offset, 0)
      );
    }
  }, [filePath, selectedTemplate, runParse]);

  const handleOpenNew = () => {
    const draft = NEW_TEMPLATE_SKELETON();
    setEditorJson(JSON.stringify(draft, null, 2));
    setEditorError(null);
    setEditing(true);
  };

  const handleOpenEdit = () => {
    if (!selectedTemplate) return;
    const copy: StructTemplate = selectedTemplate.builtin
      ? {
          ...selectedTemplate,
          id: `${selectedTemplate.id}-custom`,
          name: `${selectedTemplate.name} (Copy)`,
          builtin: false,
          updated_at: new Date().toISOString(),
        }
      : selectedTemplate;
    setEditorJson(JSON.stringify(copy, null, 2));
    setEditorError(null);
    setEditing(true);
  };

  const handleSaveEditor = async () => {
    setEditorError(null);
    let parsed: StructTemplate;
    try {
      parsed = JSON.parse(editorJson) as StructTemplate;
    } catch (err) {
      setEditorError(
        t('bin.struct.jsonInvalid', { message: formatApiError(err) })
      );
      return;
    }

    if (!parsed || !parsed.id || !parsed.name || !Array.isArray(parsed.fields)) {
      setEditorError(
        t('bin.struct.jsonInvalid', {
          message: 'id, name, and fields[] are required',
        })
      );
      return;
    }

    const existing = templates.find((tpl) => tpl.id === parsed.id);
    if (existing?.builtin) {
      setEditorError(t('bin.struct.cannotModifyBuiltin'));
      return;
    }

    const toSave: StructTemplate = {
      ...parsed,
      builtin: false,
      default_endian: parsed.default_endian === 'big' ? 'big' : 'little',
      base_offset: Number.isFinite(parsed.base_offset) ? parsed.base_offset : 0,
      updated_at: new Date().toISOString(),
    };

    try {
      const updated = await binSaveStructTemplate(toSave);
      setTemplates(updated);
      setSelectedId(toSave.id);
      setEditing(false);
    } catch (err) {
      setEditorError(formatApiError(err));
    }
  };

  const handleDeleteTemplate = async () => {
    if (!selectedTemplate || selectedTemplate.builtin) return;
    const confirmed = window.confirm(
      t('bin.struct.deleteConfirm', { name: selectedTemplate.name })
    );
    if (!confirmed) return;
    try {
      const updated = await binDeleteStructTemplate(selectedTemplate.id);
      setTemplates(updated);
      setSelectedId(updated[0]?.id ?? '');
    } catch (err) {
      setError(formatApiError(err));
    }
  };

  return (
    <div className="flex h-full flex-col gap-2 overflow-hidden p-2.5 text-xs">
      {/* Template Picker & CRUD Bar */}
      <div className="flex flex-col gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center gap-1.5">
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="h-7 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          >
            {templates.length === 0 && (
              <option value="">{t('bin.struct.selectTemplate')}</option>
            )}
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
                {tpl.builtin ? ` [${t('bin.struct.builtinBadge')}]` : ''}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleOpenNew}
            title={t('bin.struct.newTemplate')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedTemplate}
            onClick={handleOpenEdit}
            title={t('bin.struct.editJson')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!selectedTemplate || selectedTemplate.builtin}
            onClick={() => void handleDeleteTemplate()}
            title={t('bin.struct.deleteTemplate')}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--status-error)] hover:bg-[var(--status-error-bg)] disabled:opacity-35"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Base Offset Override + Parse */}
        <div className="flex items-center gap-1.5">
          <label className="shrink-0 text-[11px] text-[var(--text-muted)]">
            {t('bin.struct.baseOffset')}
          </label>
          <input
            type="text"
            value={baseOffsetInput}
            onChange={(e) => setBaseOffsetInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void runParse(selectedTemplate, baseOffsetInput);
              }
            }}
            className="font-mono-tabular h-7 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          <button
            type="button"
            disabled={!filePath || !selectedTemplate || loading}
            onClick={() => void runParse(selectedTemplate, baseOffsetInput)}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            <span>{t('bin.struct.parse')}</span>
          </button>
        </div>

        {selectedTemplate?.description && !editing && (
          <div className="text-[11px] text-[var(--text-muted)]">
            {selectedTemplate.description}
          </div>
        )}
      </div>

      {/* Inline JSON Editor */}
      {editing && (
        <div className="flex flex-col gap-1.5 rounded border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              {t('bin.struct.editJson')}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-3 w-3" />
                <span>{t('common.cancel')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEditor()}
                className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
              >
                <Save className="h-3 w-3" />
                <span>{t('bin.struct.saveTemplate')}</span>
              </button>
            </div>
          </div>
          <textarea
            value={editorJson}
            onChange={(e) => setEditorJson(e.target.value)}
            spellCheck={false}
            rows={12}
            className="font-mono-tabular w-full resize-y rounded border border-[var(--border-default)] bg-[var(--bg-input)] p-2 text-[11px] leading-snug text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          {editorError && (
            <div className="rounded bg-[var(--status-error-bg)] px-2 py-1 text-[11px] text-[var(--status-error)]">
              {editorError}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] px-2 py-1 text-[11px] text-[var(--status-error)]">
          {error}
        </div>
      )}

      {/* Parsed Field Table */}
      <div className="min-h-0 flex-1 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)]">
        {!structResult || structResult.fields.length === 0 ? (
          <div className="flex h-full items-center justify-center p-4 text-center text-xs text-[var(--text-muted)]">
            {t('bin.struct.emptyFields')}
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-[11px]">
            <thead className="sticky top-0 z-10 border-b border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
              <tr>
                <th className="px-2 py-1.5 font-medium">{t('bin.struct.fieldName')}</th>
                <th className="px-2 py-1.5 font-medium">{t('bin.struct.fieldOffset')}</th>
                <th className="px-2 py-1.5 font-medium">{t('bin.struct.fieldType')}</th>
                <th className="px-2 py-1.5 font-medium">{t('bin.struct.fieldValue')}</th>
              </tr>
            </thead>
            <tbody>
              {structResult.fields.map((field, idx) => (
                <tr
                  key={`${field.name}-${idx}`}
                  onClick={() => {
                    if (field.length > 0) {
                      setSelection(
                        sessionId,
                        field.offset,
                        field.offset + field.length - 1
                      );
                    }
                    requestJump(sessionId, field.offset);
                  }}
                  title={
                    field.description
                      ? `${field.description} (${t('bin.overview.clickToJump')})`
                      : t('bin.overview.clickToJump')
                  }
                  className="cursor-pointer border-b border-[var(--border-subtle)] align-top transition-colors hover:bg-[var(--bg-hover)]"
                >
                  <td className="px-2 py-1.5 font-medium text-[var(--text-primary)]">
                    <div className="flex items-center gap-1">
                      <span className="truncate">{field.name}</span>
                      {field.magic_matched === true && (
                        <span
                          title={t('bin.struct.magicOk')}
                          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--status-connected-bg)] text-[var(--status-connected)]"
                        >
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {field.magic_matched === false && (
                        <span
                          title={t('bin.struct.magicMismatch')}
                          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--status-error-bg)] text-[var(--status-error)]"
                        >
                          <X className="h-2.5 w-2.5" />
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="font-mono-tabular px-2 py-1.5 text-[var(--text-muted)] whitespace-nowrap">
                    {formatHexAddr(field.offset, 6)}
                    <span className="ml-1 opacity-75">({field.length})</span>
                  </td>
                  <td className="font-mono-tabular px-2 py-1.5 text-[var(--accent-cyan)] whitespace-nowrap">
                    {field.field_type}
                  </td>
                  <td className="font-mono-tabular px-2 py-1.5 text-[var(--text-primary)] break-all">
                    {field.error ? (
                      <span className="text-[var(--status-error)]">
                        {field.error}
                      </span>
                    ) : (
                      <>
                        <div>{field.value}</div>
                        {field.raw_hex && (
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {field.raw_hex}
                          </div>
                        )}
                        {field.bit_details && field.bit_details.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {field.bit_details.map((detail, bIdx) => (
                              <span
                                key={bIdx}
                                className="rounded bg-[var(--accent-primary-soft)] px-1 py-0.5 text-[10px] text-[var(--text-link)]"
                              >
                                {detail}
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
        )}
      </div>
    </div>
  );
};

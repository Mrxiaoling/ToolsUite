import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useT } from '@/core/i18n';
import type { FrameChecksumMode } from '@/tools/serial/types';
import { validateCustomFrameConfig } from '../parsers/customFrame';
import {
  CUSTOM_FRAME_FIELD_TYPES,
  MAX_WAVEFORM_CHANNELS,
  type CustomFrameConfig,
  type CustomFrameFieldDef,
  type CustomFrameFieldType,
} from '../types';

interface CustomFrameModalProps {
  initialConfig: CustomFrameConfig;
  onApply: (config: CustomFrameConfig) => void;
  onClose: () => void;
}

const CHECKSUM_MODES: FrameChecksumMode[] = [
  'none',
  'crc16_modbus_le',
  'crc16_modbus_be',
  'crc16_ccitt_be',
  'crc32_le',
  'crc32_be',
  'checksum8',
  'xor8',
];

export function CustomFrameModal({
  initialConfig,
  onApply,
  onClose,
}: CustomFrameModalProps) {
  const t = useT();
  const [draft, setDraft] = useState<CustomFrameConfig>(() => ({
    ...initialConfig,
    fields: initialConfig.fields.map((f) => ({ ...f })),
  }));
  const [error, setError] = useState<string | null>(null);

  const updateField = (id: string, patch: Partial<CustomFrameFieldDef>) => {
    setDraft((prev) => ({
      ...prev,
      fields: prev.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    }));
  };

  const addField = () => {
    if (draft.fields.length >= MAX_WAVEFORM_CHANNELS) return;
    const idx = draft.fields.length;
    setDraft((prev) => ({
      ...prev,
      fields: [
        ...prev.fields,
        {
          id: `f-${Date.now()}-${idx}`,
          name: `ch${idx}`,
          offset: Math.min(prev.totalLength - 1, 2 + idx * 2),
          type: 'f32_le',
          scale: 1,
          bias: 0,
        },
      ],
    }));
  };

  const removeField = (id: string) => {
    setDraft((prev) => ({
      ...prev,
      fields: prev.fields.filter((f) => f.id !== id),
    }));
  };

  const handleSave = () => {
    const err = validateCustomFrameConfig(draft);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    onApply(draft);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--bg-modal-backdrop)' }}
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-lg border flex flex-col max-h-[85vh] overflow-hidden"
        style={{
          backgroundColor: 'var(--bg-panel)',
          borderColor: 'var(--border-default)',
          boxShadow: 'var(--shadow-lg)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between px-4 py-2.5 border-b"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-sidebar)' }}
        >
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            {t('waveform.customConfig')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-[var(--bg-hover)] cursor-pointer"
            style={{ color: 'var(--text-muted)' }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              <span>Header (Hex)</span>
              <input
                value={draft.headerHex}
                onChange={(e) => setDraft((p) => ({ ...p, headerHex: e.target.value }))}
                placeholder="AA 55"
                className="rounded border px-2 py-1 text-xs font-mono-tabular"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              <span>Total Length (B)</span>
              <input
                type="number"
                min={1}
                max={256}
                value={draft.totalLength}
                onChange={(e) =>
                  setDraft((p) => ({ ...p, totalLength: Number(e.target.value) || 1 }))
                }
                className="rounded border px-2 py-1 text-xs font-mono-tabular"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              <span>Checksum</span>
              <select
                value={draft.checksumMode}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    checksumMode: e.target.value as FrameChecksumMode,
                  }))
                }
                className="rounded border px-2 py-1 text-xs"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                {CHECKSUM_MODES.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
              <span>Skip Bytes</span>
              <input
                type="number"
                min={0}
                max={64}
                value={draft.checksumSkipBytes}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    checksumSkipBytes: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="rounded border px-2 py-1 text-xs font-mono-tabular"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Fields ({draft.fields.length}/{MAX_WAVEFORM_CHANNELS})
              </span>
              <button
                type="button"
                onClick={addField}
                disabled={draft.fields.length >= MAX_WAVEFORM_CHANNELS}
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] cursor-pointer disabled:opacity-40 hover:bg-[var(--bg-hover)]"
                style={{
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <Plus size={12} />
                <span>{t('common.add')}</span>
              </button>
            </div>

            <div className="rounded border overflow-hidden" style={{ borderColor: 'var(--border-default)' }}>
              <table className="w-full text-[11px]">
                <thead style={{ backgroundColor: 'var(--bg-surface)', color: 'var(--text-muted)' }}>
                  <tr>
                    <th className="px-2 py-1.5 text-left font-medium">Name</th>
                    <th className="px-2 py-1.5 text-left font-medium">Offset</th>
                    <th className="px-2 py-1.5 text-left font-medium">Type</th>
                    <th className="px-2 py-1.5 text-left font-medium">Scale</th>
                    <th className="px-2 py-1.5 text-left font-medium">Bias</th>
                    <th className="w-8" />
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                  {draft.fields.map((field) => (
                    <tr key={field.id}>
                      <td className="p-1.5">
                        <input
                          value={field.name}
                          onChange={(e) => updateField(field.id, { name: e.target.value })}
                          className="w-full rounded border px-1.5 py-0.5 text-[11px]"
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-primary)',
                          }}
                        />
                      </td>
                      <td className="p-1.5 w-16">
                        <input
                          type="number"
                          min={0}
                          max={255}
                          value={field.offset}
                          onChange={(e) =>
                            updateField(field.id, { offset: Number(e.target.value) || 0 })
                          }
                          className="w-full rounded border px-1.5 py-0.5 text-[11px] font-mono-tabular"
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-primary)',
                          }}
                        />
                      </td>
                      <td className="p-1.5 w-24">
                        <select
                          value={field.type}
                          onChange={(e) =>
                            updateField(field.id, {
                              type: e.target.value as CustomFrameFieldType,
                            })
                          }
                          className="w-full rounded border px-1 py-0.5 text-[11px] font-mono-tabular"
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-primary)',
                          }}
                        >
                          {CUSTOM_FRAME_FIELD_TYPES.map((ft) => (
                            <option key={ft} value={ft}>
                              {ft}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-1.5 w-20">
                        <input
                          type="number"
                          step="any"
                          value={field.scale}
                          onChange={(e) =>
                            updateField(field.id, { scale: Number(e.target.value) })
                          }
                          className="w-full rounded border px-1.5 py-0.5 text-[11px] font-mono-tabular"
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-primary)',
                          }}
                        />
                      </td>
                      <td className="p-1.5 w-20">
                        <input
                          type="number"
                          step="any"
                          value={field.bias}
                          onChange={(e) =>
                            updateField(field.id, { bias: Number(e.target.value) })
                          }
                          className="w-full rounded border px-1.5 py-0.5 text-[11px] font-mono-tabular"
                          style={{
                            backgroundColor: 'var(--bg-input)',
                            borderColor: 'var(--border-default)',
                            color: 'var(--text-primary)',
                          }}
                        />
                      </td>
                      <td className="p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => removeField(field.id)}
                          disabled={draft.fields.length <= 1}
                          className="p-0.5 rounded cursor-pointer disabled:opacity-30 hover:bg-[var(--bg-hover)]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {error && (
            <div
              className="rounded border px-3 py-1.5 text-xs"
              style={{
                backgroundColor: 'var(--status-error-bg)',
                borderColor: 'var(--status-error)',
                color: 'var(--status-error)',
              }}
            >
              {error}
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 px-4 py-2.5 border-t"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-sidebar)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="rounded border px-3 py-1 text-xs cursor-pointer hover:bg-[var(--bg-hover)]"
            style={{
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded px-3 py-1 text-xs font-medium cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
            }}
          >
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}

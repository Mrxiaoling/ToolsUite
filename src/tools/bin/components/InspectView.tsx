import React, { useEffect, useMemo, useState } from 'react';
import {
  Binary,
  Braces,
  Check,
  Copy,
  FileText,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import { binExtractStrings, binReadSlice, formatApiError } from '../api';
import { PAGE_SIZE, useBinToolkitStore } from '../store/binToolkitStore';
import { decodeBytes } from '../utils/dataDecoder';
import {
  formatBytes,
  formatHexAddr,
  formatHexByte,
  formatHexValue,
} from '../utils/format';
import { HexViewer } from './HexViewer';
import { StructTemplatePane } from './StructTemplatePane';

export interface InspectViewProps {
  sessionId: string;
  onExportCArray: () => void;
}

type InspectorTab = 'overview' | 'decoder' | 'struct' | 'strings';

export const InspectView: React.FC<InspectViewProps> = ({
  sessionId,
  onExportCArray,
}) => {
  const t = useT();
  const session = useBinToolkitStore((s) => s.sessions[sessionId]);
  const setSelection = useBinToolkitStore((s) => s.setSelection);
  const requestJump = useBinToolkitStore((s) => s.requestJump);
  const setStrings = useBinToolkitStore((s) => s.setStrings);

  const [tab, setTab] = useState<InspectorTab>('overview');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [endian, setEndian] = useState<'little' | 'big'>('little');
  const [decoderSlice, setDecoderSlice] = useState<Uint8Array>(new Uint8Array(0));
  const [bitXorMask, setBitXorMask] = useState<number>(0);

  // Strings tab state
  const [minStrLen, setMinStrLen] = useState(4);
  const [strLimit, setStrLimit] = useState(500);
  const [strFilter, setStrFilter] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [strError, setStrError] = useState<string | null>(null);

  const summary = session?.summary ?? null;
  const filePath = session?.filePath ?? null;
  const fillByte = session?.fillByte ?? 0xff;
  const pages = session?.pages ?? {};
  const selectionStart = session?.selectionStart ?? null;
  const selectionEnd = session?.selectionEnd ?? null;
  const strings = session?.strings ?? [];

  const selMin =
    selectionStart !== null && selectionEnd !== null
      ? Math.min(selectionStart, selectionEnd)
      : null;
  const selMax =
    selectionStart !== null && selectionEnd !== null
      ? Math.max(selectionStart, selectionEnd)
      : null;

  // Read selected bytes for Data Decoder (fallback to binReadSlice if uncached)
  useEffect(() => {
    if (!filePath || selMin === null || selMax === null) {
      setDecoderSlice(new Uint8Array(0));
      setBitXorMask(0);
      return;
    }

    const wantLen = Math.min(64, Math.max(selMax - selMin + 1, 8), Math.max(1, (summary?.size ?? 0) - selMin));
    const buf = new Uint8Array(wantLen);
    let complete = true;
    for (let i = 0; i < wantLen; i++) {
      const off = selMin + i;
      const page = pages[Math.floor(off / PAGE_SIZE)];
      const b = page?.[off % PAGE_SIZE];
      if (b === undefined) {
        complete = false;
        break;
      }
      buf[i] = b;
    }

    if (complete) {
      setDecoderSlice(buf);
      setBitXorMask(0);
      return;
    }

    let cancelled = false;
    void binReadSlice(filePath, selMin, wantLen, fillByte)
      .then((res) => {
        if (!cancelled) {
          setDecoderSlice(new Uint8Array(res.bytes));
          setBitXorMask(0);
        }
      })
      .catch(() => {
        if (!cancelled) setDecoderSlice(new Uint8Array(0));
      });
    return () => {
      cancelled = true;
    };
  }, [filePath, fillByte, pages, selMax, selMin, summary?.size]);

  const decoded = useMemo(
    () => decodeBytes(decoderSlice, endian),
    [decoderSlice, endian]
  );

  // Interactive 32-bit word with user bit toggles
  const baseWord32 = useMemo(() => {
    let w = 0;
    for (const bit of decoded.bits32) {
      if (bit.value) w = (w | (1 << bit.index)) >>> 0;
    }
    return w >>> 0;
  }, [decoded.bits32]);

  const activeWord32 = (baseWord32 ^ bitXorMask) >>> 0;

  const filteredStrings = useMemo(() => {
    const q = strFilter.trim().toLowerCase();
    if (!q) return strings;
    return strings.filter((s) => s.value.toLowerCase().includes(q));
  }, [strFilter, strings]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1200);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleExtractStrings = async () => {
    if (!filePath) return;
    setExtracting(true);
    setStrError(null);
    try {
      const result = await binExtractStrings(
        filePath,
        Math.max(1, minStrLen),
        Math.max(1, strLimit),
        fillByte
      );
      setStrings(sessionId, result);
    } catch (err) {
      setStrError(formatApiError(err));
    } finally {
      setExtracting(false);
    }
  };

  const jumpToRange = (offset: number, length: number) => {
    const end = length > 0 ? offset + length - 1 : offset;
    setSelection(sessionId, offset, end);
    requestJump(sessionId, offset);
  };

  const checksumRows = summary
    ? [
        { key: 'crc32', label: t('bin.overview.crc32'), val: formatHexValue(summary.checksums.crc32, 8) },
        { key: 'crc16_modbus', label: t('bin.overview.crc16Modbus'), val: formatHexValue(summary.checksums.crc16_modbus, 4) },
        { key: 'crc16_ccitt', label: t('bin.overview.crc16Ccitt'), val: formatHexValue(summary.checksums.crc16_ccitt_false, 4) },
        { key: 'sum8', label: t('bin.overview.checksum8'), val: formatHexValue(summary.checksums.checksum8, 2) },
        { key: 'sum16', label: t('bin.overview.checksum16'), val: formatHexValue(summary.checksums.checksum16, 4) },
        { key: 'sum32', label: t('bin.overview.checksum32'), val: formatHexValue(summary.checksums.checksum32, 8) },
        { key: 'md5', label: t('bin.overview.md5'), val: summary.checksums.md5 },
        { key: 'sha256', label: t('bin.overview.sha256'), val: summary.checksums.sha256 },
      ]
    : [];

  const ffRatio =
    summary && summary.size > 0
      ? (summary.stats.ff_count / summary.size) * 100
      : 0;
  const zeroRatio =
    summary && summary.size > 0
      ? (summary.stats.zero_count / summary.size) * 100
      : 0;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 overflow-hidden">
      {/* Left: Virtualized Hex Viewer */}
      <div className="min-w-0 flex-1 overflow-hidden">
        <HexViewer sessionId={sessionId} onExportCArray={onExportCArray} />
      </div>

      {/* Right: Tabbed Inspector Panel */}
      <aside className="flex h-full w-[380px] shrink-0 flex-col border-l border-[var(--border-default)] bg-[var(--bg-panel)] xl:w-[440px]">
        {/* Inspector Tabs */}
        <div className="flex shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {(
            [
              { id: 'overview', icon: Info, label: t('bin.inspect.tabOverview') },
              { id: 'decoder', icon: Binary, label: t('bin.inspect.tabDecoder') },
              { id: 'struct', icon: Braces, label: t('bin.inspect.tabStruct') },
              { id: 'strings', icon: FileText, label: t('bin.inspect.tabStrings') },
            ] as const
          ).map(({ id, icon: Icon, label }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex flex-1 items-center justify-center gap-1 border-b-2 px-2 py-2 text-[11px] font-medium transition-colors ${
                  active
                    ? 'border-[var(--accent-primary)] bg-[var(--bg-panel)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Content */}
        <div className="min-h-0 flex-1 overflow-hidden">
          {tab === 'overview' && (
            <div className="flex h-full flex-col gap-3 overflow-auto p-3 text-xs">
              {!summary ? (
                <div className="flex h-full items-center justify-center text-center text-xs text-[var(--text-muted)]">
                  {t('bin.empty.hint')}
                </div>
              ) : (
                <>
                  {/* File Info Card */}
                  <section className="rounded border border-[var(--border-subtle)] bg-[var(--card-bg)] p-2.5">
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      {t('bin.overview.fileInfo')}
                    </h3>
                    <div className="grid grid-cols-[96px_1fr] gap-y-1 text-[11px]">
                      <span className="text-[var(--text-muted)]">{t('bin.overview.fileName')}</span>
                      <span className="truncate font-medium text-[var(--text-primary)]">{summary.file_name}</span>

                      <span className="text-[var(--text-muted)]">{t('bin.overview.fileSize')}</span>
                      <span className="font-mono-tabular text-[var(--text-primary)]">
                        {formatBytes(summary.size)} ({summary.size.toLocaleString()} B)
                      </span>

                      <span className="text-[var(--text-muted)]">{t('bin.overview.sourceFormat')}</span>
                      <span>
                        <span className="inline-block rounded bg-[var(--accent-primary-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-link)]">
                          {summary.source_format === 'ihex'
                            ? t('bin.format.ihex')
                            : t('bin.format.bin')}
                        </span>
                      </span>

                      {summary.ihex_base_address !== null && (
                        <>
                          <span className="text-[var(--text-muted)]">{t('bin.overview.ihexBase')}</span>
                          <span className="font-mono-tabular text-[var(--text-primary)]">
                            {formatHexAddr(summary.ihex_base_address)}
                          </span>
                        </>
                      )}

                      <span className="text-[var(--text-muted)]">{t('bin.overview.filePath')}</span>
                      <div className="flex min-w-0 items-center gap-1">
                        <span
                          title={summary.path}
                          className="truncate font-mono-tabular text-[10px] text-[var(--text-secondary)]"
                        >
                          {summary.path}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy('path', summary.path)}
                          className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          {copiedKey === 'path' ? (
                            <Check className="h-3 w-3 text-[var(--status-connected)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </div>
                    </div>
                  </section>

                  {/* Checksums & Hashes Card */}
                  <section className="rounded border border-[var(--border-subtle)] bg-[var(--card-bg)] p-2.5">
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      {t('bin.overview.checksums')}
                    </h3>
                    <div className="flex flex-col divide-y divide-[var(--border-subtle)]">
                      {checksumRows.map((row) => (
                        <div
                          key={row.key}
                          className="flex items-center justify-between gap-2 py-1 text-[11px]"
                        >
                          <span className="shrink-0 text-[var(--text-muted)]">
                            {row.label}
                          </span>
                          <div className="flex min-w-0 items-center gap-1">
                            <span
                              title={row.val}
                              className="truncate font-mono-tabular text-[var(--text-primary)]"
                            >
                              {row.val}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleCopy(row.key, row.val)}
                              className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                              title={t('common.copy')}
                            >
                              {copiedKey === row.key ? (
                                <Check className="h-3 w-3 text-[var(--status-connected)]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Byte Statistics & 64-Bucket Density Bar */}
                  <section className="rounded border border-[var(--border-subtle)] bg-[var(--card-bg)] p-2.5">
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      {t('bin.overview.byteStats')}
                    </h3>
                    <div className="grid grid-cols-3 gap-2 text-center">
                      <div className="rounded bg-[var(--bg-surface)] p-1.5">
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t('bin.overview.ffRatio')}
                        </div>
                        <div className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                          {ffRatio.toFixed(1)}%
                        </div>
                      </div>
                      <div className="rounded bg-[var(--bg-surface)] p-1.5">
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t('bin.overview.zeroRatio')}
                        </div>
                        <div className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                          {zeroRatio.toFixed(1)}%
                        </div>
                      </div>
                      <div className="rounded bg-[var(--bg-surface)] p-1.5">
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {t('bin.overview.entropy')}
                        </div>
                        <div className="font-mono-tabular text-xs font-semibold text-[var(--text-primary)]">
                          {summary.stats.entropy.toFixed(2)}
                          <span className="ml-0.5 text-[9px] font-normal text-[var(--text-muted)]">
                            /8
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5">
                      <div className="mb-1 text-[10px] text-[var(--text-muted)]">
                        {t('bin.overview.densityMap')}
                      </div>
                      <div className="flex h-10 items-end gap-[1px] overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)] p-0.5">
                        {summary.stats.density_buckets.map((pct, i) => {
                          const clamped = Math.max(0, Math.min(100, pct));
                          const bucketStart = Math.floor(
                            (summary.size * i) /
                              Math.max(1, summary.stats.density_buckets.length)
                          );
                          return (
                            <button
                              key={i}
                              type="button"
                              onClick={() => requestJump(sessionId, bucketStart)}
                              title={`#${i} @ ${formatHexAddr(bucketStart, 6)}: ${clamped}%`}
                              className="flex h-full flex-1 items-end bg-transparent hover:bg-[var(--bg-hover)]"
                            >
                              <div
                                className="w-full rounded-t-[1px] transition-all"
                                style={{
                                  height: `${Math.max(clamped > 0 ? 8 : 0, clamped)}%`,
                                  backgroundColor:
                                    clamped > 0
                                      ? `color-mix(in srgb, var(--accent-primary) ${Math.max(
                                          25,
                                          clamped
                                        )}%, var(--bg-surface))`
                                      : 'transparent',
                                }}
                              />
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-1 text-[10px] text-[var(--text-muted)]">
                        {t('bin.overview.densityHint')}
                      </div>
                    </div>
                  </section>

                  {/* Auto-detected Firmware Headers */}
                  <section className="rounded border border-[var(--border-subtle)] bg-[var(--card-bg)] p-2.5">
                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                      {t('bin.overview.detectedHeaders')}
                    </h3>
                    {summary.detected_headers.length === 0 ? (
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {t('bin.overview.noHeaders')}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {summary.detected_headers.map((hdr, hIdx) => (
                          <div
                            key={`${hdr.kind}-${hIdx}`}
                            className="overflow-hidden rounded border border-[var(--border-default)] bg-[var(--bg-surface)]"
                          >
                            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1">
                              <span className="truncate text-[11px] font-semibold text-[var(--text-primary)]">
                                {hdr.title}
                              </span>
                              <span className="shrink-0 rounded bg-[var(--status-connected-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-connected)]">
                                {t('bin.overview.confidence', {
                                  level: hdr.confidence,
                                })}
                              </span>
                            </div>
                            <div className="divide-y divide-[var(--border-subtle)]">
                              {hdr.fields.map((f, fIdx) => (
                                <button
                                  key={`${f.name}-${fIdx}`}
                                  type="button"
                                  onClick={() => jumpToRange(f.offset, f.length)}
                                  title={t('bin.overview.clickToJump')}
                                  className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left text-[11px] transition-colors hover:bg-[var(--bg-hover)]"
                                >
                                  <span className="text-[var(--text-secondary)]">
                                    {f.name}
                                  </span>
                                  <span className="font-mono-tabular truncate text-[var(--text-primary)]">
                                    {f.value}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          )}

          {tab === 'decoder' && (
            <div className="flex h-full flex-col gap-3 overflow-auto p-3 text-xs">
              {selMin === null || selMax === null || decoderSlice.length === 0 ? (
                <div className="flex h-full items-center justify-center p-4 text-center text-xs text-[var(--text-muted)]">
                  {t('bin.decoder.noSelection')}
                </div>
              ) : (
                <>
                  {/* Endianness Toggle & Selection Meta */}
                  <div className="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                    <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                      {t('bin.decoder.selectedOffset', {
                        offset: formatHexAddr(selMin, 8),
                      })}
                    </span>
                    <div className="flex overflow-hidden rounded border border-[var(--border-default)] bg-[var(--bg-input)]">
                      <button
                        type="button"
                        onClick={() => setEndian('little')}
                        className={`px-2 py-0.5 text-[11px] font-medium ${
                          endian === 'little'
                            ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {t('bin.decoder.littleEndian')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEndian('big')}
                        className={`px-2 py-0.5 text-[11px] font-medium ${
                          endian === 'big'
                            ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        {t('bin.decoder.bigEndian')}
                      </button>
                    </div>
                  </div>

                  {/* Leading Hex Bytes Preview */}
                  <div className="font-mono-tabular rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] break-all">
                    {Array.from(decoderSlice.subarray(0, 16))
                      .map((b) => formatHexByte(b))
                      .join(' ')}
                  </div>

                  {/* Numeric Table */}
                  <div className="overflow-hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)]">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead className="border-b border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                        <tr>
                          <th className="px-2.5 py-1 font-medium">{t('bin.decoder.type')}</th>
                          <th className="px-2.5 py-1 font-medium">{t('bin.decoder.value')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)] font-mono-tabular">
                        {(
                          [
                            ['u8', decoded.u8 !== null ? `${decoded.u8} (${formatHexValue(decoded.u8, 2)})` : null],
                            ['i8', decoded.i8 !== null ? String(decoded.i8) : null],
                            ['u16', decoded.u16 !== null ? `${decoded.u16} (${formatHexValue(decoded.u16, 4)})` : null],
                            ['i16', decoded.i16 !== null ? String(decoded.i16) : null],
                            ['u32', decoded.u32 !== null ? `${decoded.u32} (${formatHexValue(decoded.u32, 8)})` : null],
                            ['i32', decoded.i32 !== null ? String(decoded.i32) : null],
                            ['u64', decoded.u64 !== null ? `${decoded.u64.toString()} (0x${decoded.u64.toString(16).toUpperCase().padStart(16, '0')})` : null],
                            ['i64', decoded.i64 !== null ? decoded.i64.toString() : null],
                            ['f32', decoded.f32 !== null ? String(decoded.f32) : null],
                            ['f64', decoded.f64 !== null ? String(decoded.f64) : null],
                            ['ASCII', decoded.ascii || null],
                            ['UTF-8', decoded.utf8 || null],
                          ] as const
                        ).map(([label, val]) => (
                          <tr key={label}>
                            <td className="w-16 px-2.5 py-1 text-[var(--text-muted)]">
                              {label}
                            </td>
                            <td className="px-2.5 py-1 text-[var(--text-primary)] break-all">
                              {val !== null ? (
                                val
                              ) : (
                                <span className="text-[var(--text-disabled)]">
                                  {t('bin.decoder.needMoreBytes')}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Interactive 32-Bit Bitfield Grid */}
                  <section className="rounded border border-[var(--border-subtle)] bg-[var(--card-bg)] p-2.5">
                    <div className="mb-2 flex items-center justify-between">
                      <div>
                        <h3 className="text-[11px] font-semibold text-[var(--text-primary)]">
                          {t('bin.decoder.bitfield')}
                        </h3>
                        <span className="text-[10px] text-[var(--text-muted)]">
                          {t('bin.decoder.bitfieldHint')}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-tabular text-[11px] text-[var(--text-link)]">
                          {formatHexValue(activeWord32, 8)}
                        </span>
                        {bitXorMask !== 0 && (
                          <button
                            type="button"
                            onClick={() => setBitXorMask(0)}
                            title={t('common.reset')}
                            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          >
                            <RotateCcw className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-8 gap-1">
                      {decoded.bits32.map((bit) => {
                        const toggled = ((bitXorMask >>> bit.index) & 1) === 1;
                        const val = (toggled ? 1 - bit.value : bit.value) as 0 | 1;
                        return (
                          <button
                            key={bit.index}
                            type="button"
                            onClick={() =>
                              setBitXorMask(
                                (prev) => (prev ^ (1 << bit.index)) >>> 0
                              )
                            }
                            className={`flex flex-col items-center rounded border py-1 text-[10px] transition-colors ${
                              val === 1
                                ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-link)]'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                            } ${toggled ? 'ring-1 ring-[var(--status-connecting)]' : ''}`}
                          >
                            <span className="text-[9px] opacity-75">
                              {bit.index}
                            </span>
                            <span className="font-mono-tabular text-xs font-semibold">
                              {val}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </>
              )}
            </div>
          )}

          {tab === 'struct' && <StructTemplatePane sessionId={sessionId} />}

          {tab === 'strings' && (
            <div className="flex h-full flex-col gap-2 overflow-hidden p-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                <label className="text-[11px] text-[var(--text-muted)]">
                  {t('bin.strings.minLen')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={64}
                  value={minStrLen}
                  onChange={(e) => setMinStrLen(Number(e.target.value) || 4)}
                  className="font-mono-tabular h-7 w-14 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-xs text-[var(--text-primary)]"
                />
                <label className="text-[11px] text-[var(--text-muted)]">
                  {t('bin.strings.limit')}
                </label>
                <input
                  type="number"
                  min={10}
                  max={5000}
                  value={strLimit}
                  onChange={(e) => setStrLimit(Number(e.target.value) || 500)}
                  className="font-mono-tabular h-7 w-16 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  disabled={!filePath || extracting}
                  onClick={() => void handleExtractStrings()}
                  className="ml-auto inline-flex h-7 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
                >
                  {extracting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {extracting
                      ? t('bin.strings.extracting')
                      : t('bin.strings.extract')}
                  </span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={strFilter}
                    onChange={(e) => setStrFilter(e.target.value)}
                    placeholder={t('bin.strings.filterPlaceholder')}
                    className="h-7 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] pl-7 pr-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </div>
                <span className="shrink-0 text-[11px] text-[var(--text-muted)]">
                  {t('bin.strings.count', { count: filteredStrings.length })}
                </span>
              </div>

              {strError && (
                <div className="rounded bg-[var(--status-error-bg)] px-2 py-1 text-[11px] text-[var(--status-error)]">
                  {strError}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)]">
                {strings.length === 0 ? (
                  <div className="flex h-full items-center justify-center p-4 text-center text-xs text-[var(--text-muted)]">
                    {t('bin.strings.empty')}
                  </div>
                ) : filteredStrings.length === 0 ? (
                  <div className="flex h-full items-center justify-center p-4 text-center text-xs text-[var(--text-muted)]">
                    {t('bin.strings.noMatch')}
                  </div>
                ) : (
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 border-b border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                      <tr>
                        <th className="w-24 px-2 py-1 font-medium">{t('bin.offset')}</th>
                        <th className="w-12 px-2 py-1 font-medium">{t('bin.length')}</th>
                        <th className="px-2 py-1 font-medium">String</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)] font-mono-tabular">
                      {filteredStrings.map((item, idx) => (
                        <tr
                          key={`${item.offset}-${idx}`}
                          onClick={() => jumpToRange(item.offset, item.length)}
                          className="cursor-pointer hover:bg-[var(--bg-hover)]"
                        >
                          <td className="px-2 py-1 text-[var(--text-muted)]">
                            {formatHexAddr(item.offset, 6)}
                          </td>
                          <td className="px-2 py-1 text-[var(--text-muted)]">
                            {item.length}
                          </td>
                          <td className="px-2 py-1 text-[var(--text-primary)] break-all">
                            {item.value}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};

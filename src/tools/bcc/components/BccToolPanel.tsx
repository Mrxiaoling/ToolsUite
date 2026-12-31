import React, { useCallback, useMemo, useRef, useState } from "react";
import { AlertCircle, Check, Copy, Sparkles, Trash2 } from "lucide-react";
import { useI18nStore } from "@/core/i18n";
import {
  computeBcc,
  computeLrc,
  formatAppendedHexFrame,
  formatChecksumHex0x,
  formatChecksumResult,
  parseChecksumInput,
  type BccAlgorithm,
  type ChecksumInputMode,
  type LrcAlgorithm,
} from "../logic";

export interface BccToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

function localizeBccError(err: string | undefined, isZh: boolean): string {
  if (!err) return "";
  if (isZh) return err;
  const map: Record<string, string> = {
    "请输入待校验数据": "Please enter data to compute checksum.",
    "ASCII 模式仅支持 0x00 到 0x7F 的字符": "ASCII mode only supports characters in 0x00–0x7F.",
    "Hex 模式仅支持十六进制字符和空白分隔": "Hex mode only supports hexadecimal characters and whitespace.",
    "Hex 数据长度必须为偶数": "Hex input must have an even number of characters.",
  };
  return map[err] ?? err;
}

export const BccToolPanel: React.FC<BccToolPanelProps> = ({
  sessionId,
  isActive,
  onTitleChange: _onTitleChange,
}) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const tr = useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

  const [inputMode, setInputMode] = useState<ChecksumInputMode>("hex");
  const [inputValue, setInputValue] = useState<string>("31 32 33 34");
  const [bccAlgorithm, setBccAlgorithm] = useState<BccAlgorithm>("xor");
  const [lrcAlgorithm, setLrcAlgorithm] = useState<LrcAlgorithm>("twosComplement");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const triggerCopy = useCallback(async (key: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey(null);
      }, 1500);
    } catch {
      // Ignore clipboard failure
    }
  }, []);

  const bccOptions: Array<{ value: BccAlgorithm; label: string }> = useMemo(
    () => [
      { value: "xor", label: tr("逐字节异或 (XOR)", "Byte-wise XOR") },
      { value: "sum", label: tr("逐字节求和 (SUM)", "Byte-wise Sum (mod 256)") },
      { value: "sumInvert", label: tr("求和取反 (~SUM)", "One's Complement (~SUM)") },
    ],
    [tr],
  );

  const lrcOptions: Array<{ value: LrcAlgorithm; label: string }> = useMemo(
    () => [
      { value: "twosComplement", label: tr("求和取二补 (-SUM)", "Two's Complement (-SUM)") },
      { value: "xor", label: tr("逐字节异或 (XOR)", "Byte-wise XOR") },
      { value: "sumInvert", label: tr("求和取反 (~SUM)", "One's Complement (~SUM)") },
    ],
    [tr],
  );

  const parsed = useMemo(() => {
    if (!inputValue.trim()) {
      return { bytes: null as Uint8Array | null, error: "" };
    }
    const res = parseChecksumInput(inputValue, inputMode);
    if (!res.ok || !res.data) {
      return { bytes: null as Uint8Array | null, error: localizeBccError(res.error, isZh) };
    }
    return { bytes: res.data, error: "" };
  }, [inputMode, inputValue, isZh]);

  const bccValue = useMemo(
    () => (parsed.bytes ? computeBcc(parsed.bytes, bccAlgorithm) : null),
    [bccAlgorithm, parsed.bytes],
  );
  const lrcValue = useMemo(
    () => (parsed.bytes ? computeLrc(parsed.bytes, lrcAlgorithm) : null),
    [lrcAlgorithm, parsed.bytes],
  );

  const cards = useMemo(() => {
    const bccLabel = bccOptions.find((o) => o.value === bccAlgorithm)?.label ?? "";
    const lrcLabel = lrcOptions.find((o) => o.value === lrcAlgorithm)?.label ?? "";

    return [
      {
        id: "bcc",
        title: tr("BCC 校验结果", "BCC Checksum"),
        subtitle: bccLabel,
        value: bccValue,
        formatted: bccValue !== null ? formatChecksumResult(bccValue) : null,
        hex0x: bccValue !== null ? formatChecksumHex0x(bccValue) : "",
        append:
          parsed.bytes && bccValue !== null
            ? formatAppendedHexFrame(parsed.bytes, bccValue)
            : null,
      },
      {
        id: "lrc",
        title: tr("LRC 校验结果", "LRC Checksum"),
        subtitle: lrcLabel,
        value: lrcValue,
        formatted: lrcValue !== null ? formatChecksumResult(lrcValue) : null,
        hex0x: lrcValue !== null ? formatChecksumHex0x(lrcValue) : "",
        append:
          parsed.bytes && lrcValue !== null
            ? formatAppendedHexFrame(parsed.bytes, lrcValue)
            : null,
      },
    ];
  }, [bccAlgorithm, bccOptions, bccValue, lrcAlgorithm, lrcOptions, lrcValue, parsed.bytes, tr]);

  const quickSummary = useMemo(() => {
    if (!parsed.bytes) return null;
    const xorVal = computeBcc(parsed.bytes, "xor");
    const sumVal = computeBcc(parsed.bytes, "sum");
    const invVal = computeBcc(parsed.bytes, "sumInvert");
    const lrc2Val = computeLrc(parsed.bytes, "twosComplement");
    return [
      { id: "xor", label: "BCC (XOR)", value: formatChecksumHex0x(xorVal), raw: formatChecksumResult(xorVal).hex },
      { id: "lrc2", label: "LRC (2's Comp)", value: formatChecksumHex0x(lrc2Val), raw: formatChecksumResult(lrc2Val).hex },
      { id: "sum", label: "SUM8", value: formatChecksumHex0x(sumVal), raw: formatChecksumResult(sumVal).hex },
      { id: "inv", label: "~SUM8", value: formatChecksumHex0x(invVal), raw: formatChecksumResult(invVal).hex },
    ];
  }, [parsed.bytes]);

  const handleInsertSample = useCallback(() => {
    setInputValue(inputMode === "hex" ? "31 32 33 34" : "1234");
  }, [inputMode]);

  const handleSwitchMode = useCallback((nextMode: ChecksumInputMode) => {
    setInputMode(nextMode);
  }, []);

  return (
    <div
      data-session-id={sessionId}
      data-active={isActive}
      className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]"
    >
      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Input Mode Switcher */}
          <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            {(
              [
                { id: "hex", label: "HEX" },
                { id: "ascii", label: "ASCII" },
              ] as const
            ).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => handleSwitchMode(id)}
                className={`h-7 rounded px-3 text-xs font-medium transition-colors ${
                  inputMode === id
                    ? "bg-[var(--accent-primary)] text-[var(--text-inverse)] shadow-sm"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <span className="font-mono-tabular inline-flex h-6 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)]">
            {parsed.bytes
              ? `${parsed.bytes.length} ${tr("字节", "bytes")}`
              : tr("0 字节", "0 bytes")}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleInsertSample}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
            <span>{tr("示例", "Sample")}</span>
          </button>
          <button
            type="button"
            onClick={() => setInputValue("")}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{tr("清空", "Clear")}</span>
          </button>
        </div>
      </header>

      {/* Error Banner */}
      {parsed.error && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-xs text-[var(--status-error)]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{parsed.error}</span>
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mx-auto flex max-w-6xl flex-col gap-3">
          {/* Input & Algorithm Bar */}
          <section className="flex flex-col gap-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <label htmlFor={`${sessionId}-bcc-input`}>
                  {inputMode === "hex"
                    ? tr("待校验 HEX 数据（空格可选，如 31 32 33 34）", "HEX payload (spaces optional, e.g. 31 32 33 34)")
                    : tr("待校验 ASCII 字符串（0x00–0x7F，如 1234）", "ASCII payload (0x00–0x7F, e.g. 1234)")}
                </label>
                <span>{tr("实时计算", "Instant calculation")}</span>
              </div>
              <textarea
                id={`${sessionId}-bcc-input`}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                rows={4}
                spellCheck={false}
                placeholder={inputMode === "hex" ? "31 32 33 34" : "1234"}
                className="font-mono-tabular w-full resize-y rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`${sessionId}-bcc-algo`}
                  className="text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {tr("BCC 算法", "BCC Algorithm")}
                </label>
                <select
                  id={`${sessionId}-bcc-algo`}
                  value={bccAlgorithm}
                  onChange={(e) => setBccAlgorithm(e.target.value as BccAlgorithm)}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                >
                  {bccOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`${sessionId}-lrc-algo`}
                  className="text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {tr("LRC 算法", "LRC Algorithm")}
                </label>
                <select
                  id={`${sessionId}-lrc-algo`}
                  value={lrcAlgorithm}
                  onChange={(e) => setLrcAlgorithm(e.target.value as LrcAlgorithm)}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                >
                  {lrcOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* All Variants Quick Strip */}
          {quickSummary && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {quickSummary.map((item) => {
                const key = `strip-${item.id}`;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void triggerCopy(key, item.raw)}
                    className="flex items-center justify-between rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 text-left transition-colors hover:bg-[var(--bg-hover)]"
                  >
                    <div>
                      <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                        {item.label}
                      </div>
                      <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                        {item.value}
                      </div>
                    </div>
                    {copiedKey === key ? (
                      <Check className="h-3.5 w-3.5 text-[var(--status-connected)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {/* Side-by-Side BCC & LRC Result Cards */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {cards.map((card) => {
              const rows = [
                { key: `${card.id}-hex`, label: "HEX", value: card.formatted?.hex ?? "" },
                { key: `${card.id}-0x`, label: "0x HEX", value: card.hex0x },
                { key: `${card.id}-dec`, label: "DEC", value: card.formatted?.dec ?? "" },
                { key: `${card.id}-oct`, label: "OCT", value: card.formatted?.oct ?? "" },
                { key: `${card.id}-bin`, label: "BIN", value: card.formatted?.bin ?? "" },
              ];

              return (
                <article
                  key={card.id}
                  className="flex flex-col gap-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3"
                >
                  <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                    <div>
                      <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                        {card.title}
                      </h3>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {card.subtitle}
                      </p>
                    </div>
                    <span className="font-mono-tabular rounded border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-2.5 py-1 text-sm font-bold text-[var(--text-link)]">
                      {card.hex0x || "--"}
                    </span>
                  </div>

                  {/* Output Rows */}
                  <div className="flex flex-col gap-1.5">
                    {rows.map((row) => (
                      <div
                        key={row.key}
                        className="flex items-center gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                      >
                        <span className="w-16 shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                          {row.label}
                        </span>
                        <span className="font-mono-tabular min-w-0 flex-1 truncate text-xs font-semibold text-[var(--text-primary)]">
                          {row.value || "--"}
                        </span>
                        <button
                          type="button"
                          disabled={!row.value}
                          onClick={() => void triggerCopy(row.key, row.value)}
                          className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          {copiedKey === row.key ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--status-connected)]" />
                              <span className="text-[var(--status-connected)]">
                                {tr("已复制", "Copied")}
                              </span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>{tr("复制", "Copy")}</span>
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Append Frame Preview */}
                  <div className="flex flex-col gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                        {tr("追加校验帧预览", "Appended Frame Preview")}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={!card.append}
                          onClick={() =>
                            card.append &&
                            void triggerCopy(`${card.id}-append-spaced`, card.append.fullHexSpaced)
                          }
                          className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          {copiedKey === `${card.id}-append-spaced` ? (
                            <Check className="h-3 w-3 text-[var(--status-connected)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{tr("复制完整帧", "Copy Frame")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={!card.append}
                          onClick={() =>
                            card.append &&
                            void triggerCopy(`${card.id}-append-compact`, card.append.fullHexCompact)
                          }
                          className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          {copiedKey === `${card.id}-append-compact` ? (
                            <Check className="h-3 w-3 text-[var(--status-connected)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{tr("紧凑", "Compact")}</span>
                        </button>
                      </div>
                    </div>

                    <div className="font-mono-tabular break-all text-xs leading-relaxed">
                      {card.append ? (
                        <>
                          <span className="text-[var(--text-secondary)]">
                            {card.append.payloadHex}
                          </span>{" "}
                          <span className="rounded border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-1 py-0.5 font-bold text-[var(--text-link)]">
                            {card.append.checksumHex}
                          </span>
                        </>
                      ) : (
                        <span className="text-[var(--text-muted)]">--</span>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

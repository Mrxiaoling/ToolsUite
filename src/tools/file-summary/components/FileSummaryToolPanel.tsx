import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  FolderOpen,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { useI18nStore } from "@/core/i18n";
import {
  computeSummary,
  parseSummaryInput,
  readBinaryInput,
  summaryAlgorithms,
  verifyExpectedDigest,
  type SummaryAlgorithm,
  type SummaryInputMode,
  type SummaryResult,
} from "../logic";

export interface FileSummaryToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type SourceMode = "input" | "file";

const PREVIEW_BYTE_COUNT = 48;

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function localizeSummaryError(err: string | undefined, isZh: boolean): string {
  if (!err) return "";
  if (!isZh) return err;
  const map: Record<string, string> = {
    "Please provide data to summarize.": "请输入待计算摘要的数据",
    "Base64 input is not valid.": "Base64 输入格式无效",
    "Hex input only supports hexadecimal characters and separators.":
      "HEX 输入仅支持十六进制字符和常见分隔符",
    "Hex input must contain an even number of characters.": "HEX 输入长度必须为偶数",
    "Failed to read binary input.": "读取文件字节失败",
    "Current environment does not support Base64 decoding.": "当前环境不支持 Base64 解码",
  };
  return map[err] ?? err;
}

export const FileSummaryToolPanel: React.FC<FileSummaryToolPanelProps> = ({
  sessionId,
  isActive,
  onTitleChange,
}) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const tr = useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

  const [sourceMode, setSourceMode] = useState<SourceMode>("input");
  const [inputMode, setInputMode] = useState<SummaryInputMode>("string");
  const [inputValue, setInputValue] = useState<string>("123456789");
  const [uppercaseHex, setUppercaseHex] = useState<boolean>(true);
  const [selectedAlgorithms, setSelectedAlgorithms] = useState<SummaryAlgorithm[]>(() =>
    summaryAlgorithms.map((item) => item.id),
  );

  const [fileName, setFileName] = useState<string>("");
  const [fileBytes, setFileBytes] = useState<Uint8Array | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [fileError, setFileError] = useState<string>("");

  const [expectedHash, setExpectedHash] = useState<string>("");
  const [results, setResults] = useState<SummaryResult[]>([]);
  const [computeError, setComputeError] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const requestSeqRef = useRef<number>(0);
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

  const toggleAlgorithm = useCallback((algo: SummaryAlgorithm) => {
    setSelectedAlgorithms((prev) => {
      if (prev.includes(algo)) {
        if (prev.length === 1) return prev;
        return prev.filter((item) => item !== algo);
      }
      return summaryAlgorithms
        .map((a) => a.id)
        .filter((id) => prev.includes(id) || id === algo);
    });
  }, []);

  const handleLoadFile = useCallback(
    async (file: File) => {
      const readResult = await readBinaryInput(file);
      if (!readResult.ok || !readResult.data) {
        setFileError(localizeSummaryError(readResult.error, isZh));
        setFileBytes(null);
        setFileName("");
        return;
      }
      setFileError("");
      setFileBytes(readResult.data);
      setFileName(file.name);
      onTitleChange?.(`${tr("摘要", "Hash")} · ${file.name}`);
    },
    [isZh, onTitleChange, tr],
  );

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      if (file) {
        void handleLoadFile(file);
      }
    },
    [handleLoadFile],
  );

  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setIsDragging(false);
      const file = event.dataTransfer.files?.[0];
      if (file) {
        void handleLoadFile(file);
      }
    },
    [handleLoadFile],
  );

  const parsedSource = useMemo(() => {
    if (sourceMode === "file") {
      if (!fileBytes) {
        return { bytes: null as Uint8Array | null, error: fileError };
      }
      return { bytes: fileBytes, error: "" };
    }
    if (!inputValue.length) {
      return { bytes: null as Uint8Array | null, error: "" };
    }
    const res = parseSummaryInput(inputValue, inputMode);
    if (!res.ok || !res.data) {
      return { bytes: null as Uint8Array | null, error: localizeSummaryError(res.error, isZh) };
    }
    return { bytes: res.data, error: "" };
  }, [fileBytes, fileError, inputMode, inputValue, isZh, sourceMode]);

  useEffect(() => {
    const seq = ++requestSeqRef.current;
    const bytes = parsedSource.bytes;

    if (!bytes || selectedAlgorithms.length === 0) {
      setResults([]);
      setComputeError("");
      return;
    }

    let cancelled = false;
    void (async () => {
      const computed = await Promise.all(
        selectedAlgorithms.map((algo) => computeSummary(bytes, algo)),
      );
      if (cancelled || seq !== requestSeqRef.current) return;

      const failed = computed.find((item) => !item.ok);
      if (failed) {
        setComputeError(localizeSummaryError(failed.error, isZh));
        setResults([]);
        return;
      }

      setComputeError("");
      setResults(
        computed
          .map((item) => item.data)
          .filter((item): item is SummaryResult => Boolean(item)),
      );
    })();

    return () => {
      cancelled = true;
    };
  }, [isZh, parsedSource.bytes, selectedAlgorithms]);

  const verification = useMemo(
    () => verifyExpectedDigest(expectedHash, results),
    [expectedHash, results],
  );

  const filePreviewHex = useMemo(() => {
    if (!fileBytes || fileBytes.length === 0) return "";
    const head = Array.from(fileBytes.slice(0, PREVIEW_BYTE_COUNT), (b) =>
      b.toString(16).toUpperCase().padStart(2, "0"),
    ).join(" ");
    return fileBytes.length > PREVIEW_BYTE_COUNT ? `${head} ...` : head;
  }, [fileBytes]);

  const handleInsertSample = useCallback(() => {
    setSourceMode("input");
    if (inputMode === "hex") {
      setInputValue("31 32 33 34 35 36 37 38 39");
    } else if (inputMode === "base64") {
      setInputValue("MTIzNDU2Nzg5");
    } else {
      setInputValue("123456789");
    }
  }, [inputMode]);

  const handleClear = useCallback(() => {
    if (sourceMode === "input") {
      setInputValue("");
    } else {
      setFileBytes(null);
      setFileName("");
      setFileError("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      onTitleChange?.(tr("文件摘要", "File Digest"));
    }
    setExpectedHash("");
  }, [onTitleChange, sourceMode, tr]);

  const handleCopyAll = useCallback(() => {
    if (results.length === 0) return;
    const text = results
      .map((item) => {
        const label =
          summaryAlgorithms.find((a) => a.id === item.algorithm)?.label ?? item.algorithm;
        const hex = uppercaseHex ? item.hex : item.hex.toLowerCase();
        return `${label}: ${hex}`;
      })
      .join("\n");
    void triggerCopy("copy-all", text);
  }, [results, triggerCopy, uppercaseHex]);

  const activeError = parsedSource.error || computeError;

  const inputPlaceholder =
    inputMode === "hex"
      ? tr("输入 HEX 内容，例如：31 32 33 34 35 36 37 38 39", "Enter HEX bytes, e.g. 31 32 33 34 35 36 37 38 39")
      : inputMode === "base64"
        ? tr("输入 Base64 内容，例如：MTIzNDU2Nzg5", "Enter Base64 payload, e.g. MTIzNDU2Nzg5")
        : tr("输入需要计算摘要的文本内容，例如：123456789", "Enter text to hash, e.g. 123456789");

  return (
    <div
      data-session-id={sessionId}
      data-active={isActive}
      className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]"
    >
      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Source Switch */}
          <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            {(
              [
                { id: "input", icon: FileCode2, label: tr("文本输入", "Text Input") },
                { id: "file", icon: FolderOpen, label: tr("本地文件", "Local File") },
              ] as const
            ).map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => setSourceMode(id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-xs font-medium transition-colors ${
                  sourceMode === id
                    ? "bg-[var(--accent-primary)] text-[var(--text-inverse)] shadow-sm"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {sourceMode === "input" && (
            <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              {(
                [
                  { id: "string", label: tr("字符串", "String") },
                  { id: "hex", label: "HEX" },
                  { id: "base64", label: "Base64" },
                ] as const
              ).map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setInputMode(id)}
                  className={`h-7 rounded px-2 text-xs font-medium transition-colors ${
                    inputMode === id
                      ? "bg-[var(--bg-selected)] text-[var(--text-link)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <span className="font-mono-tabular inline-flex h-6 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)]">
            {parsedSource.bytes
              ? `${formatByteSize(parsedSource.bytes.length)} (${parsedSource.bytes.length} B)`
              : tr("0 字节", "0 bytes")}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setUppercaseHex((v) => !v)}
            className="font-mono-tabular inline-flex h-7 items-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            title={tr("切换 HEX 大小写显示", "Toggle HEX letter case")}
          >
            {uppercaseHex ? "HEX: AA" : "hex: aa"}
          </button>
          <button
            type="button"
            disabled={results.length === 0}
            onClick={handleCopyAll}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            {copiedKey === "copy-all" ? (
              <Check className="h-3.5 w-3.5 text-[var(--status-connected)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{tr("复制全部", "Copy All")}</span>
          </button>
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
            onClick={handleClear}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{tr("清空", "Clear")}</span>
          </button>
        </div>
      </header>

      {/* Error Banner */}
      {activeError && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-xs text-[var(--status-error)]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{activeError}</span>
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mx-auto flex max-w-6xl flex-col gap-3">
          {/* Input / Dropzone Card */}
          <section className="flex flex-col gap-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3">
            {sourceMode === "input" ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <label htmlFor={`${sessionId}-summary-input`}>
                    {tr("待摘要内容", "Input Payload")} ({inputMode.toUpperCase()})
                  </label>
                  <span>{tr("输入即同时计算所选摘要", "Computes all selected digests live")}</span>
                </div>
                <textarea
                  id={`${sessionId}-summary-input`}
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  rows={4}
                  spellCheck={false}
                  placeholder={inputPlaceholder}
                  className="font-mono-tabular w-full resize-y rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={handleFileInputChange}
                />
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={handleDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-center transition-colors ${
                    isDragging
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary-soft)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <Upload className="h-5 w-5 text-[var(--accent-primary)]" />
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {fileName
                      ? `${fileName} · ${formatByteSize(fileBytes?.length ?? 0)}`
                      : tr(
                          "拖拽固件或任意本地文件到此处，或点击选择文件",
                          "Drag & drop firmware or any local file here, or click to browse",
                        )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {tr(
                      "在本地内存通过 ArrayBuffer 计算，文件不会上传",
                      "Computed locally in memory via ArrayBuffer — files never leave your machine",
                    )}
                  </div>
                </div>

                {filePreviewHex && (
                  <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2">
                    <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      {tr("文件头字节预览 (前 48 字节)", "File Header Preview (First 48 Bytes)")}
                    </div>
                    <div className="font-mono-tabular break-all text-[11px] text-[var(--text-secondary)]">
                      {filePreviewHex}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Algorithm Chips */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {summaryAlgorithms.map((algo) => {
                  const active = selectedAlgorithms.includes(algo.id);
                  return (
                    <button
                      key={algo.id}
                      type="button"
                      onClick={() => toggleAlgorithm(algo.id)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? "border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-link)]"
                          : "border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>{algo.label}</span>
                      <span className="font-mono-tabular text-[10px] opacity-75">
                        {algo.outputBits}b
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setSelectedAlgorithms(summaryAlgorithms.map((a) => a.id))}
                className="text-[11px] font-medium text-[var(--text-link)] hover:underline"
              >
                {tr("全选算法", "Select All")}
              </button>
            </div>
          </section>

          {/* Expected Hash Verifier */}
          <section className="flex flex-col gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor={`${sessionId}-expected-hash`}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-secondary)]"
              >
                <ShieldCheck className="h-4 w-4 text-[var(--accent-primary)]" />
                <span>{tr("期望哈希比对校验", "Expected Hash Verifier")}</span>
              </label>

              {verification.status === "match" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-connected)] bg-[var(--status-connected-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-connected)]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {tr("校验通过", "MATCH")} ·{" "}
                    {verification.matchedAlgorithms
                      .map((id) => summaryAlgorithms.find((a) => a.id === id)?.label ?? id)
                      .join(", ")}
                    {verification.matchedFormat ? ` (${verification.matchedFormat.toUpperCase()})` : ""}
                  </span>
                </span>
              )}

              {verification.status === "mismatch" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[var(--status-error)] bg-[var(--status-error-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-error)]">
                  <XCircle className="h-3.5 w-3.5" />
                  <span>{tr("校验不匹配", "MISMATCH")}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                id={`${sessionId}-expected-hash`}
                type="text"
                spellCheck={false}
                value={expectedHash}
                onChange={(e) => setExpectedHash(e.target.value)}
                placeholder={tr(
                  "粘贴期望的 MD5 / SHA-1 / SHA-256 / CRC-32（支持 HEX 或 Base64，自动忽略大小写与空格）…",
                  "Paste expected MD5 / SHA-1 / SHA-256 / CRC-32 (HEX or Base64, case & whitespace insensitive)…",
                )}
                className={`font-mono-tabular h-8 min-w-0 flex-1 rounded border bg-[var(--bg-input)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none ${
                  verification.status === "match"
                    ? "border-[var(--status-connected)]"
                    : verification.status === "mismatch"
                      ? "border-[var(--status-error)]"
                      : "border-[var(--border-default)] focus:border-[var(--border-focus)]"
                }`}
              />
              {expectedHash && (
                <button
                  type="button"
                  onClick={() => setExpectedHash("")}
                  className="h-8 shrink-0 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  {tr("清除", "Clear")}
                </button>
              )}
            </div>
          </section>

          {/* Simultaneous Digest Cards */}
          <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {summaryAlgorithms
              .filter((algo) => selectedAlgorithms.includes(algo.id))
              .map((algo) => {
                const digest = results.find((item) => item.algorithm === algo.id) ?? null;
                const isMatched =
                  verification.status === "match" &&
                  verification.matchedAlgorithms.includes(algo.id);
                const hexDisplay = digest
                  ? uppercaseHex
                    ? digest.hex
                    : digest.hex.toLowerCase()
                  : "";
                const hexCopyKey = `${algo.id}-hex`;
                const b64CopyKey = `${algo.id}-b64`;

                return (
                  <article
                    key={algo.id}
                    className={`flex flex-col gap-2.5 rounded-lg border bg-[var(--bg-panel)] p-3 transition-colors ${
                      isMatched
                        ? "border-[var(--status-connected)] shadow-sm"
                        : "border-[var(--border-default)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-bold text-[var(--text-primary)]">
                          {algo.label}
                        </h3>
                        <span className="font-mono-tabular rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          {algo.outputBits / 8} B / {algo.outputBits} bit
                        </span>
                      </div>
                      {isMatched && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-connected-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-connected)]">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>{tr("匹配", "Match")}</span>
                        </span>
                      )}
                    </div>

                    {/* HEX Row */}
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                          HEX
                        </span>
                        <button
                          type="button"
                          disabled={!hexDisplay}
                          onClick={() => void triggerCopy(hexCopyKey, hexDisplay)}
                          className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          {copiedKey === hexCopyKey ? (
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
                      <div className="font-mono-tabular min-h-[32px] break-all rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]">
                        {hexDisplay || <span className="text-[var(--text-muted)]">--</span>}
                      </div>
                    </div>

                    {/* Base64 Row */}
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                          Base64
                        </span>
                        <button
                          type="button"
                          disabled={!digest?.base64}
                          onClick={() => digest && void triggerCopy(b64CopyKey, digest.base64)}
                          className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                        >
                          {copiedKey === b64CopyKey ? (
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
                      <div className="font-mono-tabular min-h-[30px] break-all rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]">
                        {digest?.base64 || <span className="text-[var(--text-muted)]">--</span>}
                      </div>
                    </div>
                  </article>
                );
              })}
          </section>
        </div>
      </div>
    </div>
  );
};

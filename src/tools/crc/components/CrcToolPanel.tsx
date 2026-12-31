import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  FileCode2,
  FolderOpen,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useI18nStore } from "@/core/i18n";
import {
  computeAndFormatCrc,
  crcPresets,
  createCrcParametersFromHex,
  findCrcPreset,
  formatHexBytesSpaced,
  parseCrcHexValue,
  parseCrcInput,
  polynomialToFormula,
  type CrcComputeResult,
  type CrcInputMode,
  type CrcPresetGroup,
} from "../logic";

export interface CrcToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type SourceMode = "input" | "file";
type GroupFilter = "ALL" | CrcPresetGroup;

const CUSTOM_PRESET_ID = "__custom__";
const PREVIEW_BYTE_COUNT = 64;

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readBlobAsBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error("Failed to read file"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsArrayBuffer(blob);
  });
}

function localizeError(err: string | undefined, isZh: boolean): string {
  if (!err) return "";
  if (isZh) return err;
  const map: Record<string, string> = {
    "请输入待校验内容": "Please enter data to compute CRC.",
    "Hex 模式仅支持十六进制字符和空白分隔": "Hex mode only allows hex characters and separators.",
    "Hex 数据长度必须为偶数": "Hex input must have an even number of characters.",
    "Base64 输入不符合规范": "Invalid Base64 input.",
    "当前环境不支持 Base64 编码": "Base64 encoding is not supported in this environment.",
    "当前环境不支持 Base64 解码": "Base64 decoding is not supported in this environment.",
    "宽度位数需为 1 到 32 之间的整数": "Width must be an integer between 1 and 32.",
  };
  if (map[err]) return map[err];
  return err
    .replace("多项式 POLY", "POLY")
    .replace("初始值 INIT", "INIT")
    .replace("结果异或值 XOROUT", "XOROUT")
    .replace("不能为空", " cannot be empty")
    .replace("仅支持十六进制字符", " must be hexadecimal")
    .replace(/超出 (\d+) 位范围/, " exceeds $1-bit range");
}

export const CrcToolPanel: React.FC<CrcToolPanelProps> = ({
  sessionId,
  isActive,
  onTitleChange,
}) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const tr = useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

  const [sourceMode, setSourceMode] = useState<SourceMode>("input");
  const [inputMode, setInputMode] = useState<CrcInputMode>("hex");
  const [inputValue, setInputValue] = useState<string>("31 32 33 34 35 36 37 38 39");

  const [fileName, setFileName] = useState<string>("");
  const [fileBytes, setFileBytes] = useState<Uint8Array | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [fileError, setFileError] = useState<string>("");

  const [algorithmId, setAlgorithmId] = useState<string>("crc-16/modbus");
  const [widthBits, setWidthBits] = useState<number>(16);
  const [polyHex, setPolyHex] = useState<string>("8005");
  const [initHex, setInitHex] = useState<string>("FFFF");
  const [xorOutHex, setXorOutHex] = useState<string>("0000");
  const [refin, setRefin] = useState<boolean>(true);
  const [refout, setRefout] = useState<boolean>(true);

  const [tableGroup, setTableGroup] = useState<GroupFilter>("ALL");
  const [tableSearch, setTableSearch] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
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

  const syncPresetFromParams = useCallback(
    (
      nextWidth: number,
      nextPoly: string,
      nextInit: string,
      nextXorOut: string,
      nextRefin: boolean,
      nextRefout: boolean,
    ) => {
      const p = nextPoly.trim().replace(/^0x/i, "").toUpperCase();
      const i = nextInit.trim().replace(/^0x/i, "").toUpperCase();
      const x = nextXorOut.trim().replace(/^0x/i, "").toUpperCase();

      const matched = crcPresets.find(
        (preset) =>
          preset.width === nextWidth &&
          preset.polyHex === p &&
          preset.initHex === i &&
          preset.xorOutHex === x &&
          preset.refin === nextRefin &&
          preset.refout === nextRefout,
      );
      setAlgorithmId(matched?.id ?? CUSTOM_PRESET_ID);
    },
    [],
  );

  const handleSelectPreset = useCallback((presetId: string) => {
    setAlgorithmId(presetId);
    if (presetId === CUSTOM_PRESET_ID) return;
    const preset = findCrcPreset(presetId);
    if (!preset) return;
    setWidthBits(preset.width);
    setPolyHex(preset.polyHex);
    setInitHex(preset.initHex);
    setXorOutHex(preset.xorOutHex);
    setRefin(preset.refin);
    setRefout(preset.refout);
  }, []);

  const handleLoadFile = useCallback(
    async (file: File) => {
      try {
        const bytes = await readBlobAsBytes(file);
        setFileBytes(bytes);
        setFileName(file.name);
        setFileError("");
        onTitleChange?.(`CRC · ${file.name}`);
      } catch (err) {
        setFileError(
          err instanceof Error ? err.message : tr("读取文件失败", "Failed to read file"),
        );
      }
    },
    [onTitleChange, tr],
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
      onTitleChange?.(tr("CRC 计算器", "CRC Calculator"));
    }
  }, [onTitleChange, sourceMode, tr]);

  const presetGroups = useMemo(
    () => [
      { label: "CRC-8", options: crcPresets.filter((p) => p.group === "CRC8") },
      { label: "CRC-16", options: crcPresets.filter((p) => p.group === "CRC16") },
      { label: "CRC-32", options: crcPresets.filter((p) => p.group === "CRC32") },
    ],
    [],
  );

  const parsedInput = useMemo(() => {
    if (sourceMode === "file") {
      if (!fileBytes) {
        return { bytes: null as Uint8Array | null, error: fileError };
      }
      return { bytes: fileBytes, error: "" };
    }
    if (!inputValue.trim()) {
      return { bytes: null as Uint8Array | null, error: "" };
    }
    const parsed = parseCrcInput(inputValue, inputMode);
    if (!parsed.ok || !parsed.data) {
      return { bytes: null as Uint8Array | null, error: localizeError(parsed.error, isZh) };
    }
    return { bytes: parsed.data, error: "" };
  }, [fileBytes, fileError, inputMode, inputValue, isZh, sourceMode]);

  const parsedParams = useMemo(() => {
    const res = createCrcParametersFromHex(
      widthBits,
      polyHex,
      initHex,
      xorOutHex,
      refin,
      refout,
    );
    if (!res.ok || !res.data) {
      return { params: null, error: localizeError(res.error, isZh) };
    }
    return { params: res.data, error: "" };
  }, [initHex, isZh, polyHex, refin, refout, widthBits, xorOutHex]);

  const formulaText = useMemo(() => {
    const parsed = parseCrcHexValue(polyHex, widthBits, "POLY");
    if (!parsed.ok || parsed.data === undefined) return "--";
    return polynomialToFormula(widthBits, parsed.data);
  }, [polyHex, widthBits]);

  const primaryResult: CrcComputeResult | null = useMemo(() => {
    if (!parsedInput.bytes || !parsedParams.params) return null;
    return computeAndFormatCrc(parsedInput.bytes, parsedParams.params);
  }, [parsedInput.bytes, parsedParams.params]);

  const multiAlgoRows = useMemo(() => {
    const query = tableSearch.trim().toLowerCase();
    const filtered = crcPresets.filter((preset) => {
      if (tableGroup !== "ALL" && preset.group !== tableGroup) return false;
      if (query && !preset.label.toLowerCase().includes(query) && !preset.id.includes(query)) {
        return false;
      }
      return true;
    });

    const bytes = parsedInput.bytes;
    return filtered.map((preset) => ({
      preset,
      result: bytes ? computeAndFormatCrc(bytes, preset) : null,
    }));
  }, [parsedInput.bytes, tableGroup, tableSearch]);

  const filePreviewHex = useMemo(() => {
    if (!fileBytes || fileBytes.length === 0) return "";
    const head = Array.from(fileBytes.slice(0, PREVIEW_BYTE_COUNT), (b) =>
      b.toString(16).toUpperCase().padStart(2, "0"),
    ).join(" ");
    return fileBytes.length > PREVIEW_BYTE_COUNT ? `${head} ...` : head;
  }, [fileBytes]);

  const activeError = parsedInput.error || parsedParams.error;

  const outputRows = useMemo(
    () => [
      {
        key: "hex",
        label: tr("HEX (大端)", "HEX (Big-Endian)"),
        value: primaryResult ? `0x${primaryResult.hex}` : "",
        rawCopy: primaryResult?.hex ?? "",
        sub: primaryResult ? formatHexBytesSpaced(primaryResult.hex) : "",
      },
      {
        key: "hexSwapped",
        label: tr("HEX 字节反转 (小端)", "HEX Swapped (Little-Endian)"),
        value: primaryResult ? `0x${primaryResult.hexSwapped}` : "",
        rawCopy: primaryResult?.hexSwapped ?? "",
        sub: primaryResult ? formatHexBytesSpaced(primaryResult.hexSwapped) : "",
      },
      {
        key: "dec",
        label: tr("十进制 (DEC)", "Decimal (DEC)"),
        value: primaryResult?.dec ?? "",
        rawCopy: primaryResult?.dec ?? "",
        sub: "",
      },
      {
        key: "bin",
        label: tr("二进制 (BIN)", "Binary (BIN)"),
        value: primaryResult?.bin ?? "",
        rawCopy: primaryResult?.bin ?? "",
        sub: "",
      },
      {
        key: "oct",
        label: tr("八进制 (OCT)", "Octal (OCT)"),
        value: primaryResult?.oct ?? "",
        rawCopy: primaryResult?.oct ?? "",
        sub: "",
      },
      {
        key: "base64",
        label: "Base64",
        value: primaryResult?.base64 ?? "",
        rawCopy: primaryResult?.base64 ?? "",
        sub: "",
      },
    ],
    [primaryResult, tr],
  );

  const inputPlaceholder =
    inputMode === "hex"
      ? tr("输入十六进制字节，例如：31 32 33 34 35 36 37 38 39", "Enter hex bytes, e.g. 31 32 33 34 35 36 37 38 39")
      : inputMode === "base64"
        ? tr("输入 Base64 字符串，例如：MTIzNDU2Nzg5", "Enter Base64 payload, e.g. MTIzNDU2Nzg5")
        : tr("输入 UTF-8 字符串，例如：123456789", "Enter UTF-8 string, e.g. 123456789");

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
                { id: "input", icon: FileCode2, label: tr("数据输入", "Data Input") },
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

          {/* Input Format Switch */}
          {sourceMode === "input" && (
            <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              {(
                [
                  { id: "hex", label: "HEX" },
                  { id: "string", label: tr("字符串", "String") },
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

          {/* Byte Counter Badge */}
          <span className="font-mono-tabular inline-flex h-6 items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)]">
            {parsedInput.bytes
              ? `${parsedInput.bytes.length} ${tr("字节", "bytes")}`
              : tr("0 字节", "0 bytes")}
          </span>
        </div>

        {/* Right Quick Actions */}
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
            onClick={handleClear}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{tr("清空", "Clear")}</span>
          </button>
        </div>
      </header>

      {/* Validation Error Banner */}
      {activeError && (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-xs text-[var(--status-error)]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{activeError}</span>
        </div>
      )}

      {/* Main Scrollable Workspace */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="mx-auto flex max-w-7xl flex-col gap-3">
          {/* Input / File Card */}
          <section className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3">
            {sourceMode === "input" ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>
                    {tr("待校验数据", "Payload Data")} ({inputMode.toUpperCase()})
                  </span>
                  <span>
                    {tr("输入即实时计算", "Computes live as you type")}
                  </span>
                </div>
                <textarea
                  id={`${sessionId}-crc-input`}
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
                  className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-5 text-center transition-colors ${
                    isDragging
                      ? "border-[var(--accent-primary)] bg-[var(--accent-primary-soft)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <Upload className="h-5 w-5 text-[var(--accent-primary)]" />
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {fileName
                      ? `${fileName} (${formatByteSize(fileBytes?.length ?? 0)})`
                      : tr("拖拽文件到此处，或点击选择本地文件", "Drag & drop a file here, or click to browse")}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {tr("按原始字节流参与 CRC 校验计算", "Computes CRC directly on raw file bytes")}
                  </div>
                </div>
                {filePreviewHex && (
                  <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2">
                    <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                      {tr("头部字节预览 (前 64 字节)", "Header Preview (First 64 Bytes)")}
                    </div>
                    <div className="font-mono-tabular break-all text-[11px] text-[var(--text-secondary)]">
                      {filePreviewHex}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Two-Column: Algorithm Parameters & Primary Multi-Format Output */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Parameters Card */}
            <section className="flex flex-col gap-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {tr("算法与参数配置", "Algorithm & Parameters")}
                </h3>
                <span className="rounded bg-[var(--accent-primary-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-link)]">
                  {algorithmId === CUSTOM_PRESET_ID
                    ? tr("自定义", "Custom")
                    : findCrcPreset(algorithmId)?.group ?? "CRC"}
                </span>
              </div>

              {/* Preset Dropdown */}
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={`${sessionId}-crc-algo`}
                  className="text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  {tr("预设算法", "Algorithm Preset")}
                </label>
                <select
                  id={`${sessionId}-crc-algo`}
                  value={algorithmId}
                  onChange={(e) => handleSelectPreset(e.target.value)}
                  className="font-mono-tabular h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                >
                  <option value={CUSTOM_PRESET_ID}>
                    {tr("自定义参数 (Custom)", "Custom Parameters")}
                  </option>
                  {presetGroups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              {/* Polynomial Formula */}
              <div className="flex items-center justify-between gap-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                <span className="text-[11px] text-[var(--text-muted)]">
                  {tr("多项式公式", "Formula")}
                </span>
                <span className="font-mono-tabular truncate text-xs font-medium text-[var(--accent-cyan)]">
                  {formulaText}
                </span>
              </div>

              {/* Custom Parameter Fields */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`${sessionId}-crc-width`}
                    className="text-[11px] text-[var(--text-secondary)]"
                  >
                    {tr("宽度 (Width, 1-32)", "Width (1-32 bits)")}
                  </label>
                  <input
                    id={`${sessionId}-crc-width`}
                    type="number"
                    min={1}
                    max={32}
                    value={widthBits}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setWidthBits(next);
                      syncPresetFromParams(next, polyHex, initHex, xorOutHex, refin, refout);
                    }}
                    className="font-mono-tabular h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`${sessionId}-crc-poly`}
                    className="text-[11px] text-[var(--text-secondary)]"
                  >
                    {tr("多项式 POLY (HEX)", "Polynomial POLY (HEX)")}
                  </label>
                  <input
                    id={`${sessionId}-crc-poly`}
                    type="text"
                    spellCheck={false}
                    value={polyHex}
                    onChange={(e) => {
                      const next = e.target.value;
                      setPolyHex(next);
                      syncPresetFromParams(widthBits, next, initHex, xorOutHex, refin, refout);
                    }}
                    className="font-mono-tabular h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs uppercase text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`${sessionId}-crc-init`}
                    className="text-[11px] text-[var(--text-secondary)]"
                  >
                    {tr("初始值 INIT (HEX)", "Initial INIT (HEX)")}
                  </label>
                  <input
                    id={`${sessionId}-crc-init`}
                    type="text"
                    spellCheck={false}
                    value={initHex}
                    onChange={(e) => {
                      const next = e.target.value;
                      setInitHex(next);
                      syncPresetFromParams(widthBits, polyHex, next, xorOutHex, refin, refout);
                    }}
                    className="font-mono-tabular h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs uppercase text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={`${sessionId}-crc-xorout`}
                    className="text-[11px] text-[var(--text-secondary)]"
                  >
                    {tr("异或值 XOROUT (HEX)", "XorOut XOROUT (HEX)")}
                  </label>
                  <input
                    id={`${sessionId}-crc-xorout`}
                    type="text"
                    spellCheck={false}
                    value={xorOutHex}
                    onChange={(e) => {
                      const next = e.target.value;
                      setXorOutHex(next);
                      syncPresetFromParams(widthBits, polyHex, initHex, next, refin, refout);
                    }}
                    className="font-mono-tabular h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs uppercase text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </div>
              </div>

              {/* Reflection Toggles */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">
                  <input
                    type="checkbox"
                    checked={refin}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setRefin(next);
                      syncPresetFromParams(widthBits, polyHex, initHex, xorOutHex, next, refout);
                    }}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>{tr("输入反转 (REFIN)", "Reflect In (REFIN)")}</span>
                </label>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]">
                  <input
                    type="checkbox"
                    checked={refout}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setRefout(next);
                      syncPresetFromParams(widthBits, polyHex, initHex, xorOutHex, refin, next);
                    }}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>{tr("输出反转 (REFOUT)", "Reflect Out (REFOUT)")}</span>
                </label>
              </div>
            </section>

            {/* Primary Output Card */}
            <section className="flex flex-col gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {tr("计算结果", "Computed Result")}
                </h3>
                {primaryResult && (
                  <span className="font-mono-tabular rounded border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--text-link)]">
                    0x{primaryResult.hex}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-2">
                {outputRows.map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                  >
                    <span className="w-40 shrink-0 text-[11px] font-medium text-[var(--text-secondary)]">
                      {row.label}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-mono-tabular break-all text-xs font-semibold text-[var(--text-primary)]">
                        {row.value || <span className="text-[var(--text-muted)]">--</span>}
                      </div>
                      {row.sub && (
                        <div className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                          {tr("字节序列", "Bytes")}: {row.sub}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={!row.rawCopy}
                      onClick={() => void triggerCopy(row.key, row.rawCopy)}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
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
            </section>
          </div>

          {/* Multi-Algorithm Comparison Table */}
          <section className="flex flex-col gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">
                  {tr("多算法实时对照表", "Multi-Algorithm Comparison Table")}
                </h3>
                <span className="text-[11px] text-[var(--text-muted)]">
                  ({multiAlgoRows.length})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Group Filter Pills */}
                <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                  {(
                    [
                      { id: "ALL", label: tr("全部", "All") },
                      { id: "CRC8", label: "CRC-8" },
                      { id: "CRC16", label: "CRC-16" },
                      { id: "CRC32", label: "CRC-32" },
                    ] as const
                  ).map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setTableGroup(id)}
                      className={`h-6 rounded px-2 text-[11px] font-medium transition-colors ${
                        tableGroup === id
                          ? "bg-[var(--bg-selected)] text-[var(--text-link)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Search Input */}
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={tableSearch}
                    onChange={(e) => setTableSearch(e.target.value)}
                    placeholder={tr("筛选算法 (如 MODBUS / CCITT)…", "Filter (e.g. MODBUS, CCITT)…")}
                    className="h-7 w-48 rounded border border-[var(--border-default)] bg-[var(--bg-input)] pl-7 pr-2 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="max-h-80 overflow-auto rounded-md border border-[var(--border-subtle)]">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] text-[11px] text-[var(--text-muted)]">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">{tr("算法", "Algorithm")}</th>
                    <th className="px-2.5 py-1.5 font-medium">{tr("位宽", "Bits")}</th>
                    <th className="px-2.5 py-1.5 font-medium">POLY / INIT</th>
                    <th className="px-2.5 py-1.5 font-medium">HEX (BE)</th>
                    <th className="px-2.5 py-1.5 font-medium">
                      {tr("反转 (LE)", "Swapped (LE)")}
                    </th>
                    <th className="px-2.5 py-1.5 font-medium">DEC</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">
                      {tr("操作", "Action")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {multiAlgoRows.map(({ preset, result }) => {
                    const selected = preset.id === algorithmId;
                    const rowCopyKey = `table-${preset.id}`;
                    return (
                      <tr
                        key={preset.id}
                        onClick={() => handleSelectPreset(preset.id)}
                        className={`cursor-pointer transition-colors ${
                          selected
                            ? "bg-[var(--bg-selected)]"
                            : "bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        <td className="px-2.5 py-1.5 font-medium text-[var(--text-primary)]">
                          {preset.label}
                        </td>
                        <td className="font-mono-tabular px-2.5 py-1.5 text-[var(--text-muted)]">
                          {preset.width}
                        </td>
                        <td className="font-mono-tabular px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
                          0x{preset.polyHex} / 0x{preset.initHex}
                        </td>
                        <td className="font-mono-tabular px-2.5 py-1.5 font-semibold text-[var(--text-link)]">
                          {result ? `0x${result.hex}` : "--"}
                        </td>
                        <td className="font-mono-tabular px-2.5 py-1.5 text-[var(--accent-cyan)]">
                          {result ? `0x${result.hexSwapped}` : "--"}
                        </td>
                        <td className="font-mono-tabular px-2.5 py-1.5 text-[var(--text-secondary)]">
                          {result ? result.dec : "--"}
                        </td>
                        <td
                          className="px-2.5 py-1.5 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={!result}
                            onClick={() => result && void triggerCopy(rowCopyKey, result.hex)}
                            className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                          >
                            {copiedKey === rowCopyKey ? (
                              <Check className="h-3 w-3 text-[var(--status-connected)]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>{copiedKey === rowCopyKey ? tr("已复制", "Copied") : "HEX"}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};

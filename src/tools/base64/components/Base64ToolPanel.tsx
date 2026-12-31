import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  Copy,
  Download,
  FileCode2,
  History,
  Image as ImageIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18nStore } from '@/core/i18n';
import {
  base64ToImage,
  clearBase64History,
  createBase64HistoryEntry,
  decodeBase64,
  encodeBase64,
  imageToBase64,
  loadBase64History,
  removeBase64History,
  saveBase64History,
  stripDataUrlPrefix,
  type Base64HistoryEntry,
  type Base64Mode,
  type ImageInfo,
} from '../logic';

export interface Base64ToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

const DOWNLOAD_FORMATS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] as const;
type DownloadFormat = (typeof DOWNLOAD_FORMATS)[number];

export const Base64ToolPanel: React.FC<Base64ToolPanelProps> = () => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === 'zh-CN';

  const [mode, setMode] = useState<Base64Mode>('encode');
  const [urlSafe, setUrlSafe] = useState(false);
  const [includeDataUrlPrefix, setIncludeDataUrlPrefix] = useState(true);

  const [leftInput, setLeftInput] = useState('');
  const [rightOutput, setRightOutput] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [copied, setCopied] = useState(false);

  // Image -> Base64 state
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadedFileSize, setUploadedFileSize] = useState<number>(0);
  const [uploadedMimeType, setUploadedMimeType] = useState('');
  const [isDragging, setIsDragging] = useState(false);

  // Base64 -> Image state
  const [decodedImageUrl, setDecodedImageUrl] = useState<string | null>(null);
  const [decodedImageBlob, setDecodedImageBlob] = useState<Blob | null>(null);
  const [decodedImageInfo, setDecodedImageInfo] = useState<ImageInfo | null>(null);
  const [downloadFormat, setDownloadFormat] = useState<DownloadFormat>('png');

  // History
  const [showHistory, setShowHistory] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<Base64HistoryEntry[]>(() =>
    loadBase64History()
  );

  const lastSavedKeyRef = useRef('');
  const statusTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const decodeDebounceRef = useRef<number | null>(null);
  const decodedUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const setStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage('');
      statusTimerRef.current = null;
    }, 2200);
  }, []);

  const revokeDecodedUrl = useCallback(() => {
    if (decodedUrlRef.current) {
      URL.revokeObjectURL(decodedUrlRef.current);
      decodedUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (decodeDebounceRef.current !== null) window.clearTimeout(decodeDebounceRef.current);
      revokeDecodedUrl();
    };
  }, [revokeDecodedUrl]);

  const recordHistory = useCallback((raw: string, entryMode: Base64Mode) => {
    const trimmed = raw.trim();
    const key = `${entryMode}:${trimmed}`;
    if (!trimmed || key === lastSavedKeyRef.current) return;
    setHistoryEntries(saveBase64History(createBase64HistoryEntry(trimmed, entryMode)));
    lastSavedKeyRef.current = key;
  }, []);

  const runBase64ToImage = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      revokeDecodedUrl();
      if (!trimmed) {
        setDecodedImageUrl(null);
        setDecodedImageBlob(null);
        setDecodedImageInfo(null);
        setErrorMessage('');
        return;
      }

      const result = await base64ToImage(trimmed);
      if (result.ok && result.data) {
        decodedUrlRef.current = result.data;
        setDecodedImageUrl(result.data);
        setDecodedImageBlob(result.blob ?? null);
        setDecodedImageInfo(result.info ?? null);
        if (result.info?.format) {
          const lower = result.info.format.toLowerCase();
          if ((DOWNLOAD_FORMATS as readonly string[]).includes(lower)) {
            setDownloadFormat(lower as DownloadFormat);
          }
        }
        setErrorMessage('');
        recordHistory(trimmed.slice(0, 120), 'base64ToImage');
      } else {
        setDecodedImageUrl(null);
        setDecodedImageBlob(null);
        setDecodedImageInfo(null);
        setErrorMessage(result.error ?? (isZh ? 'Base64 转图片失败' : 'Failed to decode image'));
      }
    },
    [isZh, recordHistory, revokeDecodedUrl]
  );

  // Recompute on text mode / urlSafe / input changes
  useEffect(() => {
    if (mode === 'encode') {
      if (!leftInput) {
        setRightOutput('');
        setErrorMessage('');
        return;
      }
      const res = encodeBase64(leftInput, { urlSafe });
      if (res.ok) {
        setRightOutput(res.data ?? '');
        setErrorMessage('');
        recordHistory(leftInput, 'encode');
      } else {
        setRightOutput('');
        setErrorMessage(res.error ?? (isZh ? '编码失败' : 'Encode failed'));
      }
    } else if (mode === 'decode') {
      if (!leftInput.trim()) {
        setRightOutput('');
        setErrorMessage('');
        return;
      }
      const res = decodeBase64(leftInput, { urlSafe });
      if (res.ok) {
        setRightOutput(res.data ?? '');
        setErrorMessage('');
        recordHistory(leftInput, 'decode');
      } else {
        setRightOutput('');
        setErrorMessage(res.error ?? (isZh ? '解码失败' : 'Decode failed'));
      }
    } else if (mode === 'base64ToImage') {
      if (decodeDebounceRef.current !== null) window.clearTimeout(decodeDebounceRef.current);
      decodeDebounceRef.current = window.setTimeout(() => {
        void runBase64ToImage(leftInput);
      }, 250);
    }
  }, [isZh, leftInput, mode, recordHistory, runBase64ToImage, urlSafe]);

  const displayedImageBase64 = useMemo(() => {
    if (!uploadedPreview) return '';
    return includeDataUrlPrefix ? uploadedPreview : stripDataUrlPrefix(uploadedPreview);
  }, [includeDataUrlPrefix, uploadedPreview]);

  const activeOutputText = mode === 'imageToBase64' ? displayedImageBase64 : rightOutput;

  const handleImageFile = useCallback(
    async (file: File) => {
      const result = await imageToBase64(file);
      if (!result.ok || !result.data) {
        setErrorMessage(result.error ?? (isZh ? '请选择有效的图片文件' : 'Please select an image file'));
        return;
      }
      setUploadedPreview(result.data);
      setUploadedFileName(file.name);
      setUploadedFileSize(file.size);
      setUploadedMimeType(result.mimeType ?? file.type);
      setErrorMessage('');
      recordHistory(file.name, 'imageToBase64');
      setStatus(isZh ? `已转换图片: ${file.name}` : `Converted image: ${file.name}`);
    },
    [isZh, recordHistory, setStatus]
  );

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleImageFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleImageFile(file);
    }
  };

  const handleSwapTextDirection = () => {
    if (mode !== 'encode' && mode !== 'decode') return;
    const nextMode: Base64Mode = mode === 'encode' ? 'decode' : 'encode';
    const nextInput = rightOutput;
    setMode(nextMode);
    setLeftInput(nextInput);
    setErrorMessage('');
    setStatus(isZh ? '已切换编解码方向' : 'Swapped encode/decode direction');
  };

  const handleCopyOutput = async () => {
    if (!activeOutputText) {
      setStatus(isZh ? '没有可复制的内容' : 'Nothing to copy');
      return;
    }
    try {
      await navigator.clipboard.writeText(activeOutputText);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
      setStatus(isZh ? '结果已复制' : 'Result copied');
    } catch {
      setStatus(isZh ? '复制失败' : 'Copy failed');
    }
  };

  const handleDownloadImage = () => {
    if (!decodedImageUrl || !decodedImageBlob) return;
    const fmt = downloadFormat;
    const mimeType = fmt === 'jpg' ? 'image/jpeg' : `image/${fmt}`;
    const originalFmt = (decodedImageInfo?.format ?? 'png').toLowerCase();

    if (fmt === 'gif' || fmt === originalFmt) {
      const url = URL.createObjectURL(decodedImageBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `base64-image-${Date.now()}.${fmt}`;
      link.click();
      URL.revokeObjectURL(url);
      setStatus(isZh ? `已下载 ${fmt.toUpperCase()} 图片` : `Downloaded ${fmt.toUpperCase()} image`);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setStatus(isZh ? '无法创建画布' : 'Failed to create canvas');
        return;
      }
      if (fmt === 'jpg' || fmt === 'jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(img, 0, 0);
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            setStatus(isZh ? '图片格式转换失败' : 'Image format conversion failed');
            return;
          }
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = `base64-image-${Date.now()}.${fmt}`;
          link.click();
          URL.revokeObjectURL(url);
          setStatus(
            isZh ? `已下载 ${fmt.toUpperCase()} 图片` : `Downloaded ${fmt.toUpperCase()} image`
          );
        },
        mimeType,
        0.92
      );
    };
    img.onerror = () => setStatus(isZh ? '加载图片失败' : 'Failed to load image');
    img.src = decodedImageUrl;
  };

  const handleClear = () => {
    setLeftInput('');
    setRightOutput('');
    setErrorMessage('');
    setUploadedPreview(null);
    setUploadedFileName('');
    setUploadedFileSize(0);
    setUploadedMimeType('');
    revokeDecodedUrl();
    setDecodedImageUrl(null);
    setDecodedImageBlob(null);
    setDecodedImageInfo(null);
    lastSavedKeyRef.current = '';
    setStatus(isZh ? '已清空' : 'Cleared');
  };

  const handleRestoreHistory = (entry: Base64HistoryEntry) => {
    setMode(entry.mode);
    if (entry.mode !== 'imageToBase64') {
      setLeftInput(entry.raw);
    }
    setStatus(isZh ? '已恢复历史记录' : 'Restored history entry');
  };

  const modeTabs: Array<{ id: Base64Mode; label: string; icon: React.ReactNode }> = [
    {
      id: 'encode',
      label: isZh ? '文本编码' : 'Text → Base64',
      icon: <FileCode2 className="h-3.5 w-3.5" />,
    },
    {
      id: 'decode',
      label: isZh ? '文本解码' : 'Base64 → Text',
      icon: <FileCode2 className="h-3.5 w-3.5" />,
    },
    {
      id: 'imageToBase64',
      label: isZh ? '图片 → Base64' : 'Image → Base64',
      icon: <Upload className="h-3.5 w-3.5" />,
    },
    {
      id: 'base64ToImage',
      label: isZh ? 'Base64 → 图片' : 'Base64 → Image',
      icon: <ImageIcon className="h-3.5 w-3.5" />,
    },
  ];

  const isTextMode = mode === 'encode' || mode === 'decode';

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5">
          {modeTabs.map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setErrorMessage('');
                }}
                className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium transition ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isTextMode && (
            <>
              <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setUrlSafe(false)}
                  className={`rounded px-2 py-0.5 transition ${
                    !urlSafe
                      ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isZh ? '标准 (Standard)' : 'Standard'}
                </button>
                <button
                  type="button"
                  onClick={() => setUrlSafe(true)}
                  className={`rounded px-2 py-0.5 transition ${
                    urlSafe
                      ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  URL-Safe
                </button>
              </div>

              <button
                type="button"
                onClick={handleSwapTextDirection}
                className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                <span>{isZh ? '反转' : 'Swap'}</span>
              </button>
            </>
          )}

          {mode === 'imageToBase64' && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={includeDataUrlPrefix}
                onChange={(e) => setIncludeDataUrlPrefix(e.target.checked)}
                className="accent-[var(--accent-primary)]"
              />
              <span>{isZh ? '包含 DataURL 前缀' : 'Include DataURL prefix'}</span>
            </label>
          )}

          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[12px] transition ${
              showHistory
                ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>
              {isZh ? '历史' : 'History'} ({historyEntries.length})
            </span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{isZh ? '清空' : 'Clear'}</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Optional History Sidebar */}
        {showHistory && (
          <aside className="flex w-60 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
              <span className="text-[12px] font-medium text-[var(--text-primary)]">
                {isZh ? '历史记录' : 'History'}
              </span>
              <div className="flex items-center gap-1">
                {historyEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHistoryEntries(clearBase64History())}
                    className="rounded px-1.5 py-0.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                  >
                    {isZh ? '清空' : 'Clear'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {historyEntries.length === 0 ? (
                <div className="py-10 text-center text-[12px] text-[var(--text-muted)]">
                  {isZh ? '暂无历史记录' : 'No history yet'}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {historyEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-start gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--card-bg)] p-2 hover:border-[var(--border-strong)]"
                    >
                      <button
                        type="button"
                        onClick={() => handleRestoreHistory(entry)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="mb-0.5 flex items-center gap-1.5">
                          <span className="rounded bg-[var(--accent-cyan-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-cyan)]">
                            {entry.mode}
                          </span>
                          <span className="text-[10px] text-[var(--text-muted)]">
                            {new Date(entry.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="truncate font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                          {entry.preview}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryEntries(removeBase64History(entry.id))}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--status-error)]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Dual Workspace */}
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-2">
          {/* Left: Input / Upload */}
          <section className="flex min-h-0 flex-col border-b border-[var(--border-subtle)] md:border-r md:border-b-0">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                {mode === 'encode'
                  ? isZh
                    ? '明文输入'
                    : 'Plain Text Input'
                  : mode === 'decode'
                    ? isZh
                      ? 'Base64 输入'
                      : 'Base64 Input'
                    : mode === 'imageToBase64'
                      ? isZh
                        ? '上传或拖拽图片'
                        : 'Upload or Drop Image'
                      : isZh
                        ? 'Base64 / DataURL 图片数据'
                        : 'Base64 / DataURL Image Data'}
              </span>
              {mode !== 'imageToBase64' && (
                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                  {leftInput.length} {isZh ? '字符' : 'chars'}
                </span>
              )}
            </div>

            {mode === 'imageToBase64' ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className="flex flex-1 flex-col items-center justify-center gap-4 overflow-auto p-6"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileInputChange}
                  className="hidden"
                />

                <div
                  onClick={() => fileInputRef.current?.click()}
                  className={`flex w-full max-w-md cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 transition ${
                    isDragging
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)]'
                      : 'border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary-border)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {uploadedPreview ? (
                    <>
                      <img
                        src={uploadedPreview}
                        alt={uploadedFileName || 'preview'}
                        className="max-h-56 max-w-full rounded-md border border-[var(--border-default)] object-contain shadow-sm"
                      />
                      <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] text-[var(--text-secondary)]">
                        <span className="font-medium text-[var(--text-primary)]">
                          {uploadedFileName}
                        </span>
                        <span>·</span>
                        <span>{uploadedMimeType}</span>
                        <span>·</span>
                        <span className="font-mono-tabular">
                          {(uploadedFileSize / 1024).toFixed(2)} KB
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--accent-primary)]">
                        {isZh ? '点击或拖拽替换图片' : 'Click or drop another image to replace'}
                      </span>
                    </>
                  ) : (
                    <>
                      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
                        <Upload className="h-5 w-5" />
                      </div>
                      <div className="text-center">
                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                          {isZh ? '拖拽图片到此处，或点击选择文件' : 'Drop an image here, or click to browse'}
                        </div>
                        <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                          PNG / JPG / GIF / WebP / SVG / BMP
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <textarea
                value={leftInput}
                onChange={(e) => setLeftInput(e.target.value)}
                spellCheck={false}
                placeholder={
                  mode === 'encode'
                    ? isZh
                      ? '输入需要编码为 Base64 的文本…'
                      : 'Enter text to encode as Base64…'
                    : mode === 'decode'
                      ? isZh
                        ? '粘贴标准或 URL-Safe Base64 字符串…'
                        : 'Paste standard or URL-safe Base64 string…'
                      : isZh
                        ? '粘贴 data:image/png;base64,... 或纯 Base64 字符串以预览图片…'
                        : 'Paste data:image/png;base64,... or raw Base64 string to preview…'
                }
                className="min-h-[200px] w-full flex-1 resize-none border-0 bg-[var(--bg-input)] p-3 font-mono-tabular text-[13px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            )}

            {errorMessage && (
              <div className="flex items-center gap-2 border-t border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{errorMessage}</span>
              </div>
            )}
          </section>

          {/* Right: Output / Image Preview */}
          <section className="flex min-h-0 flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                {mode === 'base64ToImage'
                  ? isZh
                    ? '图片实时预览'
                    : 'Live Image Preview'
                  : isZh
                    ? '转换结果'
                    : 'Output'}
              </span>

              <div className="flex items-center gap-2">
                {mode === 'base64ToImage' ? (
                  decodedImageUrl && (
                    <>
                      <select
                        value={downloadFormat}
                        onChange={(e) => setDownloadFormat(e.target.value as DownloadFormat)}
                        className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)] uppercase"
                      >
                        {DOWNLOAD_FORMATS.map((fmt) => (
                          <option key={fmt} value={fmt}>
                            {fmt.toUpperCase()}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleDownloadImage}
                        className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
                      >
                        <Download className="h-3 w-3" />
                        <span>{isZh ? '下载图片' : 'Download'}</span>
                      </button>
                    </>
                  )
                ) : (
                  <>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {activeOutputText.length} {isZh ? '字符' : 'chars'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyOutput()}
                      className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      {copied ? (
                        <Check className="h-3 w-3 text-[var(--status-connected)]" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>
                        {copied ? (isZh ? '已复制' : 'Copied') : isZh ? '复制结果' : 'Copy'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {mode === 'base64ToImage' ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-auto bg-[var(--bg-app)] p-6">
                {decodedImageUrl ? (
                  <>
                    <div
                      className="flex max-h-[380px] max-w-full items-center justify-center overflow-auto rounded-lg border border-[var(--border-default)] p-3 shadow-sm"
                      style={{
                        backgroundImage:
                          'linear-gradient(45deg, var(--border-subtle) 25%, transparent 25%), linear-gradient(-45deg, var(--border-subtle) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, var(--border-subtle) 75%), linear-gradient(-45deg, transparent 75%, var(--border-subtle) 75%)',
                        backgroundSize: '16px 16px',
                        backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                      }}
                    >
                      <img
                        src={decodedImageUrl}
                        alt="decoded"
                        className="max-h-[340px] max-w-full object-contain"
                      />
                    </div>
                    {decodedImageInfo && (
                      <div className="flex flex-wrap items-center gap-3 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                        <span>
                          {decodedImageInfo.width} × {decodedImageInfo.height} px
                        </span>
                        <span className="uppercase">{decodedImageInfo.format}</span>
                        <span>{(decodedImageInfo.sizeBytes / 1024).toFixed(2)} KB</span>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-2 text-center text-[var(--text-muted)]">
                    <ImageIcon className="h-8 w-8 opacity-40" />
                    <span className="text-[12px]">
                      {isZh
                        ? '在左侧粘贴 Base64 图片数据即可实时预览与下载'
                        : 'Paste Base64 image data on the left to preview & download'}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <textarea
                readOnly
                value={activeOutputText}
                spellCheck={false}
                placeholder={isZh ? '转换结果将显示在这里…' : 'Converted output will appear here…'}
                className="min-h-[200px] w-full flex-1 resize-none border-0 bg-[var(--bg-surface)] p-3 font-mono-tabular text-[13px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            )}
          </section>
        </div>
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-statusbar)] px-3 py-1 text-[11px] text-[var(--text-muted)]">
        <span>
          {isTextMode
            ? `${mode === 'encode' ? 'Encode' : 'Decode'} · ${urlSafe ? 'RFC 4648 URL-Safe' : 'RFC 4648 Standard'}`
            : mode === 'imageToBase64'
              ? includeDataUrlPrefix
                ? 'Data URL (data:image/...;base64,...)'
                : 'Raw Base64'
              : 'Image Decoder'}
        </span>
        <span className={statusMessage ? 'text-[var(--status-connected)]' : ''}>
          {statusMessage ||
            (isZh
              ? '支持文本编解码（标准 / URL-Safe）及图片与 Base64 互转'
              : 'Supports Text Base64 (Standard / URL-Safe) and Image ↔ Base64')}
        </span>
      </div>
    </div>
  );
};

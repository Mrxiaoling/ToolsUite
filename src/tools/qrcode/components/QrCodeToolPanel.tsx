import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  FileCode2,
  Image as ImageIcon,
  QrCode,
  ScanLine,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useI18nStore } from '@/core/i18n';
import {
  decodeQRCode,
  generateQRCode,
  generateQRCodeSvg,
  type ErrorCorrectionLevel,
  type EyePattern,
  type GenerateOptions,
} from '../logic';

export interface QrCodeToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type ToolMode = 'generate' | 'decode';

const EC_LEVELS: ErrorCorrectionLevel[] = ['L', 'M', 'Q', 'H'];
const SIZE_PRESETS = [200, 300, 400, 600, 800];
const EYE_PATTERNS: EyePattern[] = ['square', 'rounded', 'circle', 'diamond'];

function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export const QrCodeToolPanel: React.FC<QrCodeToolPanelProps> = ({ isActive }) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === 'zh-CN';

  const [mode, setMode] = useState<ToolMode>('generate');

  // Generate state
  const [text, setText] = useState('https://github.com');
  const [isHex, setIsHex] = useState(false);
  const [ecLevel, setEcLevel] = useState<ErrorCorrectionLevel>('M');
  const [size, setSize] = useState(320);
  const [margin, setMargin] = useState(4);
  const [foregroundColor, setForegroundColor] = useState('#000000');
  const [backgroundColor, setBackgroundColor] = useState('#FFFFFF');
  const [eyePattern, setEyePattern] = useState<EyePattern>('square');
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(undefined);
  const [logoSizeRatio, setLogoSizeRatio] = useState(0.22);

  const [generatedDataUrl, setGeneratedDataUrl] = useState<string | null>(null);
  const [genError, setGenError] = useState('');

  // Decode state
  const [decodePreviewUrl, setDecodePreviewUrl] = useState<string | null>(null);
  const [decodeFileName, setDecodeFileName] = useState('');
  const [decodedText, setDecodedText] = useState('');
  const [decodeError, setDecodeError] = useState('');
  const [decoding, setDecoding] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Feedback
  const [statusMessage, setStatusMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const decodeInputRef = useRef<HTMLInputElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const genSeqRef = useRef(0);

  const setStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage('');
      statusTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const currentOptions = useMemo<GenerateOptions>(
    () => ({
      text,
      isHex,
      foregroundColor,
      backgroundColor,
      errorCorrectionLevel: ecLevel,
      size,
      logoDataUrl,
      logoSizeRatio,
      eyePattern,
      margin,
    }),
    [
      backgroundColor,
      ecLevel,
      eyePattern,
      foregroundColor,
      isHex,
      logoDataUrl,
      logoSizeRatio,
      margin,
      size,
      text,
    ]
  );

  // Live auto-generate on option/input change
  useEffect(() => {
    if (mode !== 'generate') return;
    const seq = ++genSeqRef.current;

    if (!currentOptions.text.trim()) {
      setGeneratedDataUrl(null);
      setGenError('');
      return;
    }

    const timer = window.setTimeout(() => {
      void generateQRCode(currentOptions).then((res) => {
        if (seq !== genSeqRef.current) return;
        if (res.ok && res.dataUrl) {
          setGeneratedDataUrl(res.dataUrl);
          setGenError('');
        } else {
          setGeneratedDataUrl(null);
          setGenError(res.error ?? (isZh ? '生成失败' : 'Failed to generate QR code'));
        }
      });
    }, 120);

    return () => window.clearTimeout(timer);
  }, [currentOptions, isZh, mode]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoDataUrl(reader.result);
        // Automatically bump error correction to Q or H if currently L so logo stays scannable
        setEcLevel((prev) => (prev === 'L' ? 'Q' : prev));
        setStatus(isZh ? `已添加 Logo: ${file.name}` : `Logo added: ${file.name}`);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleExportPng = async () => {
    if (!generatedDataUrl) return;
    const defaultName = `qrcode-${Date.now()}.png`;

    if (isDesktopRuntime()) {
      try {
        const selectedPath = await save({
          defaultPath: defaultName,
          filters: [{ name: 'PNG Image', extensions: ['png'] }],
        });
        if (!selectedPath) return;
        const base64Png = generatedDataUrl.replace(/^data:image\/png;base64,/, '');
        await invoke<number>('waveform_export_png', { path: selectedPath, base64Png });
        setStatus(isZh ? 'PNG 已保存' : 'PNG saved');
        return;
      } catch (err) {
        setGenError(err instanceof Error ? err.message : String(err));
        return;
      }
    }

    const link = document.createElement('a');
    link.href = generatedDataUrl;
    link.download = defaultName;
    link.click();
    setStatus(isZh ? 'PNG 已下载' : 'PNG downloaded');
  };

  const handleExportSvg = async () => {
    const svgRes = generateQRCodeSvg(currentOptions);
    if (!svgRes.ok || !svgRes.svg) {
      setGenError(svgRes.error ?? (isZh ? 'SVG 生成失败' : 'Failed to generate SVG'));
      return;
    }

    const defaultName = `qrcode-${Date.now()}.svg`;

    if (isDesktopRuntime()) {
      try {
        const selectedPath = await save({
          defaultPath: defaultName,
          filters: [{ name: 'SVG Vector Image', extensions: ['svg'] }],
        });
        if (!selectedPath) return;
        await invoke<number>('tu_write_text_file', {
          path: selectedPath,
          content: svgRes.svg,
        });
        setStatus(isZh ? 'SVG 已保存' : 'SVG saved');
        return;
      } catch (err) {
        setGenError(err instanceof Error ? err.message : String(err));
        return;
      }
    }

    const blob = new Blob([svgRes.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = defaultName;
    link.click();
    URL.revokeObjectURL(url);
    setStatus(isZh ? 'SVG 已下载' : 'SVG downloaded');
  };

  const handleCopyQrImage = async () => {
    if (!generatedDataUrl) return;
    try {
      const response = await fetch(generatedDataUrl);
      const blob = await response.blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopiedKey('qr-img');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1500);
      setStatus(isZh ? '二维码图片已复制' : 'QR image copied');
    } catch {
      try {
        await navigator.clipboard.writeText(generatedDataUrl);
        setStatus(isZh ? '已复制 DataURL' : 'Copied DataURL');
      } catch {
        setStatus(isZh ? '复制失败' : 'Copy failed');
      }
    }
  };

  // --- Decode actions ---
  const processDecodeFile = useCallback(
    async (file: File | Blob, displayName?: string) => {
      if (file.type && !file.type.startsWith('image/')) {
        setDecodeError(isZh ? '请选择图片文件' : 'Please provide an image file');
        return;
      }

      setDecodeFileName(displayName || ('name' in file ? file.name : 'pasted-image.png'));
      setDecodeError('');
      setDecodedText('');
      setDecoding(true);

      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setDecodePreviewUrl(reader.result);
        }
      };
      reader.readAsDataURL(file);

      const res = await decodeQRCode(file);
      setDecoding(false);
      if (res.ok && res.text) {
        setDecodedText(res.text);
        setDecodeError('');
        setStatus(isZh ? '二维码解析成功' : 'QR code decoded');
      } else {
        setDecodedText('');
        setDecodeError(res.error ?? (isZh ? '未能识别二维码' : 'Failed to decode QR code'));
      }
    },
    [isZh, setStatus]
  );

  // Clipboard paste support in Decode mode when panel is active
  useEffect(() => {
    if (!isActive || mode !== 'decode') return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void processDecodeFile(blob, `clipboard-${Date.now()}.png`);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [isActive, mode, processDecodeFile]);

  const handleCopyDecoded = async () => {
    if (!decodedText) return;
    try {
      await navigator.clipboard.writeText(decodedText);
      setCopiedKey('decoded');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1500);
      setStatus(isZh ? '解析文本已复制' : 'Decoded text copied');
    } catch {
      setStatus(isZh ? '复制失败' : 'Copy failed');
    }
  };

  const ecLabels: Record<ErrorCorrectionLevel, string> = {
    L: isZh ? 'L (~7%)' : 'L (~7%)',
    M: isZh ? 'M (~15%)' : 'M (~15%)',
    Q: isZh ? 'Q (~25%)' : 'Q (~25%)',
    H: isZh ? 'H (~30%)' : 'H (~30%)',
  };

  const eyeLabels: Record<EyePattern, string> = {
    square: isZh ? '方形' : 'Square',
    rounded: isZh ? '圆角' : 'Rounded',
    circle: isZh ? '圆形' : 'Circle',
    diamond: isZh ? '菱形' : 'Diamond',
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[12px]">
          <button
            type="button"
            onClick={() => setMode('generate')}
            className={`inline-flex h-7 items-center gap-1.5 rounded px-3 font-medium transition ${
              mode === 'generate'
                ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>{isZh ? '生成二维码' : 'Generate QR'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('decode')}
            className={`inline-flex h-7 items-center gap-1.5 rounded px-3 font-medium transition ${
              mode === 'decode'
                ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ScanLine className="h-3.5 w-3.5" />
            <span>{isZh ? '解析二维码' : 'Decode QR'}</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          {statusMessage && (
            <span className="font-medium text-[var(--status-connected)]">{statusMessage}</span>
          )}
        </div>
      </div>

      {/* Body */}
      {mode === 'generate' ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)]">
          {/* Left: Styling & Config */}
          <aside className="flex flex-col gap-3 overflow-y-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 lg:border-r lg:border-b-0">
            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                {isZh ? '容错等级 (ECC)' : 'Error Correction'}
              </div>
              <div className="grid grid-cols-4 gap-1">
                {EC_LEVELS.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setEcLevel(lvl)}
                    className={`h-7 rounded border text-[11px] font-medium transition ${
                      ecLevel === lvl
                        ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                        : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {ecLabels[lvl]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                <span>{isZh ? '尺寸 (px)' : 'Size (px)'}</span>
                <span className="font-mono-tabular text-[var(--text-primary)]">{size} px</span>
              </div>
              <input
                type="range"
                min={160}
                max={1000}
                step={20}
                value={size}
                onChange={(e) => setSize(Number(e.target.value))}
                className="w-full accent-[var(--accent-primary)]"
              />
              <div className="mt-1 flex flex-wrap gap-1">
                {SIZE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSize(preset)}
                    className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] ${
                      size === preset
                        ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                        : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                <span>{isZh ? '静区边距 (模块)' : 'Quiet Margin'}</span>
                <span className="font-mono-tabular text-[var(--text-primary)]">{margin}</span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                step={1}
                value={margin}
                onChange={(e) => setMargin(Number(e.target.value))}
                className="w-full accent-[var(--accent-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                <span>{isZh ? '前景色' : 'Foreground'}</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={foregroundColor}
                    onChange={(e) => setForegroundColor(e.target.value)}
                    className="h-7 w-8 cursor-pointer rounded border border-[var(--border-default)] bg-transparent p-0.5"
                  />
                  <input
                    type="text"
                    value={foregroundColor}
                    onChange={(e) => setForegroundColor(e.target.value)}
                    className="h-7 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 font-mono-tabular text-[11px] text-[var(--text-primary)]"
                  />
                </div>
              </label>

              <label className="flex flex-col gap-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                <span>{isZh ? '背景色' : 'Background'}</span>
                <div className="flex items-center gap-1.5">
                  <input
                    type="color"
                    value={backgroundColor}
                    onChange={(e) => setBackgroundColor(e.target.value)}
                    className="h-7 w-8 cursor-pointer rounded border border-[var(--border-default)] bg-transparent p-0.5"
                  />
                  <input
                    type="text"
                    value={backgroundColor}
                    onChange={(e) => setBackgroundColor(e.target.value)}
                    className="h-7 min-w-0 flex-1 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 font-mono-tabular text-[11px] text-[var(--text-primary)]"
                  />
                </div>
              </label>
            </div>

            <div>
              <div className="mb-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                {isZh ? '定位码眼样式' : 'Finder Eye Pattern'}
              </div>
              <div className="grid grid-cols-4 gap-1">
                {EYE_PATTERNS.map((pat) => (
                  <button
                    key={pat}
                    type="button"
                    onClick={() => setEyePattern(pat)}
                    className={`h-7 rounded border text-[11px] transition ${
                      eyePattern === pat
                        ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    {eyeLabels[pat]}
                  </button>
                ))}
              </div>
            </div>

            {/* Center Logo */}
            <div className="rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-2.5">
              <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                <span>{isZh ? '中心 Logo 图标' : 'Center Logo'}</span>
                {logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setLogoDataUrl(undefined)}
                    className="inline-flex items-center gap-0.5 text-[10px] text-[var(--status-error)] hover:underline"
                  >
                    <X className="h-3 w-3" />
                    <span>{isZh ? '移除' : 'Remove'}</span>
                  </button>
                )}
              </div>

              <input
                ref={logoInputRef}
                type="file"
                accept="image/*"
                onChange={handleLogoUpload}
                className="hidden"
              />

              <div className="flex items-center gap-2.5">
                {logoDataUrl && (
                  <img
                    src={logoDataUrl}
                    alt="logo"
                    className="h-10 w-10 rounded border border-[var(--border-default)] object-contain"
                  />
                )}
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>
                    {logoDataUrl
                      ? isZh
                        ? '更换 Logo'
                        : 'Replace Logo'
                      : isZh
                        ? '上传 Logo 图片'
                        : 'Upload Logo'}
                  </span>
                </button>
              </div>

              {logoDataUrl && (
                <div className="mt-2">
                  <div className="mb-0.5 flex justify-between text-[10px] text-[var(--text-muted)]">
                    <span>{isZh ? 'Logo 占比' : 'Logo Ratio'}</span>
                    <span className="font-mono-tabular">{Math.round(logoSizeRatio * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0.12}
                    max={0.35}
                    step={0.02}
                    value={logoSizeRatio}
                    onChange={(e) => setLogoSizeRatio(Number(e.target.value))}
                    className="w-full accent-[var(--accent-primary)]"
                  />
                </div>
              )}
            </div>
          </aside>

          {/* Center: Content Input */}
          <section className="flex min-h-0 flex-col border-b border-[var(--border-subtle)] lg:border-r lg:border-b-0">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                  {isZh ? '编码内容' : 'Payload Content'}
                </span>
                <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setIsHex(false)}
                    className={`rounded px-2 py-0.5 ${
                      !isHex
                        ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    TEXT
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsHex(true)}
                    className={`rounded px-2 py-0.5 ${
                      isHex
                        ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    HEX
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setText('')}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Trash2 className="h-3 w-3" />
                <span>{isZh ? '清空' : 'Clear'}</span>
              </button>
            </div>

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              placeholder={
                isHex
                  ? isZh
                    ? '输入原始 HEX 字节（如 48 65 6C 6C 6F 或 0x48 0x65）…'
                    : 'Enter raw HEX bytes (e.g. 48 65 6C 6C 6F)…'
                  : isZh
                    ? '输入网址、序列号、配置文本或任意 UTF-8 字符串…'
                    : 'Enter URL, serial number, config, or any UTF-8 text…'
              }
              className="min-h-[180px] w-full flex-1 resize-none border-0 bg-[var(--bg-input)] p-3 font-mono-tabular text-[13px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />

            {genError && (
              <div className="flex items-center gap-2 border-t border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{genError}</span>
              </div>
            )}
          </section>

          {/* Right: Live Preview & Export */}
          <section className="flex min-h-0 flex-col bg-[var(--bg-app)]">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                {isZh ? '实时预览与导出' : 'Live Preview & Export'}
              </span>
              {generatedDataUrl && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleCopyQrImage()}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    {copiedKey === 'qr-img' ? (
                      <Check className="h-3 w-3 text-[var(--status-connected)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{isZh ? '复制' : 'Copy'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPng()}
                    className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
                  >
                    <Download className="h-3 w-3" />
                    <span>PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportSvg()}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-2 text-[11px] font-medium text-[var(--accent-primary)] hover:opacity-90"
                  >
                    <FileCode2 className="h-3 w-3" />
                    <span>SVG</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-1 flex-col items-center justify-center gap-3 overflow-auto p-6">
              {generatedDataUrl ? (
                <>
                  <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-panel)] p-3 shadow-md">
                    <img
                      src={generatedDataUrl}
                      alt="Generated QR Code"
                      className="max-h-[340px] max-w-full rounded object-contain"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    <span>
                      {size} × {size} px
                    </span>
                    <span>·</span>
                    <span>ECC {ecLevel}</span>
                    <span>·</span>
                    <span>{eyeLabels[eyePattern]}</span>
                    {isHex && (
                      <>
                        <span>·</span>
                        <span className="text-[var(--accent-cyan)]">RAW BYTES</span>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-2 text-center text-[var(--text-muted)]">
                  <QrCode className="h-10 w-10 opacity-35" />
                  <span className="text-[12px]">
                    {isZh ? '输入内容即可实时生成二维码' : 'Type content to generate QR code live'}
                  </span>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : (
        /* DECODE MODE */
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-2">
          {/* Left: Dropzone / Upload / Paste */}
          <section className="flex min-h-0 flex-col border-b border-[var(--border-subtle)] md:border-r md:border-b-0">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                {isZh ? '上传 / 拖拽 / 粘贴二维码图片 (Ctrl+V)' : 'Upload / Drop / Paste QR Image (Ctrl+V)'}
              </span>
              {decodePreviewUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setDecodePreviewUrl(null);
                    setDecodeFileName('');
                    setDecodedText('');
                    setDecodeError('');
                  }}
                  className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{isZh ? '清空' : 'Clear'}</span>
                </button>
              )}
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void processDecodeFile(file);
              }}
              className="flex flex-1 flex-col items-center justify-center p-6"
            >
              <input
                ref={decodeInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void processDecodeFile(file);
                  e.target.value = '';
                }}
                className="hidden"
              />

              <div
                onClick={() => decodeInputRef.current?.click()}
                className={`flex w-full max-w-md cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 transition ${
                  isDragging
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-soft)]'
                    : 'border-[var(--border-strong)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary-border)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                {decodePreviewUrl ? (
                  <>
                    <img
                      src={decodePreviewUrl}
                      alt={decodeFileName || 'QR image'}
                      className="max-h-64 max-w-full rounded border border-[var(--border-default)] object-contain"
                    />
                    <span className="font-mono-tabular text-[11px] text-[var(--text-secondary)]">
                      {decodeFileName}
                    </span>
                    <span className="text-[11px] text-[var(--accent-primary)]">
                      {isZh
                        ? '点击、拖拽或按 Ctrl+V 替换图片'
                        : 'Click, drop, or press Ctrl+V to replace'}
                    </span>
                  </>
                ) : (
                  <>
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]">
                      <ImageIcon className="h-5 w-5" />
                    </div>
                    <div className="text-center">
                      <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        {isZh
                          ? '拖拽图片到此处、点击上传，或直接 Ctrl+V 粘贴截图'
                          : 'Drop an image, click to browse, or press Ctrl+V to paste'}
                      </div>
                      <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                        {isZh ? '基于 jsQR 自动识别（支持反色二维码）' : 'Powered by jsQR (supports inverted QR codes)'}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {decodeError && (
              <div className="flex items-center gap-2 border-t border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{decodeError}</span>
              </div>
            )}
          </section>

          {/* Right: Decoded Text */}
          <section className="flex min-h-0 flex-col">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                {isZh ? '解析结果' : 'Decoded Result'}
              </span>
              <button
                type="button"
                disabled={!decodedText}
                onClick={() => void handleCopyDecoded()}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
              >
                {copiedKey === 'decoded' ? (
                  <Check className="h-3 w-3 text-[var(--status-connected)]" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span>
                  {copiedKey === 'decoded'
                    ? isZh
                      ? '已复制'
                      : 'Copied'
                    : isZh
                      ? '复制内容'
                      : 'Copy'}
                </span>
              </button>
            </div>

            <textarea
              readOnly
              value={
                decoding
                  ? isZh
                    ? '正在识别二维码…'
                    : 'Decoding QR code…'
                  : decodedText
              }
              placeholder={
                isZh
                  ? '上传或粘贴二维码图片后，解析文本将显示在此处…'
                  : 'Decoded QR content will appear here…'
              }
              spellCheck={false}
              className="min-h-[200px] w-full flex-1 resize-none border-0 bg-[var(--bg-surface)] p-3 font-mono-tabular text-[13px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
          </section>
        </div>
      )}
    </div>
  );
};

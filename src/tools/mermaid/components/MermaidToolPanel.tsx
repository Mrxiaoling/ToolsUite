import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import mermaid from "mermaid";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  History,
  Image as ImageIcon,
  Maximize2,
  Play,
  Plus,
  RotateCcw,
  Share2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import { CodeEditor } from "@/components/common/CodeEditor";
import { useI18nStore } from "@/core/i18n";
import { useThemeStore } from "@/core/theme/useThemeStore";
import { consumeMermaidImport, useToolBridgeStore } from "@/core/tool-bridge";
import {
  buildKrokiUrl,
  buildMarkdownImageLink,
  buildMermaidInkUrl,
  buildMermaidLiveUrl,
  extractMermaidErrorMeta,
  flowchartCurveOptions,
  mermaidExamples,
  mermaidThemeOptions,
  parseAndSanitizeSvg,
  type MermaidErrorMeta,
  type MermaidTheme
} from "../logic/index";

export interface MermaidToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type ThemeSelection = "auto" | MermaidTheme;
type FlowchartCurve = (typeof flowchartCurveOptions)[number];

interface MermaidHistoryEntry {
  id: string;
  code: string;
  preview: string;
  createdAt: string;
}

const HISTORY_STORAGE_KEY = "embedded-utils.mermaid.history.v1";
const HISTORY_LIMIT = 12;

interface QuickSnippet {
  id: string;
  labelZh: string;
  labelEn: string;
  snippet: string;
}

const QUICK_SNIPPETS: QuickSnippet[] = [
  { id: "node", labelZh: "+ 流程节点", labelEn: "+ Process", snippet: "  StepX[Process Step]" },
  { id: "decision", labelZh: "+ 判断分支", labelEn: "+ Decision", snippet: "  CondX{Condition?}\n  CondX -->|Yes| YesNode[OK]\n  CondX -->|No| NoNode[Retry]" },
  { id: "subgraph", labelZh: "+ 子图", labelEn: "+ Subgraph", snippet: "  subgraph Module\n    SubA[Init] --> SubB[Run]\n  end" },
  { id: "seq", labelZh: "+ 时序消息", labelEn: "+ Msg", snippet: "  A->>B: Request\n  B-->>A: Response" },
  { id: "note", labelZh: "+ 注释", labelEn: "+ Note", snippet: "  %% Note: add description here" }
];

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function triggerBrowserDownload(filename: string, data: BlobPart, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function describeError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return String(err);
}

function loadHistory(): MermaidHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MermaidHistoryEntry =>
        Boolean(item && typeof item.id === "string" && typeof item.code === "string" && typeof item.preview === "string")
    );
  } catch {
    return [];
  }
}

function saveHistory(entries: MermaidHistoryEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore quota errors
  }
}

function buildPreviewText(source: string): string {
  const compact = source.replace(/\s+/g, " ").trim();
  return compact.length > 76 ? `${compact.slice(0, 76)}…` : compact;
}

function parseSvgDimensions(svg: SVGSVGElement): { width: number; height: number } {
  const vb = svg.getAttribute("viewBox");
  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      return { width: parts[2], height: parts[3] };
    }
  }
  const rect = svg.getBoundingClientRect();
  return {
    width: Math.max(320, Math.round(rect.width || 800)),
    height: Math.max(240, Math.round(rect.height || 520))
  };
}

function serializeStandaloneMermaidSvg(svg: SVGSVGElement, background: string): { markup: string; width: number; height: number } {
  const { width, height } = parseSvgDimensions(svg);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  if (!clone.getAttribute("viewBox")) {
    clone.setAttribute("viewBox", `0 0 ${width} ${height}`);
  }

  const bgRect = clone.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect");
  bgRect.setAttribute("x", "0");
  bgRect.setAttribute("y", "0");
  bgRect.setAttribute("width", "100%");
  bgRect.setAttribute("height", "100%");
  bgRect.setAttribute("fill", background);
  clone.insertBefore(bgRect, clone.firstChild);

  return {
    markup: new XMLSerializer().serializeToString(clone),
    width,
    height
  };
}

async function svgToPngDataUrl(markup: string, width: number, height: number, scale: number, background: string): Promise<string> {
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const img = new Image();
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Failed to rasterize SVG"));
    });
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function dataUrlToBlobBytes(dataUrl: string): ArrayBuffer {
  const idx = dataUrl.indexOf(",");
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  const bin = atob(b64);
  const buffer = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i += 1) {
    view[i] = bin.charCodeAt(i);
  }
  return buffer;
}

export const MermaidToolPanel: React.FC<MermaidToolPanelProps> = ({
  sessionId,
  isActive: _isActive,
  onTitleChange: _onTitleChange
}) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const appTheme = useThemeStore((s) => s.theme);
  const isDark = appTheme === "dark";

  const pendingMermaidImport = useToolBridgeStore((s) => s.pendingMermaidImport);

  const [code, setCode] = useState(mermaidExamples[0]?.code ?? "flowchart TD\n  A[Start] --> B[End]");
  const [selectedExampleId, setSelectedExampleId] = useState(mermaidExamples[0]?.id ?? "flowchart");
  const [themeSelection, setThemeSelection] = useState<ThemeSelection>("auto");
  const [curve, setCurve] = useState<FlowchartCurve>("basis");
  const [isRendering, setIsRendering] = useState(false);
  const [renderError, setRenderError] = useState<MermaidErrorMeta | null>(null);
  const [hasRenderedSvg, setHasRenderedSvg] = useState(false);

  // Zoom / pan state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragStateRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number } | null>(null);

  // Overlays & status
  const [shareOpen, setShareOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<MermaidHistoryEntry[]>(() => loadHistory());
  const [statusNote, setStatusNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const svgContainerRef = useRef<HTMLDivElement | null>(null);
  const renderCounterRef = useRef(0);
  const statusTimerRef = useRef<number | null>(null);

  const effectiveMermaidTheme: MermaidTheme =
    themeSelection === "auto" ? (isDark ? "dark" : "default") : themeSelection;

  const showStatus = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    setStatusNote({ kind, text });
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setStatusNote(null);
      statusTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  const recordHistory = useCallback((source: string) => {
    const trimmed = source.trim();
    if (!trimmed) return;
    setHistoryEntries((prev) => {
      if (prev[0]?.code === source) return prev;
      const entry: MermaidHistoryEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        code: source,
        preview: buildPreviewText(source),
        createdAt: new Date().toLocaleTimeString()
      };
      const next = [entry, ...prev.filter((item) => item.code !== source)].slice(0, HISTORY_LIMIT);
      saveHistory(next);
      return next;
    });
  }, []);

  // Auto-consume pending imports from Draw.io or Offline Flow via tool-bridge
  useEffect(() => {
    if (!pendingMermaidImport) return;
    const imported = consumeMermaidImport();
    if (!imported) return;
    setCode(imported.code);
    recordHistory(imported.code);
    showStatus(
      isZh
        ? `已导入来自 ${imported.source} 的 Mermaid 代码`
        : `Imported Mermaid diagram from ${imported.source}`
    );
  }, [pendingMermaidImport, isZh, recordHistory, showStatus]);

  const fitView = useCallback(() => {
    const viewport = viewportRef.current;
    const svg = svgContainerRef.current?.querySelector("svg");
    if (!viewport || !svg) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const vpRect = viewport.getBoundingClientRect();
    const { width: svgW, height: svgH } = parseSvgDimensions(svg);
    if (vpRect.width <= 0 || vpRect.height <= 0 || svgW <= 0 || svgH <= 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const pad = 36;
    const fitScale = Math.min((vpRect.width - pad) / svgW, (vpRect.height - pad) / svgH, 1.5);
    setZoom(Math.max(0.2, Math.min(2.5, Number(fitScale.toFixed(2)))));
    setPan({ x: 0, y: 0 });
  }, []);

  const renderDiagram = useCallback(
    async (source: string, themeMode: MermaidTheme, curveMode: FlowchartCurve) => {
      const container = svgContainerRef.current;
      if (!container) return;

      const trimmed = source.trim();
      if (!trimmed) {
        container.replaceChildren();
        setHasRenderedSvg(false);
        setRenderError(null);
        return;
      }

      const token = (renderCounterRef.current += 1);
      setIsRendering(true);
      try {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: themeMode,
          flowchart: {
            curve: curveMode
          }
        });

        const safeSession = sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
        const renderId = `mmd_${safeSession}_${token}`;
        const { svg } = await mermaid.render(renderId, trimmed);
        if (token !== renderCounterRef.current) return;

        // Clean up any detached temporary element mermaid might leave behind
        document.getElementById(`d${renderId}`)?.remove();

        const cleanSvg = parseAndSanitizeSvg(svg, document);
        if (!cleanSvg) {
          throw new Error(isZh ? "生成的 SVG 结构无效" : "Generated SVG markup is invalid");
        }
        cleanSvg.style.maxWidth = "none";
        cleanSvg.style.height = "auto";
        container.replaceChildren(cleanSvg);
        setHasRenderedSvg(true);
        setRenderError(null);
      } catch (err) {
        if (token !== renderCounterRef.current) return;
        setRenderError(extractMermaidErrorMeta(err, source));
      } finally {
        if (token === renderCounterRef.current) {
          setIsRendering(false);
        }
      }
    },
    [sessionId, isZh]
  );

  // Debounced live render
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void renderDiagram(code, effectiveMermaidTheme, curve);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [code, effectiveMermaidTheme, curve, renderDiagram]);

  // Debounced history auto-save when valid
  useEffect(() => {
    if (renderError || !code.trim()) return;
    const timer = window.setTimeout(() => {
      recordHistory(code);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [code, renderError, recordHistory]);

  const handleSelectExample = (exampleId: string) => {
    const ex = mermaidExamples.find((item) => item.id === exampleId);
    if (!ex) return;
    setSelectedExampleId(exampleId);
    setCode(ex.code);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleInsertSnippet = (snippet: string) => {
    setCode((prev) => `${prev.replace(/\s*$/, "")}\n${snippet}\n`);
  };

  const handleCopyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
      showStatus(isZh ? `已复制 ${label}` : `Copied ${label}`);
    } catch (err) {
      showStatus(describeError(err), "err");
    }
  };

  const handleExportSvg = async () => {
    const svg = svgContainerRef.current?.querySelector("svg");
    if (!svg) {
      showStatus(isZh ? "暂无可导出的图表" : "No rendered diagram to export", "err");
      return;
    }
    try {
      const bg = isDark ? "#131821" : "#ffffff";
      const { markup } = serializeStandaloneMermaidSvg(svg, bg);
      const defaultName = `mermaid-${selectedExampleId || "diagram"}.svg`;
      if (!isTauriRuntime()) {
        triggerBrowserDownload(defaultName, markup, "image/svg+xml;charset=utf-8");
        showStatus(isZh ? `已下载 ${defaultName}` : `Downloaded ${defaultName}`);
        return;
      }
      const targetPath = await save({
        defaultPath: defaultName,
        filters: [{ name: "SVG Image", extensions: ["svg"] }]
      });
      if (!targetPath) return;
      await invoke("tu_write_text_file", { path: targetPath, content: markup });
      showStatus(isZh ? "SVG 已导出" : "SVG exported");
    } catch (err) {
      showStatus(describeError(err), "err");
    }
  };

  const handleExportPng = async () => {
    const svg = svgContainerRef.current?.querySelector("svg");
    if (!svg) {
      showStatus(isZh ? "暂无可导出的图表" : "No rendered diagram to export", "err");
      return;
    }
    try {
      const bg = isDark ? "#131821" : "#ffffff";
      const { markup, width, height } = serializeStandaloneMermaidSvg(svg, bg);
      const dataUrl = await svgToPngDataUrl(markup, width, height, 2, bg);
      const defaultName = `mermaid-${selectedExampleId || "diagram"}.png`;
      if (!isTauriRuntime()) {
        triggerBrowserDownload(defaultName, dataUrlToBlobBytes(dataUrl), "image/png");
        showStatus(isZh ? `已下载 ${defaultName}` : `Downloaded ${defaultName}`);
        return;
      }
      const targetPath = await save({
        defaultPath: defaultName,
        filters: [{ name: "PNG Image", extensions: ["png"] }]
      });
      if (!targetPath) return;
      await invoke<number>("waveform_export_png", { path: targetPath, base64Png: dataUrl });
      showStatus(isZh ? "PNG (2x) 已导出" : "PNG (2x) exported");
    } catch (err) {
      showStatus(describeError(err), "err");
    }
  };

  // Pan & Wheel Zoom handlers
  const handleWheel = (event: React.WheelEvent) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    setZoom((prev) => Math.max(0.15, Math.min(4, Number((prev * factor).toFixed(2)))));
  };

  const handlePointerDown = (event: React.PointerEvent) => {
    if (event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    dragStateRef.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      origX: pan.x,
      origY: pan.y
    };
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    const state = dragStateRef.current;
    if (!state?.active) return;
    setPan({
      x: state.origX + (event.clientX - state.startX),
      y: state.origY + (event.clientY - state.startY)
    });
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
  };

  const shareLinks = useMemo(() => {
    if (!shareOpen) return null;
    const krokiSvg = buildKrokiUrl(code, "svg");
    const inkImg = buildMermaidInkUrl(code, effectiveMermaidTheme, "img");
    const liveUrl = buildMermaidLiveUrl(code, effectiveMermaidTheme);
    const mdImg = buildMarkdownImageLink(krokiSvg, "Mermaid Diagram");
    return { krokiSvg, inkImg, liveUrl, mdImg };
  }, [shareOpen, code, effectiveMermaidTheme]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={selectedExampleId}
            onChange={(e) => handleSelectExample(e.target.value)}
            aria-label={isZh ? "图表模板" : "Diagram Template"}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)]"
          >
            {mermaidExamples.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {isZh ? ex.title : ex.titleEn}
              </option>
            ))}
          </select>

          <select
            value={themeSelection}
            onChange={(e) => setThemeSelection(e.target.value as ThemeSelection)}
            title={isZh ? "图表配色主题" : "Mermaid diagram theme"}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="auto">{isZh ? "主题：跟随界面" : "Theme: Auto"}</option>
            {mermaidThemeOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={curve}
            onChange={(e) => setCurve(e.target.value as FlowchartCurve)}
            title={isZh ? "流程图连线曲线" : "Flowchart edge curve"}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-secondary)]"
          >
            {flowchartCurveOptions.map((opt) => (
              <option key={opt} value={opt}>
                {isZh ? `曲线: ${opt}` : `Curve: ${opt}`}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void renderDiagram(code, effectiveMermaidTheme, curve)}
            className="inline-flex h-7 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
          >
            <Play className="h-3 w-3" />
            <span>{isZh ? "渲染" : "Render"}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopyText("code", code, "Mermaid")}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {copiedKey === "code" ? <Check className="h-3.5 w-3.5 text-[var(--status-connected)]" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{isZh ? "复制代码" : "Copy Code"}</span>
          </button>

          <button
            type="button"
            onClick={() => setShareOpen((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs transition-colors ${
              shareOpen
                ? "border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-link)]"
                : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>{isZh ? "分享链接" : "Share"}</span>
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs transition-colors ${
              historyOpen
                ? "border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-link)]"
                : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <History className="h-3.5 w-3.5" />
            <span>{isZh ? `历史 (${historyEntries.length})` : `History (${historyEntries.length})`}</span>
          </button>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-default)]" />

          <button
            type="button"
            disabled={!hasRenderedSvg}
            onClick={() => void handleExportSvg()}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>SVG</span>
          </button>

          <button
            type="button"
            disabled={!hasRenderedSvg}
            onClick={() => void handleExportPng()}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>PNG</span>
          </button>
        </div>
      </header>

      {/* Status Toast Strip */}
      {statusNote && (
        <div
          className={`flex shrink-0 items-center justify-between border-b px-3 py-1 text-xs ${
            statusNote.kind === "err"
              ? "border-[var(--status-error)] bg-[var(--status-error-bg)] text-[var(--status-error)]"
              : "border-[var(--border-subtle)] bg-[var(--status-connected-bg)] text-[var(--status-connected)]"
          }`}
        >
          <span className="truncate">{statusNote.text}</span>
          <button type="button" onClick={() => setStatusNote(null)} className="opacity-75 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Share Links Drawer */}
      {shareOpen && shareLinks && (
        <div className="grid shrink-0 grid-cols-1 gap-2 border-b border-[var(--border-default)] bg-[var(--bg-panel)] px-3 py-2 text-xs md:grid-cols-3">
          {[
            { key: "kroki", label: "Kroki SVG URL", value: shareLinks.krokiSvg },
            { key: "md", label: "Markdown Image", value: shareLinks.mdImg },
            { key: "live", label: "Mermaid.live Edit URL", value: shareLinks.liveUrl }
          ].map((item) => (
            <div
              key={item.key}
              className="flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
            >
              <span className="shrink-0 text-[11px] font-medium text-[var(--text-muted)]">{item.label}</span>
              <input
                readOnly
                value={item.value}
                className="font-mono-tabular min-w-0 flex-1 bg-transparent text-[11px] text-[var(--text-secondary)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void handleCopyText(item.key, item.value, item.label)}
                className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                title={isZh ? "复制" : "Copy"}
              >
                {copiedKey === item.key ? <Check className="h-3.5 w-3.5 text-[var(--status-connected)]" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
              {item.key !== "md" && (
                <a
                  href={item.value}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-link)]"
                  title={isZh ? "在浏览器中打开" : "Open in browser"}
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Main Split Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Editor Pane */}
        <section className="flex w-[44%] min-w-[300px] max-w-[620px] flex-col border-r border-[var(--border-default)] bg-[var(--bg-panel)]">
          {/* Quick Insert Bar */}
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <span className="mr-1 text-[11px] font-medium text-[var(--text-muted)]">
              {isZh ? "快捷插入:" : "Insert:"}
            </span>
            {QUICK_SNIPPETS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleInsertSnippet(item.snippet)}
                className="inline-flex h-6 items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-primary-border)] hover:text-[var(--text-primary)]"
              >
                <Plus className="h-2.5 w-2.5" />
                <span>{(isZh ? item.labelZh : item.labelEn).replace(/^\+\s*/, "")}</span>
              </button>
            ))}
          </div>

          {/* CodeEditor */}
          <div className="flex min-h-0 flex-1 flex-col p-2">
            <CodeEditor
              value={code}
              onChange={setCode}
              errorLine={renderError?.line ?? null}
              placeholder={isZh ? "输入 Mermaid 图表源码…" : "Enter Mermaid diagram syntax…"}
              ariaLabel="Mermaid code editor"
              className="min-h-0 flex-1"
              minHeight="200px"
            />
          </div>

          {/* Parse Error Panel */}
          {renderError && (
            <div className="shrink-0 border-t border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-xs text-[var(--status-error)]">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {renderError.line
                    ? isZh
                      ? `第 ${renderError.line} 行${renderError.column ? ` 第 ${renderError.column} 列` : ""}：${renderError.message}`
                      : `Line ${renderError.line}${renderError.column ? `, Col ${renderError.column}` : ""}: ${renderError.message}`
                    : renderError.message}
                </span>
              </div>
              {renderError.snippet && (
                <pre className="font-mono-tabular mt-1 overflow-x-auto rounded bg-[var(--bg-input)] px-2 py-1 text-[11px] text-[var(--text-primary)]">
                  {renderError.snippet}
                  {renderError.pointer ? `\n${renderError.pointer}` : ""}
                </pre>
              )}
            </div>
          )}
        </section>

        {/* Right Preview Pane */}
        <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-surface)]">
          {/* Preview Controls Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5 text-xs">
            <div className="flex items-center gap-2 text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">
                {isZh ? "实时预览" : "Live Preview"}
              </span>
              <span className="font-mono-tabular rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                {Math.round(zoom * 100)}%
              </span>
              {isRendering && (
                <span className="text-[11px] text-[var(--accent-primary)]">
                  {isZh ? "渲染中…" : "Rendering…"}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.15, Number((z - 0.15).toFixed(2))))}
                title={isZh ? "缩小" : "Zoom Out"}
                className="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.15).toFixed(2))))}
                title={isZh ? "放大" : "Zoom In"}
                className="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={fitView}
                title={isZh ? "自适应画布" : "Fit to View"}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <Maximize2 className="h-3 w-3" />
                <span>{isZh ? "适应" : "Fit"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                title={isZh ? "重置 100%" : "Reset 100%"}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>100%</span>
              </button>
            </div>
          </div>

          {/* Interactive Pan/Zoom Canvas */}
          <div
            ref={viewportRef}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="relative flex min-h-0 flex-1 cursor-grab items-center justify-center overflow-hidden active:cursor-grabbing"
          >
            <div
              ref={svgContainerRef}
              className="flex items-center justify-center p-6 transition-transform duration-75 will-change-transform"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center center"
              }}
            />
            {!hasRenderedSvg && !isRendering && !renderError && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-[var(--text-muted)]">
                {isZh ? "在左侧输入 Mermaid 代码即可实时预览" : "Enter Mermaid syntax on the left to preview"}
              </div>
            )}
          </div>
        </section>

        {/* Optional History Sidebar */}
        {historyOpen && (
          <aside className="flex w-[250px] shrink-0 flex-col border-l border-[var(--border-default)] bg-[var(--bg-panel)]">
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">
                {isZh ? "历史记录" : "History"}
              </span>
              <div className="flex items-center gap-1">
                {historyEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryEntries([]);
                      saveHistory([]);
                    }}
                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--status-error)]"
                    title={isZh ? "清空历史" : "Clear history"}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
              {historyEntries.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  {isZh ? "暂无历史记录" : "No history yet"}
                </div>
              ) : (
                historyEntries.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => setCode(entry.code)}
                    className="flex w-full flex-col gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-left transition-colors hover:border-[var(--accent-primary-border)] hover:bg-[var(--bg-hover)]"
                  >
                    <span className="font-mono-tabular line-clamp-2 text-[11px] text-[var(--text-primary)]">
                      {entry.preview}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">{entry.createdAt}</span>
                  </button>
                ))
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};

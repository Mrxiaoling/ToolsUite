import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  Download,
  FilePlus2,
  FolderOpen,
  Image as ImageIcon,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Save,
  Sparkles,
  Wifi
} from "lucide-react";
import { useI18nStore } from "@/core/i18n";
import { useThemeStore } from "@/core/theme/useThemeStore";
import { pushMermaidImport, requestOpenTool } from "@/core/tool-bridge";
import {
  convertDrawioXmlToMermaid,
  type DrawioExportFormat,
  type DrawioPendingExport,
  type DrawioRecentFile,
  type DrawioSnapshot
} from "../logic/index";

export interface DrawioToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

const DRAWIO_ALLOWED_ORIGINS = new Set(["https://embed.diagrams.net", "https://app.diagrams.net"]);
const SNAPSHOT_STORAGE_KEY = "embedded-utils.drawio.snapshot.v1";
const RECENT_STORAGE_KEY = "embedded-utils.drawio.recent.v1";
const RECENT_LIMIT = 8;
const UNTITLED_FILENAME = "untitled.drawio";

const EMPTY_DRAWIO_XML = `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="app.diagrams.net" version="24.7.17">
  <diagram id="page-1" name="Page-1">
    <mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="827" math="0" shadow="0">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;

interface DrawioMessage {
  event?: string;
  xml?: string;
  data?: string;
  error?: string;
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function triggerBrowserDownload(filename: string, data: BlobPart, mime: string): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function ensureExtension(path: string, ext: string): string {
  const suffix = ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return path.toLowerCase().endsWith(suffix) ? path : `${path}${suffix}`;
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || UNTITLED_FILENAME;
}

function dataUriToText(dataUri: string): string {
  const idx = dataUri.indexOf(",");
  if (idx < 0) return dataUri;
  const header = dataUri.slice(0, idx);
  const payload = dataUri.slice(idx + 1);
  if (header.includes(";base64")) {
    const bin = atob(payload);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  return decodeURIComponent(payload);
}

function dataUriToArrayBuffer(dataUri: string): ArrayBuffer {
  const idx = dataUri.indexOf(",");
  const payload = idx >= 0 ? dataUri.slice(idx + 1) : dataUri;
  const bin = atob(payload);
  const buffer = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < bin.length; i += 1) {
    view[i] = bin.charCodeAt(i);
  }
  return buffer;
}

function loadSnapshot(): DrawioSnapshot {
  if (typeof window === "undefined") {
    return { xml: EMPTY_DRAWIO_XML, filePath: null, fileName: UNTITLED_FILENAME, updatedAt: "" };
  }
  try {
    const raw = window.localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) {
      return { xml: EMPTY_DRAWIO_XML, filePath: null, fileName: UNTITLED_FILENAME, updatedAt: "" };
    }
    const parsed = JSON.parse(raw) as Partial<DrawioSnapshot>;
    return {
      xml: typeof parsed.xml === "string" && parsed.xml.trim() ? parsed.xml : EMPTY_DRAWIO_XML,
      filePath: typeof parsed.filePath === "string" ? parsed.filePath : null,
      fileName: typeof parsed.fileName === "string" && parsed.fileName.trim() ? parsed.fileName : UNTITLED_FILENAME,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : ""
    };
  } catch {
    return { xml: EMPTY_DRAWIO_XML, filePath: null, fileName: UNTITLED_FILENAME, updatedAt: "" };
  }
}

function loadRecentFiles(): DrawioRecentFile[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is DrawioRecentFile =>
        Boolean(item && typeof item.path === "string" && typeof item.name === "string" && typeof item.updatedAt === "string")
    );
  } catch {
    return [];
  }
}

function parseMessagePayload(data: unknown): DrawioMessage | null {
  if (typeof data === "string") {
    try {
      return JSON.parse(data) as DrawioMessage;
    } catch {
      return null;
    }
  }
  if (typeof data === "object" && data !== null) {
    return data as DrawioMessage;
  }
  return null;
}

export const DrawioToolPanel: React.FC<DrawioToolPanelProps> = ({
  sessionId: _sessionId,
  isActive: _isActive,
  onTitleChange
}) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const theme = useThemeStore((s) => s.theme);
  const isDark = theme === "dark";

  const initial = useMemo(() => loadSnapshot(), []);
  const [currentXml, setCurrentXml] = useState(initial.xml);
  const [currentFilePath, setCurrentFilePath] = useState<string | null>(initial.filePath);
  const [currentFileName, setCurrentFileName] = useState(initial.fileName || UNTITLED_FILENAME);
  const [dirty, setDirty] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const [frameReloadKey, setFrameReloadKey] = useState(0);
  const [sideOpen, setSideOpen] = useState(false);
  const [recentFiles, setRecentFiles] = useState<DrawioRecentFile[]>(() => loadRecentFiles());
  const [generatedMermaid, setGeneratedMermaid] = useState("");
  const [conversionWarnings, setConversionWarnings] = useState<string[]>([]);
  const [statusMessage, setStatusMessage] = useState(
    isZh ? "正在初始化 draw.io 编辑器…" : "Initializing draw.io editor…"
  );
  const [copiedMermaid, setCopiedMermaid] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingSaveAsRef = useRef(false);
  const pendingExportRef = useRef<DrawioPendingExport | null>(null);
  const currentXmlRef = useRef(currentXml);
  currentXmlRef.current = currentXml;
  const currentFilePathRef = useRef(currentFilePath);
  currentFilePathRef.current = currentFilePath;
  const currentFileNameRef = useRef(currentFileName);
  currentFileNameRef.current = currentFileName;

  const embedUrl = useMemo(() => {
    const darkParam = isDark ? "1" : "0";
    const langParam = isZh ? "zh" : "en";
    return `https://embed.diagrams.net/?embed=1&proto=json&spin=1&libraries=1&saveAndExit=0&noExitBtn=1&modified=unsavedChanges&keepmodified=1&dark=${darkParam}&lang=${langParam}`;
  }, [isDark, isZh]);

  const persistSnapshot = useCallback((xml: string, filePath: string | null, fileName: string) => {
    if (typeof window === "undefined") return;
    try {
      const snap: DrawioSnapshot = { xml, filePath, fileName, updatedAt: new Date().toISOString() };
      window.localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(snap));
    } catch {
      // Ignore quota errors
    }
  }, []);

  const pushRecent = useCallback((path: string, name: string) => {
    setRecentFiles((prev) => {
      const next = [{ path, name, updatedAt: new Date().toISOString() }, ...prev.filter((i) => i.path !== path)].slice(
        0,
        RECENT_LIMIT
      );
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore quota errors
        }
      }
      return next;
    });
  }, []);

  const postToEditor = useCallback((payload: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(JSON.stringify(payload), "https://embed.diagrams.net");
  }, []);

  const loadXmlIntoEditor = useCallback(
    (xml: string, title: string) => {
      postToEditor({
        action: "load",
        autosave: 1,
        title,
        xml
      });
    },
    [postToEditor]
  );

  // When theme/lang changes, iframe reloads and re-emits `init`, which reloads currentXmlRef.current
  useEffect(() => {
    setEditorReady(false);
  }, [embedUrl]);

  const applyDocument = useCallback(
    (xml: string, path: string | null, name: string, isDirty: boolean) => {
      setCurrentXml(xml);
      currentXmlRef.current = xml;
      setCurrentFilePath(path);
      currentFilePathRef.current = path;
      setCurrentFileName(name);
      currentFileNameRef.current = name;
      setDirty(isDirty);
      setGeneratedMermaid("");
      setConversionWarnings([]);
      persistSnapshot(xml, path, name);
      onTitleChange?.(name);
      if (editorReady) {
        loadXmlIntoEditor(xml, name);
      }
    },
    [editorReady, loadXmlIntoEditor, onTitleChange, persistSnapshot]
  );

  const persistDocument = useCallback(
    async (xml: string, forceDialog: boolean) => {
      const defaultName = currentFileNameRef.current.endsWith(".drawio")
        ? currentFileNameRef.current
        : `${currentFileNameRef.current}.drawio`;

      if (!isTauriRuntime()) {
        triggerBrowserDownload(defaultName, xml, "application/xml;charset=utf-8");
        setDirty(false);
        setStatusMessage(isZh ? `已下载 ${defaultName}` : `Downloaded ${defaultName}`);
        return;
      }

      let targetPath = forceDialog ? null : currentFilePathRef.current;
      if (!targetPath) {
        targetPath = await save({
          defaultPath: defaultName,
          filters: [{ name: "Draw.io File", extensions: ["drawio", "xml"] }]
        });
      }
      if (!targetPath) return;

      const finalPath = ensureExtension(targetPath, "drawio");
      await invoke("tu_write_text_file", { path: finalPath, content: xml });
      const nextName = baseName(finalPath);
      setCurrentFilePath(finalPath);
      currentFilePathRef.current = finalPath;
      setCurrentFileName(nextName);
      currentFileNameRef.current = nextName;
      setCurrentXml(xml);
      currentXmlRef.current = xml;
      setDirty(false);
      persistSnapshot(xml, finalPath, nextName);
      pushRecent(finalPath, nextName);
      onTitleChange?.(nextName);
      setStatusMessage(isZh ? `已保存到 ${nextName}` : `Saved to ${nextName}`);
    },
    [isZh, onTitleChange, persistSnapshot, pushRecent]
  );

  const finalizeExport = useCallback(
    async (dataUri: string, format: DrawioExportFormat) => {
      const stem = currentFileNameRef.current.replace(/\.(drawio|xml)$/i, "") || "diagram";
      const defaultName = `${stem}.${format}`;

      if (!isTauriRuntime()) {
        if (format === "svg") {
          triggerBrowserDownload(defaultName, dataUriToText(dataUri), "image/svg+xml;charset=utf-8");
        } else {
          triggerBrowserDownload(defaultName, dataUriToArrayBuffer(dataUri), "image/png");
        }
        setStatusMessage(isZh ? `已下载 ${defaultName}` : `Downloaded ${defaultName}`);
        return;
      }

      const selectedPath = await save({
        defaultPath: defaultName,
        filters: [{ name: format === "png" ? "PNG Image" : "SVG Image", extensions: [format] }]
      });
      if (!selectedPath) return;

      const finalPath = ensureExtension(selectedPath, format);
      if (format === "svg") {
        await invoke("tu_write_text_file", { path: finalPath, content: dataUriToText(dataUri) });
      } else {
        await invoke<number>("waveform_export_png", { path: finalPath, base64Png: dataUri });
      }
      setStatusMessage(isZh ? `${format.toUpperCase()} 已导出` : `Exported ${format.toUpperCase()}`);
    },
    [isZh]
  );

  // Bidirectional postMessage bridge with embed.diagrams.net
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!DRAWIO_ALLOWED_ORIGINS.has(event.origin)) return;
      if (event.source !== iframeRef.current?.contentWindow) return;

      const message = parseMessagePayload(event.data);
      if (!message) return;

      if (message.error) {
        setStatusMessage(message.error);
        return;
      }

      switch (message.event) {
        case "init":
          setEditorReady(true);
          loadXmlIntoEditor(currentXmlRef.current, currentFileNameRef.current);
          setStatusMessage(isZh ? "draw.io 编辑器已就绪" : "draw.io editor ready");
          break;
        case "autosave":
          if (typeof message.xml === "string") {
            setCurrentXml(message.xml);
            currentXmlRef.current = message.xml;
            setDirty(true);
            persistSnapshot(message.xml, currentFilePathRef.current, currentFileNameRef.current);
          }
          break;
        case "save":
          if (typeof message.xml === "string") {
            const forceDialog = pendingSaveAsRef.current || !currentFilePathRef.current;
            pendingSaveAsRef.current = false;
            try {
              await persistDocument(message.xml, forceDialog);
            } catch (err) {
              setStatusMessage(err instanceof Error ? err.message : String(err));
            }
          }
          break;
        case "export":
          if (pendingExportRef.current && typeof message.data === "string") {
            const fmt = pendingExportRef.current.format;
            pendingExportRef.current = null;
            try {
              await finalizeExport(message.data, fmt);
            } catch (err) {
              setStatusMessage(err instanceof Error ? err.message : String(err));
            }
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [finalizeExport, isZh, loadXmlIntoEditor, persistDocument, persistSnapshot]);

  const handleNewDocument = () => {
    applyDocument(EMPTY_DRAWIO_XML, null, UNTITLED_FILENAME, false);
    setStatusMessage(isZh ? "已新建空白画布" : "Created blank diagram");
  };

  const openFromPath = async (path: string) => {
    try {
      const xml = await invoke<string>("tu_read_text_file", { path });
      const name = baseName(path);
      applyDocument(xml, path, name, false);
      pushRecent(path, name);
      setStatusMessage(isZh ? `已打开 ${name}` : `Opened ${name}`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenFile = async () => {
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [
          { name: "Draw.io / XML", extensions: ["drawio", "xml"] },
          { name: isZh ? "所有文件" : "All Files", extensions: ["*"] }
        ]
      });
      if (!selected || typeof selected !== "string") return;
      await openFromPath(selected);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBrowserFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const xml = await file.text();
      applyDocument(xml, null, file.name, false);
      setStatusMessage(isZh ? `已加载 ${file.name}` : `Loaded ${file.name}`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRequestSave = (forceDialog: boolean) => {
    if (!editorReady) {
      void persistDocument(currentXmlRef.current, forceDialog);
      return;
    }
    pendingSaveAsRef.current = forceDialog;
    postToEditor({ action: "save" });
  };

  const handleRequestExport = (format: DrawioExportFormat) => {
    if (!editorReady) {
      setStatusMessage(isZh ? "编辑器尚未就绪，暂无法导出" : "Editor is not ready yet");
      return;
    }
    pendingExportRef.current = { format };
    postToEditor({
      action: "export",
      format,
      xml: currentXmlRef.current,
      spin: "Exporting..."
    });
  };

  const handleConvertToMermaid = (): string | null => {
    const result = convertDrawioXmlToMermaid(currentXmlRef.current);
    setSideOpen(true);
    if (!result.ok) {
      setGeneratedMermaid("");
      setConversionWarnings([]);
      setStatusMessage(result.error);
      return null;
    }
    setGeneratedMermaid(result.code);
    setConversionWarnings(result.warnings.map((w) => `${w.cellId}: ${w.message}`));
    setStatusMessage(
      result.warnings.length > 0
        ? isZh
          ? `已转换为 Mermaid（含 ${result.warnings.length} 条提示）`
          : `Converted to Mermaid (${result.warnings.length} warnings)`
        : isZh
          ? "已转换为 Mermaid flowchart"
          : "Converted to Mermaid flowchart"
    );
    return result.code;
  };

  const handleSendToMermaid = () => {
    const code = handleConvertToMermaid();
    if (!code) return;
    pushMermaidImport(code, "drawio");
    requestOpenTool("mermaid-tool");
    setStatusMessage(isZh ? "已发送到 Mermaid 工具页" : "Sent to Mermaid tool");
  };

  const handleCopyMermaid = async () => {
    const code = generatedMermaid || handleConvertToMermaid();
    if (!code) return;
    await navigator.clipboard.writeText(code);
    setCopiedMermaid(true);
    window.setTimeout(() => setCopiedMermaid(false), 1600);
    setStatusMessage(isZh ? "Mermaid 代码已复制" : "Mermaid code copied");
  };

  const handleReload = () => {
    setEditorReady(false);
    setFrameReloadKey((k) => k + 1);
    setStatusMessage(isZh ? "正在重载 draw.io 编辑器…" : "Reloading draw.io editor…");
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <input
        ref={fileInputRef}
        type="file"
        accept=".drawio,.xml"
        className="hidden"
        onChange={(e) => void handleBrowserFileChange(e)}
      />

      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleNewDocument}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            <span>{isZh ? "新建" : "New"}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenFile()}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{isZh ? "打开 .drawio" : "Open .drawio"}</span>
          </button>

          <button
            type="button"
            onClick={() => handleRequestSave(false)}
            className="inline-flex h-7 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isZh ? "保存" : "Save"}</span>
          </button>

          <button
            type="button"
            onClick={() => handleRequestSave(true)}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <span>{isZh ? "另存为" : "Save As"}</span>
          </button>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-default)]" />

          <span className="max-w-[180px] truncate text-xs font-medium text-[var(--text-primary)]">
            {currentFileName}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              dirty
                ? "bg-[var(--status-connecting-bg)] text-[var(--status-connecting)]"
                : "bg-[var(--status-connected-bg)] text-[var(--status-connected)]"
            }`}
          >
            {dirty ? (isZh ? "未保存" : "Modified") : isZh ? "已保存" : "Saved"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!editorReady}
            onClick={() => handleRequestExport("svg")}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>SVG</span>
          </button>

          <button
            type="button"
            disabled={!editorReady}
            onClick={() => handleRequestExport("png")}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            <span>PNG</span>
          </button>

          <button
            type="button"
            onClick={handleReload}
            title={isZh ? "重载 draw.io 编辑器" : "Reload draw.io editor"}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-default)]" />

          <button
            type="button"
            onClick={handleSendToMermaid}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-2.5 text-xs font-medium text-[var(--text-link)] hover:bg-[var(--bg-selected)]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? "转换并发送到 Mermaid" : "Convert & Send to Mermaid"}</span>
            <ArrowRight className="h-3 w-3" />
          </button>

          <button
            type="button"
            onClick={() => setSideOpen((v) => !v)}
            title={isZh ? "展开/折叠侧栏" : "Toggle inspector sidebar"}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {sideOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Embedded Draw.io iframe */}
        <div className="relative min-w-0 flex-1 bg-[var(--bg-surface)]">
          {!editorReady && (
            <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1 text-xs text-[var(--text-secondary)] shadow-[var(--shadow-sm)]">
                <Wifi className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
                <span>{statusMessage}</span>
              </div>
            </div>
          )}
          <iframe
            key={`${frameReloadKey}-${isDark ? "dark" : "light"}-${isZh ? "zh" : "en"}`}
            ref={iframeRef}
            src={embedUrl}
            title="Draw.io Editor"
            className="h-full w-full border-0 bg-[var(--bg-panel)]"
          />
        </div>

        {/* Collapsible Side Drawer: Mermaid Conversion & Recent Files */}
        {sideOpen && (
          <aside className="flex w-[310px] shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--border-default)] bg-[var(--bg-panel)] p-3 text-xs">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
              <div className="font-semibold text-[var(--text-primary)]">
                {isZh ? "编辑器状态" : "Status"}
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{statusMessage}</p>
              {currentFilePath && (
                <p className="font-mono-tabular mt-1 break-all text-[10px] text-[var(--text-muted)]">
                  {currentFilePath}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  {isZh ? "Mermaid 转换预览" : "Mermaid Output"}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleConvertToMermaid}
                    className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    {isZh ? "转换" : "Convert"}
                  </button>
                  <button
                    type="button"
                    disabled={!generatedMermaid}
                    onClick={() => void handleCopyMermaid()}
                    className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
                    title={isZh ? "复制" : "Copy"}
                  >
                    {copiedMermaid ? (
                      <Check className="h-3 w-3 text-[var(--status-connected)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                </div>
              </div>
              <textarea
                readOnly
                rows={9}
                value={generatedMermaid}
                placeholder={
                  isZh
                    ? "点击「转换」将简单流程图转换为 Mermaid flowchart 代码…"
                    : "Click Convert to generate Mermaid flowchart syntax from simple flowcharts…"
                }
                className="font-mono-tabular w-full resize-y rounded border border-[var(--border-default)] bg-[var(--bg-input)] p-2 text-[11px] text-[var(--text-primary)] focus:outline-none"
              />
              {conversionWarnings.length > 0 && (
                <ul className="space-y-1 text-[11px] text-[var(--status-connecting)]">
                  {conversionWarnings.map((warn, i) => (
                    <li key={i} className="flex items-start gap-1">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{warn}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {recentFiles.length > 0 && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <div className="mb-1.5 font-semibold text-[var(--text-primary)]">
                  {isZh ? "最近打开" : "Recent Files"}
                </div>
                <div className="space-y-1">
                  {recentFiles.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => void openFromPath(item.path)}
                      className="flex w-full flex-col rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1.5 text-left hover:border-[var(--accent-primary-border)]"
                    >
                      <span className="truncate font-medium text-[var(--text-primary)]">{item.name}</span>
                      <span className="font-mono-tabular truncate text-[10px] text-[var(--text-muted)]">
                        {item.path}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};

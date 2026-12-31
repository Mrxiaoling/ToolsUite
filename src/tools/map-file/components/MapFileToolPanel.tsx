import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  ClipboardPaste,
  Columns2,
  Cpu,
  Download,
  FileCode2,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  Table2,
  X
} from "lucide-react";
import { useI18nStore } from "@/core/i18n";
import { useThemeStore } from "@/core/theme/useThemeStore";
import {
  calculateMemoryUsage,
  categoryTotals,
  flattenTree,
  formatBytes,
  parseCapacityInput,
  parseMapText,
  serializeMapCsv,
  serializeMapJson,
  type MapAllocation,
  type MapCategory,
  type MapDialect,
  type MapTreeNode,
  type MemoryMetric,
  type MemoryRegion,
  type ParsedMapDocument
} from "../logic/index";
import { inferCapacities } from "../logic/map-capacity";
import {
  breadcrumbsFromIndex,
  buildNodeIndex,
  findMatchingNodesFromIndex,
  getNodeMetric,
  splitHighlight
} from "../logic/map-file-view";
import { MAP_FILE_SAMPLES } from "../logic/samples";
import { buildStandaloneSvg, renderPngBytes, renderPngDataUrl } from "../logic/treemap-export";
import { CATEGORY_COLORS, CATEGORY_LABELS, displayTreeNodeName, MapTreemap } from "./MapTreemap";

export interface MapFileToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type ViewMode = "region" | "category";
type LayoutMode = "split" | "treemap" | "table";
type TableMode = "modules" | "symbols";
type SortField = "name" | "module" | "section" | "category" | "address" | "size" | "flash" | "ram" | "percent";
type SortDir = "asc" | "desc";

interface ModuleRow {
  module: string;
  category: MapCategory;
  regions: string[];
  symbolCount: number;
  sizeBytes: number;
  flashBytes: number;
  ramBytes: number;
}

const ALL_CATEGORIES: MapCategory[] = [
  "code",
  "read-only-data",
  "read-write-data",
  "zero-initialized-data",
  "other"
];

const DIALECT_DISPLAY: Record<MapDialect, { label: string; badgeClass: string }> = {
  "gnu-ld": {
    label: "GNU ld / GCC",
    badgeClass: "border-blue-500/35 bg-blue-500/12 text-blue-500 dark:text-blue-400"
  },
  "keil-armclang": {
    label: "Keil MDK / ArmClang",
    badgeClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
  },
  "esp-idf": {
    label: "ESP-IDF",
    badgeClass: "border-orange-500/35 bg-orange-500/12 text-orange-600 dark:text-orange-400"
  },
  artinchip: {
    label: "ArtInChip",
    badgeClass: "border-purple-500/35 bg-purple-500/12 text-purple-600 dark:text-purple-400"
  },
  unknown: {
    label: "Unknown",
    badgeClass: "border-[var(--border-default)] bg-[var(--bg-hover)] text-[var(--text-muted)]"
  }
};

function pathFileName(path: string): string {
  return path.split(/[\\/]/).pop() || "firmware.map";
}

function formatHexAddr(value: number | undefined): string {
  return value === undefined ? "—" : `0x${value.toString(16).toUpperCase().padStart(8, "0")}`;
}

function describeError(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return String(err);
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

function HighlightedText({ text, query }: { text: string; query: string }) {
  const parts = splitHighlight(text, query);
  return (
    <>
      {parts.map((part, idx) =>
        part.match ? (
          <mark
            key={idx}
            className="rounded-xs bg-[var(--highlight-bg)] px-0.5 text-[var(--highlight-text)]"
          >
            {part.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{part.text}</React.Fragment>
        )
      )}
    </>
  );
}

export const MapFileToolPanel: React.FC<MapFileToolPanelProps> = ({
  sessionId: _sessionId,
  isActive,
  onTitleChange
}) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const theme = useThemeStore((s) => s.theme);
  const isDark = theme === "dark";

  const [mapDoc, setMapDoc] = useState<ParsedMapDocument | null>(null);
  const [rawMapText, setRawMapText] = useState("");
  const [fileName, setFileName] = useState("");
  const [dialectOverride, setDialectOverride] = useState<MapDialect | "auto">("auto");
  const [viewMode, setViewMode] = useState<ViewMode>("region");
  const [metric, setMetric] = useState<MemoryMetric>("flash");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("split");
  const [focusNodeId, setFocusNodeId] = useState("root");
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  // Editable capacity state (using map-capacity.ts)
  const [flashCapacityText, setFlashCapacityText] = useState("");
  const [ramCapacityText, setRamCapacityText] = useState("");
  const [flashCapacityAuto, setFlashCapacityAuto] = useState(true);
  const [ramCapacityAuto, setRamCapacityAuto] = useState(true);

  // Breakdown table state
  const [tableMode, setTableMode] = useState<TableMode>("modules");
  const [tableSearch, setTableSearch] = useState("");
  const [tableCategory, setTableCategory] = useState<MapCategory | "all">("all");
  const [sortField, setSortField] = useState<SortField>("flash");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [showAllRows, setShowAllRows] = useState(false);

  // UI overlays & status
  const [isParsing, setIsParsing] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteDraft, setPasteDraft] = useState("");
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const flashAutoRef = useRef(flashCapacityAuto);
  flashAutoRef.current = flashCapacityAuto;
  const ramAutoRef = useRef(ramCapacityAuto);
  ramAutoRef.current = ramCapacityAuto;

  const setTransientStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null);
      statusTimerRef.current = null;
    }, 2800);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  const autoFillCapacities = useCallback((regions: MemoryRegion[]) => {
    if (!regions.length) return;
    const inferred = inferCapacities(regions);
    if (flashAutoRef.current && inferred.flash) setFlashCapacityText(inferred.flash);
    if (ramAutoRef.current && inferred.ram) setRamCapacityText(inferred.ram);
  }, []);

  const applyParsedText = useCallback(
    (text: string, source: string, dialect: MapDialect | "auto", resetSelection = true) => {
      const parsed = parseMapText(text, { dialect, sourceName: source });
      setRawMapText(text);
      setFileName(source);
      setMapDoc(parsed);
      onTitleChange?.(source);

      if (resetSelection) {
        setSelectedNodeId(null);
        setFocusNodeId("root");
        setShowAllRows(false);
      }

      const firstErr = parsed.diagnostics.find((item) => item.severity === "error");
      setErrorMessage(firstErr ? firstErr.message : null);
      autoFillCapacities(parsed.regions);
      return parsed;
    },
    [autoFillCapacities, onTitleChange]
  );

  // Re-parse immediately when dialect override changes
  const handleDialectChange = (nextDialect: MapDialect | "auto") => {
    setDialectOverride(nextDialect);
    if (!rawMapText) return;
    const parsed = applyParsedText(rawMapText, fileName || "pasted.map", nextDialect, true);
    setTransientStatus(
      isZh
        ? `已按 ${DIALECT_DISPLAY[parsed.dialect].label} 重新解析（${parsed.allocations.length} 条记录）`
        : `Re-parsed as ${DIALECT_DISPLAY[parsed.dialect].label} (${parsed.allocations.length} entries)`
    );
  };

  // Reset focus/selection when switching between Region & Category hierarchies
  const handleViewModeChange = (nextMode: ViewMode) => {
    setViewMode(nextMode);
    setSelectedNodeId(null);
    setFocusNodeId("root");
  };

  const handleMetricChange = (nextMetric: MemoryMetric) => {
    setMetric(nextMetric);
    if (sortField === "flash" || sortField === "ram") {
      setSortField(nextMetric);
    }
  };

  // Open .map file via Tauri dialog + tu_read_text_file, with browser file input fallback
  const handleOpenFile = async () => {
    setErrorMessage(null);
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }

    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [
          { name: isZh ? "Map 文件" : "Linker Map Files", extensions: ["map"] },
          { name: isZh ? "所有文件" : "All Files", extensions: ["*"] }
        ]
      });
      if (!selected || typeof selected !== "string") return;

      setIsParsing(true);
      try {
        const text = await invoke<string>("tu_read_text_file", { path: selected });
        const name = pathFileName(selected);
        const parsed = applyParsedText(text, name, dialectOverride, true);
        setTransientStatus(
          isZh
            ? `已打开 ${name}，共解析 ${parsed.allocations.length} 条记录`
            : `Opened ${name} (${parsed.allocations.length} entries)`
        );
      } finally {
        setIsParsing(false);
      }
    } catch (err) {
      // If Tauri command/dialog isn't available in current environment, fall back gracefully
      setErrorMessage(describeError(err));
    }
  };

  const handleBrowserFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setIsParsing(true);
    setErrorMessage(null);
    try {
      const text = await file.text();
      const parsed = applyParsedText(text, file.name, dialectOverride, true);
      setTransientStatus(
        isZh
          ? `已加载 ${file.name}，共解析 ${parsed.allocations.length} 条记录`
          : `Loaded ${file.name} (${parsed.allocations.length} entries)`
      );
    } catch (err) {
      setErrorMessage(describeError(err));
    } finally {
      setIsParsing(false);
    }
  };

  const handleLoadSample = (sampleId: string) => {
    const sample = MAP_FILE_SAMPLES.find((s) => s.id === sampleId);
    if (!sample) return;
    setFlashCapacityAuto(true);
    setRamCapacityAuto(true);
    flashAutoRef.current = true;
    ramAutoRef.current = true;
    setDialectOverride("auto");
    const parsed = applyParsedText(sample.content, sample.fileName, "auto", true);
    setTransientStatus(
      isZh
        ? `已加载示例 ${sample.fileName}（${parsed.allocations.length} 条记录）`
        : `Loaded sample ${sample.fileName} (${parsed.allocations.length} entries)`
    );
  };

  const handleApplyPaste = () => {
    if (!pasteDraft.trim()) return;
    setFlashCapacityAuto(true);
    setRamCapacityAuto(true);
    flashAutoRef.current = true;
    ramAutoRef.current = true;
    const parsed = applyParsedText(pasteDraft, "pasted.map", dialectOverride, true);
    setPasteOpen(false);
    setTransientStatus(
      isZh
        ? `已解析粘贴文本（${parsed.allocations.length} 条记录）`
        : `Parsed pasted map text (${parsed.allocations.length} entries)`
    );
  };

  // Drag & drop .map file support
  const handleDrop = async (event: React.DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    setIsParsing(true);
    setErrorMessage(null);
    try {
      const text = await file.text();
      setFlashCapacityAuto(true);
      setRamCapacityAuto(true);
      flashAutoRef.current = true;
      ramAutoRef.current = true;
      const parsed = applyParsedText(text, file.name, dialectOverride, true);
      setTransientStatus(
        isZh
          ? `已加载 ${file.name}（${parsed.allocations.length} 条记录）`
          : `Loaded ${file.name} (${parsed.allocations.length} entries)`
      );
    } catch (err) {
      setErrorMessage(describeError(err));
    } finally {
      setIsParsing(false);
    }
  };

  // Active hierarchy & cached node index
  const activeTree = useMemo(() => {
    if (!mapDoc) return null;
    return viewMode === "region" ? mapDoc.regionHierarchy : mapDoc.hierarchy;
  }, [mapDoc, viewMode]);

  const nodeIndex = useMemo(() => buildNodeIndex(activeTree), [activeTree]);

  const focusNode = useMemo(
    () => nodeIndex.nodes.get(focusNodeId) ?? activeTree,
    [nodeIndex, focusNodeId, activeTree]
  );

  const breadcrumbs = useMemo(
    () => breadcrumbsFromIndex(nodeIndex, focusNode?.id ?? "root"),
    [nodeIndex, focusNode]
  );

  const selectedNode = useMemo(
    () => (selectedNodeId ? nodeIndex.nodes.get(selectedNodeId) ?? null : null),
    [nodeIndex, selectedNodeId]
  );

  const usage = useMemo(
    () =>
      calculateMemoryUsage(mapDoc?.allocations ?? [], {
        flashBytes: parseCapacityInput(flashCapacityText),
        ramBytes: parseCapacityInput(ramCapacityText)
      }),
    [mapDoc, flashCapacityText, ramCapacityText]
  );

  const catTotals = useMemo(
    () => categoryTotals(mapDoc?.allocations ?? []),
    [mapDoc]
  );

  const moduleCount = useMemo(() => {
    if (!activeTree) return 0;
    return flattenTree(activeTree).filter((node) => node.kind === "module").length;
  }, [activeTree]);

  const searchResults = useMemo(
    () => findMatchingNodesFromIndex(nodeIndex, searchQuery).slice(0, 10),
    [nodeIndex, searchQuery]
  );

  const flashCapacityInvalid = flashCapacityText.trim().length > 0 && !usage.flash.capacityBytes;
  const ramCapacityInvalid = ramCapacityText.trim().length > 0 && !usage.ram.capacityBytes;
  const totalMetricBytes = metric === "flash" ? usage.flash.usedBytes : usage.ram.usedBytes;

  // Selected node entries for inspector
  const selectedEntries = useMemo(() => {
    if (!selectedNode || !mapDoc) return [];
    const ids = new Set(selectedNode.entryIds);
    return mapDoc.allocations
      .filter((entry) => ids.has(entry.id))
      .sort((a, b) => {
        const av = metric === "flash" ? a.flashBytes : a.ramBytes;
        const bv = metric === "flash" ? b.flashBytes : b.ramBytes;
        return bv - av;
      });
  }, [selectedNode, mapDoc, metric]);

  // Aggregated modules for Breakdown Table
  const moduleRows = useMemo<ModuleRow[]>(() => {
    if (!mapDoc) return [];
    const map = new Map<string, ModuleRow & { catBytes: Map<MapCategory, number>; regionSet: Set<string> }>();
    for (const entry of mapDoc.allocations) {
      let row = map.get(entry.module);
      if (!row) {
        row = {
          module: entry.module,
          category: entry.category,
          regions: [],
          symbolCount: 0,
          sizeBytes: 0,
          flashBytes: 0,
          ramBytes: 0,
          catBytes: new Map(),
          regionSet: new Set()
        };
        map.set(entry.module, row);
      }
      row.symbolCount += 1;
      row.sizeBytes += entry.sizeBytes;
      row.flashBytes += entry.flashBytes;
      row.ramBytes += entry.ramBytes;
      row.catBytes.set(entry.category, (row.catBytes.get(entry.category) ?? 0) + entry.sizeBytes);
      if (entry.region) row.regionSet.add(entry.region);
    }

    const result: ModuleRow[] = [];
    for (const row of map.values()) {
      let bestCat: MapCategory = row.category;
      let bestBytes = -1;
      for (const [cat, bytes] of row.catBytes) {
        if (bytes > bestBytes) {
          bestCat = cat;
          bestBytes = bytes;
        }
      }
      result.push({
        module: row.module,
        category: bestCat,
        regions: [...row.regionSet],
        symbolCount: row.symbolCount,
        sizeBytes: row.sizeBytes,
        flashBytes: row.flashBytes,
        ramBytes: row.ramBytes
      });
    }
    return result;
  }, [mapDoc]);

  const effectiveTableQuery = tableSearch.trim() || searchQuery.trim();

  const filteredModules = useMemo(() => {
    const q = effectiveTableQuery.toLowerCase();
    const list = moduleRows.filter((row) => {
      if (tableCategory !== "all" && row.category !== tableCategory) return false;
      if (!q) return true;
      return (
        row.module.toLowerCase().includes(q) ||
        row.regions.some((r) => r.toLowerCase().includes(q))
      );
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortField) {
        case "name":
        case "module":
          return a.module.localeCompare(b.module) * dir;
        case "section":
          return (a.regions[0] ?? "").localeCompare(b.regions[0] ?? "") * dir;
        case "category":
          return a.category.localeCompare(b.category) * dir;
        case "size":
          return (a.sizeBytes - b.sizeBytes) * dir;
        case "flash":
          return (a.flashBytes - b.flashBytes) * dir;
        case "ram":
          return (a.ramBytes - b.ramBytes) * dir;
        case "percent": {
          const av = metric === "flash" ? a.flashBytes : a.ramBytes;
          const bv = metric === "flash" ? b.flashBytes : b.ramBytes;
          return (av - bv) * dir;
        }
        default:
          return (a.flashBytes - b.flashBytes) * dir;
      }
    });
  }, [moduleRows, effectiveTableQuery, tableCategory, sortField, sortDir, metric]);

  const filteredSymbols = useMemo<MapAllocation[]>(() => {
    if (!mapDoc) return [];
    const q = effectiveTableQuery.toLowerCase();
    const list = mapDoc.allocations.filter((entry) => {
      if (tableCategory !== "all" && entry.category !== tableCategory) return false;
      if (!q) return true;
      return (
        entry.symbol.toLowerCase().includes(q) ||
        entry.module.toLowerCase().includes(q) ||
        entry.section.toLowerCase().includes(q) ||
        (entry.region?.toLowerCase().includes(q) ?? false)
      );
    });

    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sortField) {
        case "name":
          return a.symbol.localeCompare(b.symbol) * dir;
        case "module":
          return a.module.localeCompare(b.module) * dir;
        case "section":
          return a.section.localeCompare(b.section) * dir;
        case "category":
          return a.category.localeCompare(b.category) * dir;
        case "address":
          return ((a.address ?? 0) - (b.address ?? 0)) * dir;
        case "size":
          return (a.sizeBytes - b.sizeBytes) * dir;
        case "flash":
          return (a.flashBytes - b.flashBytes) * dir;
        case "ram":
          return (a.ramBytes - b.ramBytes) * dir;
        case "percent": {
          const av = metric === "flash" ? a.flashBytes : a.ramBytes;
          const bv = metric === "flash" ? b.flashBytes : b.ramBytes;
          return (av - bv) * dir;
        }
      }
    });
  }, [mapDoc, effectiveTableQuery, tableCategory, sortField, sortDir, metric]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "desc" ? "asc" : "desc"));
    } else {
      setSortField(field);
      setSortDir(field === "name" || field === "module" || field === "section" || field === "category" ? "asc" : "desc");
    }
  };

  // Navigation actions
  const handleDrilldown = useCallback((node: MapTreeNode) => {
    if (node.children.length > 0) {
      setFocusNodeId(node.id);
      setSelectedNodeId(node.id);
    }
  }, []);

  const handleGoUp = useCallback(() => {
    if (focusNodeId === "root") return;
    const path = breadcrumbsFromIndex(nodeIndex, focusNodeId);
    setFocusNodeId(path.length > 1 ? path[path.length - 2].id : "root");
  }, [focusNodeId, nodeIndex]);

  const handleResetView = useCallback(() => {
    setFocusNodeId("root");
    setSelectedNodeId(null);
    setSearchQuery("");
  }, []);

  const jumpToNode = useCallback(
    (node: MapTreeNode) => {
      setSelectedNodeId(node.id);
      const path = breadcrumbsFromIndex(nodeIndex, node.id);
      const parent = path.length > 1 ? path[path.length - 2] : undefined;
      if (parent) setFocusNodeId(parent.id);
    },
    [nodeIndex]
  );

  const jumpToModuleByName = useCallback(
    (modName: string) => {
      for (const node of nodeIndex.nodes.values()) {
        if (node.kind === "module" && node.name === modName) {
          jumpToNode(node);
          return;
        }
      }
    },
    [nodeIndex, jumpToNode]
  );

  const jumpToAllocation = useCallback(
    (entry: MapAllocation) => {
      for (const node of nodeIndex.nodes.values()) {
        if (node.kind === "symbol" && node.entryIds.includes(entry.id)) {
          jumpToNode(node);
          return;
        }
      }
    },
    [nodeIndex, jumpToNode]
  );

  // ESC navigates up one level when panel is active
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (pasteOpen) {
        setPasteOpen(false);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      handleGoUp();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, pasteOpen, handleGoUp]);

  // Export helpers (Tauri save + tu_write_text_file / waveform_export_png with browser fallback)
  const exportTextFile = async (defaultFileName: string, filterName: string, ext: string, content: string, mime: string) => {
    if (!isTauriRuntime()) {
      triggerBrowserDownload(defaultFileName, content, mime);
      setTransientStatus(isZh ? `已下载 ${defaultFileName}` : `Downloaded ${defaultFileName}`);
      return;
    }
    const targetPath = await save({
      defaultPath: defaultFileName,
      filters: [{ name: filterName, extensions: [ext] }]
    });
    if (!targetPath) return;
    await invoke("tu_write_text_file", { path: targetPath, content });
    setTransientStatus(isZh ? `已导出至 ${pathFileName(targetPath)}` : `Exported to ${pathFileName(targetPath)}`);
  };

  const handleExport = async (format: "svg" | "png" | "json" | "csv") => {
    if (!mapDoc) return;
    setErrorMessage(null);
    const baseName = (fileName || "firmware").replace(/\.map$/i, "");
    try {
      if (format === "json") {
        await exportTextFile(`${baseName}.json`, "JSON", "json", serializeMapJson(mapDoc), "application/json");
        return;
      }
      if (format === "csv") {
        await exportTextFile(`${baseName}.csv`, "CSV", "csv", serializeMapCsv(mapDoc.allocations), "text/csv;charset=utf-8");
        return;
      }

      const svg = svgRef.current;
      if (!svg) {
        throw new Error(isZh ? "当前未显示 Treemap，无法导出图片（请切换到分屏或 Treemap 视图）" : "Treemap is hidden; switch to Split or Treemap view to export.");
      }

      const exportBg = isDark ? "#131821" : "#eef2f8";
      if (format === "svg") {
        const { markup } = buildStandaloneSvg(svg, 1, { background: exportBg, dark: isDark });
        await exportTextFile(`${baseName}-${metric}.svg`, "SVG Image", "svg", markup, "image/svg+xml");
        return;
      }

      // PNG 2x raster export
      const { markup, width, height } = buildStandaloneSvg(svg, 2, { background: exportBg, dark: isDark });
      if (!isTauriRuntime()) {
        const bytes = await renderPngBytes(markup, width, height, exportBg);
        const pngBuffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(pngBuffer).set(bytes);
        triggerBrowserDownload(`${baseName}-${metric}.png`, pngBuffer, "image/png");
        setTransientStatus(isZh ? `已下载 ${baseName}-${metric}.png` : `Downloaded ${baseName}-${metric}.png`);
        return;
      }

      const targetPath = await save({
        defaultPath: `${baseName}-${metric}.png`,
        filters: [{ name: "PNG Image", extensions: ["png"] }]
      });
      if (!targetPath) return;
      const dataUrl = await renderPngDataUrl(markup, width, height, exportBg);
      await invoke<number>("waveform_export_png", { path: targetPath, base64Png: dataUrl });
      setTransientStatus(isZh ? `已导出 PNG 至 ${pathFileName(targetPath)}` : `Exported PNG to ${pathFileName(targetPath)}`);
    } catch (err) {
      setErrorMessage(describeError(err));
    }
  };

  const percentBarWidth = (value: number | undefined): string => {
    if (value === undefined) return "0%";
    return `${Math.min(100, Math.max(0, value))}%`;
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return null;
    return sortDir === "asc" ? (
      <ArrowUp className="inline h-3 w-3 shrink-0" />
    ) : (
      <ArrowDown className="inline h-3 w-3 shrink-0" />
    );
  };

  const dialectInfo = mapDoc ? DIALECT_DISPLAY[mapDoc.dialect] : null;
  const confidencePct = mapDoc ? Math.round((mapDoc.detection.confidence ?? 0) * 100) : 0;

  const displayedModules = showAllRows ? filteredModules : filteredModules.slice(0, 200);
  const displayedSymbols = showAllRows ? filteredSymbols : filteredSymbols.slice(0, 200);
  const activeTableCount = tableMode === "modules" ? filteredModules.length : filteredSymbols.length;

  return (
    <div
      className={`relative flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] ${
        isDragging ? "ring-2 ring-inset ring-[var(--accent-primary)]" : ""
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* Hidden browser file input fallback */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".map,.txt,*"
        className="hidden"
        onChange={(e) => void handleBrowserFileSelected(e)}
      />

      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={isParsing}
            onClick={() => void handleOpenFile()}
            className="inline-flex h-7 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] transition-colors hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
          >
            {isParsing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="h-3.5 w-3.5" />}
            <span>{isParsing ? (isZh ? "解析中…" : "Parsing…") : isZh ? "打开 .map" : "Open .map"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setPasteDraft(rawMapText);
              setPasteOpen(true);
            }}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            title={isZh ? "粘贴 .map 文本内容" : "Paste raw .map text"}
          >
            <ClipboardPaste className="h-3.5 w-3.5" />
            <span>{isZh ? "粘贴" : "Paste"}</span>
          </button>

          <select
            value=""
            onChange={(e) => {
              if (e.target.value) handleLoadSample(e.target.value);
            }}
            aria-label={isZh ? "加载示例" : "Load sample"}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <option value="">{isZh ? "示例 .map…" : "Load Sample…"}</option>
            {MAP_FILE_SAMPLES.map((sample) => (
              <option key={sample.id} value={sample.id}>
                {isZh ? sample.labelZh : sample.labelEn}
              </option>
            ))}
          </select>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-default)]" />

          {/* Dialect Selector & Auto-detected Toolchain Badge */}
          <select
            value={dialectOverride}
            onChange={(e) => handleDialectChange(e.target.value as MapDialect | "auto")}
            title={isZh ? "工具链方言（切换后立即重新解析）" : "Toolchain dialect (re-parses immediately)"}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="auto">{isZh ? "自动检测工具链" : "Auto Detect"}</option>
            <option value="gnu-ld">GNU ld / GCC</option>
            <option value="keil-armclang">Keil MDK / ArmClang</option>
            <option value="esp-idf">ESP-IDF</option>
            <option value="artinchip">ArtInChip</option>
          </select>

          {mapDoc && dialectInfo && (
            <span
              className={`inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[11px] font-medium ${dialectInfo.badgeClass}`}
              title={
                mapDoc.detection.alternatives
                  .map((a) => `${DIALECT_DISPLAY[a.dialect].label}: ${Math.round(a.confidence * 100)}%`)
                  .join(" | ") || undefined
              }
            >
              <Cpu className="h-3 w-3" />
              <span>{dialectInfo.label}</span>
              {dialectOverride === "auto" && mapDoc.dialect !== "unknown" && (
                <span className="font-mono-tabular opacity-80">{confidencePct}%</span>
              )}
            </span>
          )}
        </div>

        {/* Right Controls: View Mode, Flash/RAM, Layout, Export */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Flash / RAM Toggle */}
          <div className="flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            {(["flash", "ram"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => handleMetricChange(m)}
                className={`h-6 rounded px-2 text-[11px] font-semibold uppercase transition-colors ${
                  metric === m
                    ? m === "flash"
                      ? "bg-[#4A90D9] text-white shadow-xs"
                      : "bg-[#E05252] text-white shadow-xs"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {m === "flash" ? "Flash" : "RAM"}
              </button>
            ))}
          </div>

          {/* Grouping Mode Toggle */}
          <div className="flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            <button
              type="button"
              onClick={() => handleViewModeChange("region")}
              className={`h-6 rounded px-2 text-[11px] font-medium transition-colors ${
                viewMode === "region"
                  ? "bg-[var(--accent-primary)] text-[var(--text-inverse)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
              title={isZh ? "按输出段/执行区分组（.text / .data / ER_IROM1）" : "Group by output section / execution region"}
            >
              {isZh ? "分区" : "Region"}
            </button>
            <button
              type="button"
              onClick={() => handleViewModeChange("category")}
              className={`h-6 rounded px-2 text-[11px] font-medium transition-colors ${
                viewMode === "category"
                  ? "bg-[var(--accent-primary)] text-[var(--text-inverse)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
              title={isZh ? "按 Code / RO / RW / ZI 分类分组" : "Group by Code / RO / RW / ZI category"}
            >
              {isZh ? "分类" : "Category"}
            </button>
          </div>

          {/* Layout Mode Switcher */}
          <div className="flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
            {(
              [
                { id: "split", icon: Columns2, label: isZh ? "分屏" : "Split" },
                { id: "treemap", icon: LayoutGrid, label: "Treemap" },
                { id: "table", icon: Table2, label: isZh ? "表格" : "Table" }
              ] as const
            ).map(({ id, icon: Icon, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => setLayoutMode(id)}
                title={label}
                className={`inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] transition-colors ${
                  layoutMode === id
                    ? "bg-[var(--bg-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{label}</span>
              </button>
            ))}
          </div>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-default)]" />

          {/* Export Buttons */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!mapDoc || layoutMode === "table"}
              onClick={() => void handleExport("svg")}
              className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              title={isZh ? "导出 Treemap 为 SVG 矢量图" : "Export Treemap as SVG"}
            >
              <Download className="h-3 w-3" />
              <span>SVG</span>
            </button>
            <button
              type="button"
              disabled={!mapDoc || layoutMode === "table"}
              onClick={() => void handleExport("png")}
              className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              title={isZh ? "导出 Treemap 为高清 PNG 图片" : "Export Treemap as 2x PNG"}
            >
              <ImageIcon className="h-3 w-3" />
              <span>PNG</span>
            </button>
            <button
              type="button"
              disabled={!mapDoc}
              onClick={() => void handleExport("csv")}
              className="inline-flex h-7 items-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              title={isZh ? "导出符号明细 CSV" : "Export allocations CSV"}
            >
              CSV
            </button>
            <button
              type="button"
              disabled={!mapDoc}
              onClick={() => void handleExport("json")}
              className="inline-flex h-7 items-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
              title={isZh ? "导出解析结果 JSON" : "Export parsed document JSON"}
            >
              JSON
            </button>
          </div>
        </div>
      </header>

      {/* Banners (Error / Status) */}
      {errorMessage && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-1.5 text-xs text-[var(--status-error)]">
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{errorMessage}</span>
          </div>
          <button type="button" onClick={() => setErrorMessage(null)} className="opacity-75 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {statusMessage && !errorMessage && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--status-connected-bg)] px-3 py-1 text-xs text-[var(--status-connected)]">
          <span className="truncate">{statusMessage}</span>
          <button type="button" onClick={() => setStatusMessage(null)} className="opacity-75 hover:opacity-100">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Empty State when no map loaded */}
      {!mapDoc ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-[var(--shadow-sm)]">
            <Layers className="h-7 w-7" />
          </div>
          <div className="max-w-lg">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              {isZh ? "固件 Map 文件 Treemap 可视化分析" : "Firmware Map File Treemap Visualizer"}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              {isZh
                ? "支持 GNU ld / GCC、Keil MDK / ArmClang (AC5/AC6)、ESP-IDF 与 ArtInChip 链接器 .map 文件。自动分析 Flash / RAM 占用、交互式 Treemap 下钻与模块符号检索，也可直接拖拽 .map 文件到此窗口。"
                : "Analyze GNU ld / GCC, Keil MDK / ArmClang (AC5/AC6), ESP-IDF, and ArtInChip linker .map files. Inspect Flash & RAM budgets, drill down via interactive Treemap, search symbols, or drag & drop a .map file here."}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleOpenFile()}
              className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-4 text-xs font-medium text-[var(--text-inverse)] transition-colors hover:bg-[var(--accent-primary-hover)]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{isZh ? "打开本地 .map 文件" : "Open Local .map File"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPasteDraft("");
                setPasteOpen(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>{isZh ? "粘贴 .map 文本" : "Paste .map Text"}</span>
            </button>
          </div>

          <div className="mt-1 flex flex-col items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
              <Sparkles className="h-3 w-3 text-[var(--accent-cyan)]" />
              {isZh ? "快速体验内置固件示例" : "Try Built-in Firmware Samples"}
            </span>
            <div className="flex flex-wrap justify-center gap-2">
              {MAP_FILE_SAMPLES.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => handleLoadSample(sample.id)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-primary-border)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <FileCode2 className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                  <span>{isZh ? sample.labelZh : sample.labelEn}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Flash & RAM Summary Cards + Legend Strip */}
          <section className="grid shrink-0 grid-cols-1 gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 lg:grid-cols-[1fr_1fr_auto]">
            {/* Flash Card */}
            <div
              onClick={() => handleMetricChange("flash")}
              className={`cursor-pointer rounded-lg border px-3 py-2 transition-colors ${
                metric === "flash"
                  ? "border-[#4A90D9]/60 bg-[var(--bg-surface)]"
                  : "border-[var(--border-subtle)] bg-[var(--card-bg)] hover:border-[var(--border-default)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#4A90D9]" />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">Flash (ROM)</span>
                  <span
                    className={`font-mono-tabular text-xs font-semibold ${
                      usage.flash.overCapacity ? "text-[var(--status-error)]" : "text-[var(--text-primary)]"
                    }`}
                  >
                    {formatBytes(usage.flash.usedBytes)}
                    {usage.flash.capacityBytes !== undefined && (
                      <span className="font-normal text-[var(--text-muted)]">
                        {" "}
                        / {formatBytes(usage.flash.capacityBytes)} (
                        {usage.flash.percent !== undefined ? `${usage.flash.percent.toFixed(1)}%` : "—"})
                      </span>
                    )}
                  </span>
                </div>
                <label
                  className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>{isZh ? "容量" : "Cap"}</span>
                  <input
                    value={flashCapacityText}
                    onChange={(e) => {
                      setFlashCapacityAuto(false);
                      setFlashCapacityText(e.target.value);
                    }}
                    placeholder="1MB"
                    title={
                      flashCapacityAuto
                        ? isZh
                          ? "已根据 map 分区自动推算，可手动修改（支持 KB/MB/0x）"
                          : "Auto-inferred from map regions; editable (KB/MB/0x)"
                        : isZh
                          ? "手动指定容量（支持 KB/MB/0x）"
                          : "Manual capacity (KB/MB/0x)"
                    }
                    className={`font-mono-tabular h-6 w-20 rounded border bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)] ${
                      flashCapacityInvalid
                        ? "border-[var(--status-error)] text-[var(--status-error)]"
                        : "border-[var(--border-default)]"
                    }`}
                  />
                </label>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-active)]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    usage.flash.overCapacity ? "bg-[var(--status-error)]" : "bg-[#4A90D9]"
                  }`}
                  style={{ width: percentBarWidth(usage.flash.percent) }}
                />
              </div>
              <div className="font-mono-tabular mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[var(--text-muted)]">
                <span>Code: {formatBytes(catTotals.get("code")?.flashBytes ?? 0)}</span>
                <span>RO: {formatBytes(catTotals.get("read-only-data")?.flashBytes ?? 0)}</span>
                <span>RW: {formatBytes(catTotals.get("read-write-data")?.flashBytes ?? 0)}</span>
              </div>
            </div>

            {/* RAM Card */}
            <div
              onClick={() => handleMetricChange("ram")}
              className={`cursor-pointer rounded-lg border px-3 py-2 transition-colors ${
                metric === "ram"
                  ? "border-[#E05252]/60 bg-[var(--bg-surface)]"
                  : "border-[var(--border-subtle)] bg-[var(--card-bg)] hover:border-[var(--border-default)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#E05252]" />
                  <span className="text-xs font-semibold text-[var(--text-primary)]">RAM (SRAM)</span>
                  <span
                    className={`font-mono-tabular text-xs font-semibold ${
                      usage.ram.overCapacity ? "text-[var(--status-error)]" : "text-[var(--text-primary)]"
                    }`}
                  >
                    {formatBytes(usage.ram.usedBytes)}
                    {usage.ram.capacityBytes !== undefined && (
                      <span className="font-normal text-[var(--text-muted)]">
                        {" "}
                        / {formatBytes(usage.ram.capacityBytes)} (
                        {usage.ram.percent !== undefined ? `${usage.ram.percent.toFixed(1)}%` : "—"})
                      </span>
                    )}
                  </span>
                </div>
                <label
                  className="flex items-center gap-1 text-[11px] text-[var(--text-muted)]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>{isZh ? "容量" : "Cap"}</span>
                  <input
                    value={ramCapacityText}
                    onChange={(e) => {
                      setRamCapacityAuto(false);
                      setRamCapacityText(e.target.value);
                    }}
                    placeholder="256KB"
                    title={
                      ramCapacityAuto
                        ? isZh
                          ? "已根据 map 分区自动推算，可手动修改（支持 KB/MB/0x）"
                          : "Auto-inferred from map regions; editable (KB/MB/0x)"
                        : isZh
                          ? "手动指定容量（支持 KB/MB/0x）"
                          : "Manual capacity (KB/MB/0x)"
                    }
                    className={`font-mono-tabular h-6 w-20 rounded border bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)] ${
                      ramCapacityInvalid
                        ? "border-[var(--status-error)] text-[var(--status-error)]"
                        : "border-[var(--border-default)]"
                    }`}
                  />
                </label>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-active)]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    usage.ram.overCapacity ? "bg-[var(--status-error)]" : "bg-[#E05252]"
                  }`}
                  style={{ width: percentBarWidth(usage.ram.percent) }}
                />
              </div>
              <div className="font-mono-tabular mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-[var(--text-muted)]">
                <span>RW Data: {formatBytes(catTotals.get("read-write-data")?.ramBytes ?? 0)}</span>
                <span>ZI / BSS: {formatBytes(catTotals.get("zero-initialized-data")?.ramBytes ?? 0)}</span>
              </div>
            </div>

            {/* Meta & Legend Card */}
            <div className="flex flex-col justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--card-bg)] px-3 py-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                {ALL_CATEGORIES.map((cat) => (
                  <span key={cat} className="inline-flex items-center gap-1 text-[var(--text-secondary)]">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: CATEGORY_COLORS[cat] }} />
                    <span>{CATEGORY_LABELS[cat]}</span>
                  </span>
                ))}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="font-mono-tabular">
                  {fileName} · {mapDoc.allocations.length} {isZh ? "条记录" : "entries"} · {moduleCount}{" "}
                  {isZh ? "个模块" : "modules"}
                </span>
                {mapDoc.diagnostics.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDiagnosticsOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded bg-[var(--status-connecting-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--status-connecting)] hover:opacity-90"
                  >
                    <AlertTriangle className="h-3 w-3" />
                    <span>
                      {mapDoc.diagnostics.length} {isZh ? "条诊断提示" : "diagnostics"}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Collapsible Diagnostics Drawer */}
          {diagnosticsOpen && mapDoc.diagnostics.length > 0 && (
            <div className="shrink-0 border-b border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
              <div className="mb-1 flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  {isZh ? "解析诊断提示" : "Parse Diagnostics"}
                </span>
                <button
                  type="button"
                  onClick={() => setDiagnosticsOpen(false)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <ul className="max-h-24 space-y-0.5 overflow-auto text-[11px]">
                {mapDoc.diagnostics.map((item, idx) => (
                  <li
                    key={idx}
                    className={
                      item.severity === "error" ? "text-[var(--status-error)]" : "text-[var(--status-connecting)]"
                    }
                  >
                    {item.line ? (isZh ? `第 ${item.line} 行：` : `Line ${item.line}: `) : ""}
                    {item.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Main Workspace Area */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Upper Region: Treemap + Inspector */}
            {layoutMode !== "table" && (
              <div
                className={`flex min-h-0 overflow-hidden ${
                  layoutMode === "split" ? "h-[56%] min-h-[290px] border-b border-[var(--border-default)]" : "flex-1"
                }`}
              >
                {/* Treemap Column */}
                <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                  {/* Breadcrumb + Treemap Search Bar */}
                  <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1.5">
                    <div className="flex min-w-0 items-center gap-1 overflow-x-auto text-xs">
                      <button
                        type="button"
                        disabled={focusNodeId === "root"}
                        onClick={handleGoUp}
                        title={isZh ? "返回上一级 (Esc)" : "Go up one level (Esc)"}
                        className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                      >
                        <ArrowLeft className="h-3 w-3" />
                        <span>{isZh ? "上级" : "Up"}</span>
                      </button>

                      <nav className="ml-1 flex items-center gap-0.5 overflow-x-auto" aria-label="Breadcrumb">
                        {breadcrumbs.map((crumb, idx) => {
                          const isLast = idx === breadcrumbs.length - 1;
                          return (
                            <React.Fragment key={crumb.id}>
                              {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />}
                              <button
                                type="button"
                                onClick={() => setFocusNodeId(crumb.id)}
                                className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs transition-colors ${
                                  isLast
                                    ? "font-semibold text-[var(--text-primary)]"
                                    : "text-[var(--text-link)] hover:bg-[var(--bg-hover)]"
                                }`}
                              >
                                {displayTreeNodeName(crumb, isZh)}
                              </button>
                            </React.Fragment>
                          );
                        })}
                      </nav>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <div className="relative">
                        <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                        <input
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder={isZh ? "高亮/跳转模块或符号…" : "Highlight / jump…"}
                          className="h-6 w-44 rounded border border-[var(--border-default)] bg-[var(--bg-input)] pr-6 pl-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery("")}
                            className="absolute top-1/2 right-1.5 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={handleResetView}
                        title={isZh ? "重置视图" : "Reset view"}
                        className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span className="hidden sm:inline">{isZh ? "重置" : "Reset"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setInspectorOpen((v) => !v)}
                        className={`inline-flex h-6 items-center rounded border px-2 text-[11px] transition-colors ${
                          inspectorOpen
                            ? "border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-link)]"
                            : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {isZh ? "详情" : "Inspector"}
                      </button>
                    </div>
                  </div>

                  {/* Quick Jump Search Results Bar */}
                  {searchQuery.trim() && searchResults.length > 0 && (
                    <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-1">
                      <span className="shrink-0 text-[10px] font-medium text-[var(--text-muted)]">
                        {isZh ? "匹配跳转:" : "Matches:"}
                      </span>
                      {searchResults.map((node) => (
                        <button
                          key={node.id}
                          type="button"
                          onClick={() => jumpToNode(node)}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-2 py-0.5 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-selected)]"
                        >
                          <span className="max-w-[160px] truncate font-medium">
                            {displayTreeNodeName(node, isZh)}
                          </span>
                          <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            {formatBytes(getNodeMetric(node, metric))}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Treemap SVG Canvas */}
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <MapTreemap
                      root={focusNode}
                      totalMetricBytes={totalMetricBytes}
                      metric={metric}
                      query={searchQuery}
                      selectedNodeId={selectedNodeId}
                      isZh={isZh}
                      svgRef={svgRef}
                      onSelect={(node) => setSelectedNodeId(node.id)}
                      onDrilldown={handleDrilldown}
                    />
                  </div>
                </div>

                {/* Right Side Node Inspector */}
                {inspectorOpen && (
                  <aside className="hidden w-[290px] shrink-0 flex-col border-l border-[var(--border-default)] bg-[var(--bg-panel)] md:flex xl:w-[320px]">
                    <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {isZh ? "节点详情" : "Node Inspector"}
                      </span>
                      {selectedNode && selectedNode.children.length > 0 && selectedNode.id !== focusNodeId && (
                        <button
                          type="button"
                          onClick={() => handleDrilldown(selectedNode)}
                          className="rounded bg-[var(--accent-primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-link)] hover:bg-[var(--bg-selected)]"
                        >
                          {isZh ? "下钻" : "Drill In"}
                        </button>
                      )}
                    </div>

                    {selectedNode ? (
                      <div className="flex-1 overflow-y-auto p-3 text-xs">
                        <div className="border-b border-[var(--border-subtle)] pb-2.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ background: CATEGORY_COLORS[selectedNode.category ?? "other"] }}
                            />
                            <strong className="break-all text-[var(--text-primary)]">
                              {displayTreeNodeName(selectedNode, isZh)}
                            </strong>
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                            <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 uppercase">
                              {selectedNode.kind}
                            </span>
                            <span>{CATEGORY_LABELS[selectedNode.category ?? "other"]}</span>
                            {totalMetricBytes > 0 && (
                              <span className="font-mono-tabular text-[var(--text-link)]">
                                {((getNodeMetric(selectedNode, metric) / totalMetricBytes) * 100).toFixed(2)}%
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="font-mono-tabular grid grid-cols-2 gap-y-1.5 border-b border-[var(--border-subtle)] py-2.5 text-[11px]">
                          <span className="text-[var(--text-muted)]">Flash</span>
                          <span className="text-right font-semibold text-[var(--text-primary)]">
                            {formatBytes(selectedNode.totals.flashBytes)}
                          </span>
                          <span className="text-[var(--text-muted)]">RAM</span>
                          <span className="text-right font-semibold text-[var(--text-primary)]">
                            {formatBytes(selectedNode.totals.ramBytes)}
                          </span>
                          <span className="text-[var(--text-muted)]">{isZh ? "总字节" : "Total Size"}</span>
                          <span className="text-right text-[var(--text-secondary)]">
                            {formatBytes(selectedNode.totals.sizeBytes)}
                          </span>
                          <span className="text-[var(--text-muted)]">{isZh ? "包含段" : "Sections"}</span>
                          <span className="truncate text-right text-[var(--text-secondary)]" title={selectedNode.sectionNames.join(", ")}>
                            {selectedNode.sectionNames.join(", ") || "—"}
                          </span>
                        </div>

                        <div className="mt-2.5 space-y-1.5">
                          <div className="text-[11px] font-medium text-[var(--text-muted)]">
                            {isZh
                              ? `关联条目 (${selectedEntries.length})`
                              : `Allocations (${selectedEntries.length})`}
                          </div>
                          {selectedEntries.slice(0, 30).map((entry) => (
                            <div
                              key={entry.id}
                              className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                            >
                              <div className="break-all font-medium text-[var(--text-primary)]">{entry.symbol}</div>
                              <div className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                                {entry.module} · {entry.section}
                              </div>
                              <div className="font-mono-tabular mt-1 flex items-center justify-between text-[10px] text-[var(--text-secondary)]">
                                <span>
                                  F: {formatBytes(entry.flashBytes)} / R: {formatBytes(entry.ramBytes)}
                                </span>
                                <span className="text-[var(--text-muted)]">
                                  {formatHexAddr(entry.address)} · L{entry.sourceLine}
                                </span>
                              </div>
                            </div>
                          ))}
                          {selectedEntries.length > 30 && (
                            <div className="text-center text-[10px] text-[var(--text-muted)]">
                              {isZh
                                ? `仅展示前 30 条，共 ${selectedEntries.length} 条（可在下方表格查看全部）`
                                : `Showing top 30 of ${selectedEntries.length} (see breakdown table below)`}
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-[var(--text-muted)]">
                        {isZh
                          ? "点击 Treemap 区块或下方表格条目查看详细内存占用与符号地址。"
                          : "Click any Treemap tile or table row to inspect detailed memory usage & addresses."}
                      </div>
                    )}
                  </aside>
                )}
              </div>
            )}

            {/* Lower Region: Searchable & Sortable Module / Symbol Breakdown Table */}
            {layoutMode !== "treemap" && (
              <section className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-panel)]">
                {/* Table Controls Header */}
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-3 py-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {/* Modules vs Symbols toggle */}
                    <div className="flex items-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTableMode("modules");
                          setShowAllRows(false);
                        }}
                        className={`h-6 rounded px-2 text-[11px] font-medium transition-colors ${
                          tableMode === "modules"
                            ? "bg-[var(--accent-primary)] text-[var(--text-inverse)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {isZh ? `模块汇总 (${moduleRows.length})` : `Modules (${moduleRows.length})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTableMode("symbols");
                          setShowAllRows(false);
                        }}
                        className={`h-6 rounded px-2 text-[11px] font-medium transition-colors ${
                          tableMode === "symbols"
                            ? "bg-[var(--accent-primary)] text-[var(--text-inverse)]"
                            : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {isZh ? `符号明细 (${mapDoc.allocations.length})` : `Symbols (${mapDoc.allocations.length})`}
                      </button>
                    </div>

                    {/* Category Filter Pills */}
                    <div className="flex flex-wrap items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setTableCategory("all")}
                        className={`h-6 rounded px-2 text-[11px] transition-colors ${
                          tableCategory === "all"
                            ? "bg-[var(--bg-selected)] font-medium text-[var(--text-link)]"
                            : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {isZh ? "全部" : "All"}
                      </button>
                      {ALL_CATEGORIES.map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setTableCategory(cat)}
                          className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] transition-colors ${
                            tableCategory === cat
                              ? "bg-[var(--bg-selected)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <span className="h-2 w-2 rounded-full" style={{ background: CATEGORY_COLORS[cat] }} />
                          <span>{CATEGORY_LABELS[cat]}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Table Search Input */}
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        value={tableSearch}
                        onChange={(e) => {
                          setTableSearch(e.target.value);
                          setShowAllRows(false);
                        }}
                        placeholder={isZh ? "筛选模块 / 符号 / 段…" : "Filter module / symbol / section…"}
                        className="h-6 w-52 rounded border border-[var(--border-default)] bg-[var(--bg-input)] pr-6 pl-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                      />
                      {tableSearch && (
                        <button
                          type="button"
                          onClick={() => setTableSearch("")}
                          className="absolute top-1/2 right-1.5 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      {activeTableCount} {isZh ? "项" : "rows"}
                    </span>
                  </div>
                </div>

                {/* Scrollable Table */}
                <div className="min-h-0 flex-1 overflow-auto">
                  {tableMode === "modules" ? (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] text-[11px] font-semibold text-[var(--text-secondary)] shadow-[0_1px_0_var(--border-default)]">
                        <tr>
                          <th
                            className="cursor-pointer px-3 py-1.5 hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("module")}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isZh ? "模块 (Object / Archive)" : "Module (Object / Archive)"}
                              {renderSortIcon("module")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("category")}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isZh ? "主分类" : "Category"}
                              {renderSortIcon("category")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("section")}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isZh ? "分区" : "Regions"}
                              {renderSortIcon("section")}
                            </span>
                          </th>
                          <th className="px-2.5 py-1.5 text-right">{isZh ? "符号数" : "Syms"}</th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 text-right hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("flash")}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              Flash {renderSortIcon("flash")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 text-right hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("ram")}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              RAM {renderSortIcon("ram")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-3 py-1.5 text-right hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("percent")}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              {metric === "flash"
                                ? isZh
                                  ? "Flash 占比"
                                  : "Flash %"
                                : isZh
                                  ? "RAM 占比"
                                  : "RAM %"}
                              {renderSortIcon("percent")}
                            </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {displayedModules.map((row) => {
                          const mVal = metric === "flash" ? row.flashBytes : row.ramBytes;
                          const pct = totalMetricBytes > 0 ? (mVal / totalMetricBytes) * 100 : 0;
                          const isSelected = selectedNode?.kind === "module" && selectedNode.name === row.module;
                          return (
                            <tr
                              key={row.module}
                              onClick={() => jumpToModuleByName(row.module)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
                              }`}
                            >
                              <td className="font-mono-tabular max-w-[300px] truncate px-3 py-1.5 font-medium text-[var(--text-primary)]">
                                <HighlightedText text={row.module} query={effectiveTableQuery} />
                              </td>
                              <td className="px-2.5 py-1.5">
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                                  <span
                                    className="h-2 w-2 rounded-full"
                                    style={{ background: CATEGORY_COLORS[row.category] }}
                                  />
                                  {CATEGORY_LABELS[row.category]}
                                </span>
                              </td>
                              <td className="font-mono-tabular max-w-[160px] truncate px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
                                {row.regions.join(", ") || "—"}
                              </td>
                              <td className="font-mono-tabular px-2.5 py-1.5 text-right text-[var(--text-muted)]">
                                {row.symbolCount}
                              </td>
                              <td className="font-mono-tabular px-2.5 py-1.5 text-right text-[var(--text-primary)]">
                                {formatBytes(row.flashBytes)}
                              </td>
                              <td className="font-mono-tabular px-2.5 py-1.5 text-right text-[var(--text-primary)]">
                                {formatBytes(row.ramBytes)}
                              </td>
                              <td className="font-mono-tabular px-3 py-1.5 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-[var(--bg-active)] sm:block">
                                    <div
                                      className="h-full rounded-full"
                                      style={{
                                        width: `${Math.min(100, pct)}%`,
                                        background: CATEGORY_COLORS[row.category]
                                      }}
                                    />
                                  </div>
                                  <span className="w-12 text-right text-[11px] text-[var(--text-secondary)]">
                                    {pct.toFixed(2)}%
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                        {displayedModules.length === 0 && (
                          <tr>
                            <td colSpan={7} className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                              {isZh ? "没有匹配的模块记录" : "No matching modules"}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 z-10 bg-[var(--bg-surface)] text-[11px] font-semibold text-[var(--text-secondary)] shadow-[0_1px_0_var(--border-default)]">
                        <tr>
                          <th
                            className="cursor-pointer px-3 py-1.5 hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("name")}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isZh ? "符号" : "Symbol"} {renderSortIcon("name")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("module")}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isZh ? "模块" : "Module"} {renderSortIcon("module")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("section")}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isZh ? "段" : "Section"} {renderSortIcon("section")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("category")}
                          >
                            <span className="inline-flex items-center gap-1">
                              {isZh ? "分类" : "Category"} {renderSortIcon("category")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 text-right hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("address")}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              {isZh ? "地址" : "Address"} {renderSortIcon("address")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 text-right hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("flash")}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              Flash {renderSortIcon("flash")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-2.5 py-1.5 text-right hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("ram")}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              RAM {renderSortIcon("ram")}
                            </span>
                          </th>
                          <th
                            className="cursor-pointer px-3 py-1.5 text-right hover:text-[var(--text-primary)]"
                            onClick={() => toggleSort("percent")}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              % {renderSortIcon("percent")}
                            </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {displayedSymbols.map((entry) => {
                          const mVal = metric === "flash" ? entry.flashBytes : entry.ramBytes;
                          const pct = totalMetricBytes > 0 ? (mVal / totalMetricBytes) * 100 : 0;
                          const isSelected = selectedNode?.entryIds.includes(entry.id) && selectedNode.kind === "symbol";
                          return (
                            <tr
                              key={entry.id}
                              onClick={() => jumpToAllocation(entry)}
                              className={`cursor-pointer transition-colors ${
                                isSelected ? "bg-[var(--bg-selected)]" : "hover:bg-[var(--bg-hover)]"
                              }`}
                            >
                              <td className="font-mono-tabular max-w-[220px] truncate px-3 py-1.5 font-medium text-[var(--text-primary)]">
                                <HighlightedText text={entry.symbol} query={effectiveTableQuery} />
                              </td>
                              <td className="font-mono-tabular max-w-[180px] truncate px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
                                <HighlightedText text={entry.module} query={effectiveTableQuery} />
                              </td>
                              <td className="font-mono-tabular max-w-[160px] truncate px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
                                <HighlightedText text={entry.section} query={effectiveTableQuery} />
                              </td>
                              <td className="px-2.5 py-1.5">
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                                  <span
                                    className="h-2 w-2 rounded-full"
                                    style={{ background: CATEGORY_COLORS[entry.category] }}
                                  />
                                  {CATEGORY_LABELS[entry.category]}
                                </span>
                              </td>
                              <td className="font-mono-tabular px-2.5 py-1.5 text-right text-[11px] text-[var(--text-muted)]">
                                {formatHexAddr(entry.address)}
                              </td>
                              <td className="font-mono-tabular px-2.5 py-1.5 text-right text-[var(--text-primary)]">
                                {formatBytes(entry.flashBytes)}
                              </td>
                              <td className="font-mono-tabular px-2.5 py-1.5 text-right text-[var(--text-primary)]">
                                {formatBytes(entry.ramBytes)}
                              </td>
                              <td className="font-mono-tabular px-3 py-1.5 text-right text-[11px] text-[var(--text-secondary)]">
                                {pct.toFixed(2)}%
                              </td>
                            </tr>
                          );
                        })}
                        {displayedSymbols.length === 0 && (
                          <tr>
                            <td colSpan={8} className="px-4 py-8 text-center text-xs text-[var(--text-muted)]">
                              {isZh ? "没有匹配的符号记录" : "No matching symbols"}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}

                  {!showAllRows && activeTableCount > 200 && (
                    <div className="flex items-center justify-center border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2">
                      <button
                        type="button"
                        onClick={() => setShowAllRows(true)}
                        className="rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 py-1 text-xs text-[var(--text-link)] hover:bg-[var(--bg-hover)]"
                      >
                        {isZh
                          ? `显示全部 ${activeTableCount} 条（当前仅渲染前 200 条）`
                          : `Show all ${activeTableCount} rows (currently rendering top 200)`}
                      </button>
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>
        </>
      )}

      {/* Paste .map Text Modal */}
      {pasteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-modal-backdrop)] p-4"
          onClick={() => setPasteOpen(false)}
        >
          <div
            className="flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-panel)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
                <ClipboardPaste className="h-4 w-4 text-[var(--accent-primary)]" />
                <span>{isZh ? "粘贴链接器 .map 文件内容" : "Paste Linker .map Content"}</span>
              </div>
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <textarea
                value={pasteDraft}
                onChange={(e) => setPasteDraft(e.target.value)}
                rows={14}
                spellCheck={false}
                placeholder={
                  isZh
                    ? "将 GNU ld / Keil MDK / ESP-IDF / ArtInChip 生成的 .map 文本粘贴到此…"
                    : "Paste GNU ld / Keil MDK / ESP-IDF / ArtInChip .map text here…"
                }
                className="font-mono-tabular w-full resize-y rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-2.5">
              <button
                type="button"
                onClick={() => setPasteOpen(false)}
                className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={!pasteDraft.trim()}
                onClick={handleApplyPaste}
                className="h-7 rounded bg-[var(--accent-primary)] px-3.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-40"
              >
                {isZh ? "解析并可视化" : "Parse & Visualize"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Braces,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Code2,
  Copy,
  History,
  Minimize2,
  Search,
  Sparkles,
  Trash2,
  WrapText,
  X,
} from "lucide-react";
import { CodeEditor } from "@/components/common/CodeEditor";
import { useI18nStore } from "@/core/i18n";
import {
  buildJsonTree,
  clearHistory,
  compressJson,
  createHistoryEntry,
  escapeJsonText,
  formatJson,
  generateCode,
  loadHistory,
  parseJson,
  removeHistory,
  saveHistory,
  unescapeJsonText,
  type CodeTarget,
  type HistoryEntry,
  type JsonTreeNode,
} from "../logic";

export interface JsonToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type ResultMode = "tree" | "code";
type IndentSize = 2 | 4;

const SAMPLE_JSON = `{
  "device": "STM32H743-Node",
  "firmware_version": "2.4.1",
  "active": true,
  "baud_rate": 921600,
  "channels": [
    { "id": 0, "name": "telemetry", "unit": "mV", "scale": 0.01 },
    { "id": 1, "name": "temperature", "unit": "C", "scale": 0.1 }
  ],
  "diagnostics": {
    "crc_ok": true,
    "last_error": null
  }
}`;

function nodeMatchesSearch(node: JsonTreeNode, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  if (
    node.key.toLowerCase().includes(q) ||
    node.valuePreview.toLowerCase().includes(q) ||
    node.path.toLowerCase().includes(q)
  ) {
    return true;
  }
  return Boolean(node.children?.some((child) => nodeMatchesSearch(child, q)));
}

function typeBadgeColor(type: JsonTreeNode["type"]): string {
  switch (type) {
    case "string":
      return "text-[var(--status-connected)]";
    case "number":
      return "text-[var(--accent-cyan)]";
    case "boolean":
      return "text-[var(--log-warn)]";
    case "null":
      return "text-[var(--text-muted)] italic";
    case "array":
    case "object":
      return "text-[var(--text-link)]";
  }
}

interface TreeRowProps {
  node: JsonTreeNode;
  depth: number;
  searchQuery: string;
  expandToken: number;
  collapseToken: number;
  copiedKey: string | null;
  onCopy: (key: string, value: string) => void;
  tr: (zh: string, en: string) => string;
}

const JsonTreeItem: React.FC<TreeRowProps> = React.memo(
  ({ node, depth, searchQuery, expandToken, collapseToken, copiedKey, onCopy, tr }) => {
    const hasChildren = Boolean(node.children && node.children.length > 0);
    const [expanded, setExpanded] = useState<boolean>(depth < 2);

    useEffect(() => {
      if (expandToken > 0) setExpanded(true);
    }, [expandToken]);

    useEffect(() => {
      if (collapseToken > 0) setExpanded(false);
    }, [collapseToken]);

    const visibleChildren = useMemo(() => {
      if (!node.children) return [];
      if (!searchQuery) return node.children;
      return node.children.filter((child) => nodeMatchesSearch(child, searchQuery));
    }, [node.children, searchQuery]);

    const isDirectMatch = useMemo(() => {
      if (!searchQuery) return false;
      const q = searchQuery.toLowerCase();
      return (
        node.key.toLowerCase().includes(q) ||
        node.valuePreview.toLowerCase().includes(q) ||
        node.path.toLowerCase().includes(q)
      );
    }, [node.key, node.path, node.valuePreview, searchQuery]);

    const effectiveExpanded = searchQuery ? visibleChildren.length > 0 || expanded : expanded;
    const pathCopyId = `path-${node.id}`;
    const valCopyId = `val-${node.id}`;

    return (
      <div className="select-text">
        <div
          className={`group flex items-center gap-1.5 rounded px-1.5 py-1 text-xs transition-colors hover:bg-[var(--bg-hover)] ${
            isDirectMatch ? "bg-[var(--highlight-bg)]" : ""
          }`}
          style={{ paddingLeft: `${depth * 16 + 6}px` }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
              aria-label={effectiveExpanded ? tr("折叠", "Collapse") : tr("展开", "Expand")}
            >
              {effectiveExpanded ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <span className="h-4 w-4 shrink-0" />
          )}

          <span className="font-mono-tabular shrink-0 font-semibold text-[var(--text-primary)]">
            {node.key}
          </span>
          <span className="text-[var(--text-muted)]">:</span>

          <span
            className={`font-mono-tabular min-w-0 flex-1 truncate ${typeBadgeColor(node.type)}`}
            title={node.valuePreview}
          >
            {node.valuePreview}
          </span>

          <span className="hidden shrink-0 items-center gap-1 group-hover:inline-flex">
            <button
              type="button"
              onClick={() => onCopy(pathCopyId, node.path)}
              title={`${tr("复制路径", "Copy Path")}: ${node.path}`}
              className="inline-flex h-5 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-1.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
            >
              {copiedKey === pathCopyId ? (
                <Check className="h-2.5 w-2.5 text-[var(--status-connected)]" />
              ) : (
                <Copy className="h-2.5 w-2.5" />
              )}
              <span>{tr("路径", "Path")}</span>
            </button>
            {!hasChildren && (
              <button
                type="button"
                onClick={() =>
                  onCopy(
                    valCopyId,
                    node.type === "string"
                      ? node.valuePreview.slice(1, -1)
                      : node.valuePreview,
                  )
                }
                title={tr("复制值", "Copy Value")}
                className="inline-flex h-5 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-1.5 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
              >
                {copiedKey === valCopyId ? (
                  <Check className="h-2.5 w-2.5 text-[var(--status-connected)]" />
                ) : (
                  <Copy className="h-2.5 w-2.5" />
                )}
                <span>{tr("值", "Val")}</span>
              </button>
            )}
          </span>
        </div>

        {hasChildren && effectiveExpanded && (
          <div>
            {visibleChildren.map((child) => (
              <JsonTreeItem
                key={child.id}
                node={child}
                depth={depth + 1}
                searchQuery={searchQuery}
                expandToken={expandToken}
                collapseToken={collapseToken}
                copiedKey={copiedKey}
                onCopy={onCopy}
                tr={tr}
              />
            ))}
          </div>
        )}
      </div>
    );
  },
);

JsonTreeItem.displayName = "JsonTreeItem";

export const JsonToolPanel: React.FC<JsonToolPanelProps> = ({
  sessionId,
  isActive,
  onTitleChange: _onTitleChange,
}) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const tr = useCallback((zh: string, en: string) => (isZh ? zh : en), [isZh]);

  const [input, setInput] = useState<string>(SAMPLE_JSON);
  const [indent, setIndent] = useState<IndentSize>(2);
  const [wordWrap, setWordWrap] = useState<boolean>(false);
  const [resultMode, setResultMode] = useState<ResultMode>("tree");
  const [codeTarget, setCodeTarget] = useState<CodeTarget>("typescript");
  const [rootTypeName, setRootTypeName] = useState<string>("Root");
  const [treeSearch, setTreeSearch] = useState<string>("");
  const [expandToken, setExpandToken] = useState<number>(0);
  const [collapseToken, setCollapseToken] = useState<number>(0);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [historyEntries, setHistoryEntries] = useState<HistoryEntry[]>(() => loadHistory());
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const lastSavedRef = useRef<string>("");
  const statusTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const showStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage("");
    }, 2200);
  }, []);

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

  const parsed = useMemo(() => {
    if (!input.trim()) return null;
    return parseJson(input);
  }, [input]);

  // Persist valid JSON snapshots into local history (debounced slightly)
  useEffect(() => {
    if (!parsed?.ok) return;
    const trimmed = input.trim();
    if (!trimmed || trimmed === lastSavedRef.current) return;

    const timer = window.setTimeout(() => {
      lastSavedRef.current = trimmed;
      setHistoryEntries(saveHistory(createHistoryEntry(input)));
    }, 600);
    return () => window.clearTimeout(timer);
  }, [input, parsed?.ok]);

  const treeNodes = useMemo(() => {
    if (!parsed?.ok || parsed.data === undefined) return [];
    const nodes = buildJsonTree(parsed.data);
    if (!treeSearch.trim()) return nodes;
    return nodes.filter((node) => nodeMatchesSearch(node, treeSearch.trim()));
  }, [parsed, treeSearch]);

  const generatedCode = useMemo(() => {
    if (!parsed?.ok || parsed.data === undefined) return "";
    const res = generateCode(parsed.data, codeTarget, rootTypeName);
    return res.ok ? res.data ?? "" : res.error ?? "";
  }, [codeTarget, parsed, rootTypeName]);

  const errorMeta = useMemo(() => {
    if (!parsed || parsed.ok) return null;
    const location =
      parsed.errorLine !== undefined && parsed.errorColumn !== undefined
        ? tr(
            `第 ${parsed.errorLine} 行，第 ${parsed.errorColumn} 列附近存在语法错误`,
            `Syntax error near line ${parsed.errorLine}, column ${parsed.errorColumn}`,
          )
        : tr("JSON 语法不合法", "Invalid JSON syntax");
    const pointer =
      parsed.errorColumn !== undefined
        ? `${" ".repeat(Math.max(parsed.errorColumn - 1, 0))}^`
        : "";
    return {
      location,
      message: parsed.error ?? tr("JSON 解析失败", "JSON parse failed"),
      snippet: parsed.errorSnippet ?? "",
      pointer,
    };
  }, [parsed, tr]);

  const handleFormat = () => {
    const res = formatJson(input, indent);
    if (res.ok && res.data !== undefined) {
      setInput(res.data);
      showStatus(tr("已格式化 JSON", "Formatted JSON"));
    } else if (res.error) {
      showStatus(res.error);
    }
  };

  const handleMinify = () => {
    const res = compressJson(input);
    if (res.ok && res.data !== undefined) {
      setInput(res.data);
      showStatus(tr("已压缩为单行", "Minified JSON"));
    } else if (res.error) {
      showStatus(res.error);
    }
  };

  const handleEscape = () => {
    if (!input) return;
    setInput(escapeJsonText(input));
    showStatus(tr("已转义 JSON 字符串", "Escaped JSON text"));
  };

  const handleUnescape = () => {
    const res = unescapeJsonText(input);
    if (res.ok && res.data !== undefined) {
      setInput(res.data);
      showStatus(tr("已去除转义", "Unescaped JSON text"));
    } else {
      showStatus(res.error ?? tr("反转义失败", "Failed to unescape"));
    }
  };

  const handleValidate = () => {
    if (!input.trim()) {
      showStatus(tr("请输入 JSON 内容", "Please enter JSON content"));
      return;
    }
    if (parsed?.ok) {
      showStatus(tr("JSON 校验通过", "Valid JSON"));
    } else {
      showStatus(errorMeta?.location ?? tr("JSON 不合法", "Invalid JSON"));
    }
  };

  const handleLoadSample = () => {
    setInput(SAMPLE_JSON);
    showStatus(tr("已载入示例 JSON", "Loaded sample JSON"));
  };

  const lineCount = useMemo(() => (input ? input.split("\n").length : 0), [input]);

  return (
    <div
      data-session-id={sessionId}
      data-active={isActive}
      className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]"
    >
      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleFormat}
            className="inline-flex h-7 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] transition-colors hover:bg-[var(--accent-primary-hover)]"
          >
            <Braces className="h-3.5 w-3.5" />
            <span>{tr("格式化", "Format")}</span>
          </button>

          <select
            aria-label={tr("缩进空格数", "Indentation")}
            value={indent}
            onChange={(e) => setIndent(Number(e.target.value) as IndentSize)}
            className="font-mono-tabular h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
          >
            <option value={2}>{tr("2 空格", "2 spaces")}</option>
            <option value={4}>{tr("4 空格", "4 spaces")}</option>
          </select>

          <button
            type="button"
            onClick={handleMinify}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            <span>{tr("压缩", "Minify")}</span>
          </button>

          <button
            type="button"
            onClick={handleEscape}
            className="inline-flex h-7 items-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {tr("转义", "Escape")}
          </button>

          <button
            type="button"
            onClick={handleUnescape}
            className="inline-flex h-7 items-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {tr("去转义", "Unescape")}
          </button>

          <button
            type="button"
            onClick={handleValidate}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-connected)]" />
            <span>{tr("校验", "Validate")}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWordWrap((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-xs transition-colors ${
              wordWrap
                ? "border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-link)]"
                : "border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            }`}
            title={tr("切换自动换行", "Toggle word wrap")}
          >
            <WrapText className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void triggerCopy("input-json", input)}
            disabled={!input}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            {copiedKey === "input-json" ? (
              <Check className="h-3.5 w-3.5 text-[var(--status-connected)]" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{tr("复制", "Copy")}</span>
          </button>

          <button
            type="button"
            onClick={handleLoadSample}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--accent-cyan)]" />
            <span>{tr("示例", "Sample")}</span>
          </button>

          <button
            type="button"
            onClick={() => setInput("")}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{tr("清空", "Clear")}</span>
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
            <span>{tr("历史", "History")}</span>
            {historyEntries.length > 0 && (
              <span className="font-mono-tabular rounded bg-[var(--bg-surface)] px-1 text-[10px] text-[var(--text-muted)]">
                {historyEntries.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Optional Collapsible History Drawer */}
        {historyOpen && (
          <aside className="flex w-60 shrink-0 flex-col border-r border-[var(--border-default)] bg-[var(--bg-sidebar)]">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                {tr("本地历史记录", "Local History")}
              </span>
              <div className="flex items-center gap-1">
                {historyEntries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setHistoryEntries(clearHistory())}
                    className="rounded px-1.5 py-0.5 text-[11px] text-[var(--status-error)] hover:bg-[var(--status-error-bg)]"
                  >
                    {tr("清空", "Clear")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {historyEntries.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  {tr("暂无历史记录", "No history yet")}
                </div>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {historyEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="group flex items-start gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 hover:border-[var(--border-strong)]"
                    >
                      <button
                        type="button"
                        onClick={() => setInput(entry.raw)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="text-[10px] text-[var(--text-muted)]">
                          {new Date(entry.createdAt).toLocaleString()}
                        </div>
                        <div className="font-mono-tabular mt-0.5 truncate text-[11px] text-[var(--text-primary)]">
                          {entry.preview}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryEntries(removeHistory(entry.id))}
                        className="shrink-0 rounded p-1 text-[var(--text-muted)] opacity-60 hover:bg-[var(--status-error-bg)] hover:text-[var(--status-error)] hover:opacity-100"
                        title={tr("删除", "Delete")}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Editor + Result Split */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 lg:grid-cols-2">
          {/* Left: JSON Editor */}
          <section className="flex min-h-0 flex-col gap-2 overflow-hidden">
            <div className="flex shrink-0 items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--text-secondary)]">
                {tr("JSON 编辑器", "JSON Input")}
              </span>
              <div className="flex items-center gap-2">
                {parsed &&
                  (parsed.ok ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-connected-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-connected)]">
                      <CheckCircle2 className="h-3 w-3" />
                      <span>{tr("合法 JSON", "Valid")}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--status-error-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--status-error)]">
                      <AlertCircle className="h-3 w-3" />
                      <span>
                        {parsed.errorLine
                          ? tr(`第 ${parsed.errorLine} 行错误`, `Error L${parsed.errorLine}`)
                          : tr("语法错误", "Invalid")}
                      </span>
                    </span>
                  ))}
                <span className="font-mono-tabular text-[var(--text-muted)]">
                  {lineCount} {tr("行", "lines")} · {input.length} {tr("字符", "chars")}
                </span>
              </div>
            </div>

            <CodeEditor
              value={input}
              onChange={setInput}
              errorLine={parsed && !parsed.ok ? parsed.errorLine ?? null : null}
              wordWrap={wordWrap}
              className="min-h-0 flex-1"
              minHeight="240px"
              placeholder={tr("在此输入或粘贴 JSON…", "Enter or paste JSON here…")}
              ariaLabel={tr("JSON 输入编辑器", "JSON input editor")}
            />
          </section>

          {/* Right: Tree Viewer / Codegen */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--bg-panel)]">
            {/* Result Mode Tabs & Controls */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-2.5 py-1.5">
              <div className="flex items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                <button
                  type="button"
                  onClick={() => setResultMode("tree")}
                  className={`inline-flex h-6 items-center gap-1 rounded px-2.5 text-xs font-medium transition-colors ${
                    resultMode === "tree"
                      ? "bg-[var(--accent-primary)] text-[var(--text-inverse)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Braces className="h-3 w-3" />
                  <span>{tr("树视图", "Tree View")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setResultMode("code")}
                  className={`inline-flex h-6 items-center gap-1 rounded px-2.5 text-xs font-medium transition-colors ${
                    resultMode === "code"
                      ? "bg-[var(--accent-primary)] text-[var(--text-inverse)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Code2 className="h-3 w-3" />
                  <span>{tr("代码生成", "Codegen")}</span>
                </button>
              </div>

              {resultMode === "tree" ? (
                <div className="flex items-center gap-1.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={treeSearch}
                      onChange={(e) => setTreeSearch(e.target.value)}
                      placeholder={tr("搜索键 / 值 / 路径…", "Search key / value / path…")}
                      className="h-6 w-40 rounded border border-[var(--border-default)] bg-[var(--bg-input)] pl-6 pr-2 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandToken((t) => t + 1)}
                    title={tr("全部展开", "Expand All")}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-1.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <ChevronsUpDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCollapseToken((t) => t + 1)}
                    title={tr("全部折叠", "Collapse All")}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-1.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <ChevronsDownUp className="h-3 w-3" />
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
                    {(
                      [
                        { id: "typescript", label: "TypeScript" },
                        { id: "java", label: "Java" },
                        { id: "rust", label: "Rust" },
                        { id: "cpp", label: "C++" },
                      ] as const
                    ).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setCodeTarget(id)}
                        className={`h-5 rounded px-2 text-[11px] font-medium transition-colors ${
                          codeTarget === id
                            ? "bg-[var(--bg-selected)] text-[var(--text-link)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    value={rootTypeName}
                    onChange={(e) => setRootTypeName(e.target.value)}
                    placeholder={tr("根类型名", "Root type")}
                    title={tr("根类型名称", "Root type name")}
                    className="font-mono-tabular h-6 w-28 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                  />

                  <button
                    type="button"
                    disabled={!generatedCode}
                    onClick={() => void triggerCopy("codegen-out", generatedCode)}
                    className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
                  >
                    {copiedKey === "codegen-out" ? (
                      <Check className="h-3 w-3 text-[var(--status-connected)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{tr("复制代码", "Copy")}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Result Body */}
            <div className="min-h-0 flex-1 overflow-auto p-2.5">
              {!input.trim() ? (
                <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
                  {tr("请在左侧输入 JSON 数据", "Enter JSON data on the left to inspect")}
                </div>
              ) : errorMeta ? (
                <div className="flex flex-col gap-2 rounded-lg border border-[var(--status-error)] bg-[var(--status-error-bg)] p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-[var(--status-error)]">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{errorMeta.location}</span>
                  </div>
                  <p className="m-0 text-[var(--text-primary)]">{errorMeta.message}</p>
                  {errorMeta.snippet && (
                    <pre className="font-mono-tabular m-0 overflow-x-auto rounded border border-[var(--border-default)] bg-[var(--bg-terminal)] p-2.5 text-[11px] leading-relaxed text-[var(--log-error)]">
                      {errorMeta.snippet}
                      {errorMeta.pointer ? `\n${errorMeta.pointer}` : ""}
                    </pre>
                  )}
                </div>
              ) : resultMode === "tree" ? (
                treeNodes.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
                    {tr("没有匹配的节点", "No matching nodes")}
                  </div>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    {treeNodes.map((node) => (
                      <JsonTreeItem
                        key={node.id}
                        node={node}
                        depth={0}
                        searchQuery={treeSearch.trim()}
                        expandToken={expandToken}
                        collapseToken={collapseToken}
                        copiedKey={copiedKey}
                        onCopy={(k, v) => void triggerCopy(k, v)}
                        tr={tr}
                      />
                    ))}
                  </div>
                )
              ) : (
                <CodeEditor
                  value={generatedCode}
                  readOnly
                  wordWrap={wordWrap}
                  className="h-full"
                  minHeight="240px"
                  ariaLabel={tr("生成的代码输出", "Generated code output")}
                />
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Footer Status Bar */}
      {statusMessage && (
        <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-statusbar)] px-3 py-1 text-[11px] text-[var(--text-link)]">
          {statusMessage}
        </div>
      )}
    </div>
  );
};

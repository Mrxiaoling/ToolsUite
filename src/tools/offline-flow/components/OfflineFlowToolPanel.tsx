import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  GitBranch,
  LayoutDashboard,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  X
} from "lucide-react";
import { useI18nStore } from "@/core/i18n";
import { useThemeStore } from "@/core/theme/useThemeStore";
import { pushMermaidImport, requestOpenTool } from "@/core/tool-bridge";
import {
  flowchartArrowOptions,
  parseFlowchart,
  stringifyFlowchart,
  type FlowchartDirection,
  type FlowchartModel,
  type FlowchartNodeShape
} from "../../mermaid/logic/mermaid-flowchart";

export interface OfflineFlowToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type FlowArrow = (typeof flowchartArrowOptions)[number];

interface FlowNodeData extends Record<string, unknown> {
  label: string;
  shape: FlowchartNodeShape;
  direction: FlowchartDirection;
}

interface FlowEdgeData extends Record<string, unknown> {
  arrow: FlowArrow;
}

type FlowNode = Node<FlowNodeData, "flowShape">;
type FlowEdge = Edge<FlowEdgeData>;

interface FlowSnapshot {
  direction: FlowchartDirection;
  nodes: Array<{
    id: string;
    label: string;
    shape: FlowchartNodeShape;
    position: { x: number; y: number };
  }>;
  edges: Array<{
    id: string;
    source: string;
    target: string;
    label: string;
    arrow: FlowArrow;
  }>;
}

const STORAGE_KEY = "embedded-utils.offline-flow.snapshot.v1";

interface PaletteItem {
  shape: FlowchartNodeShape;
  labelZh: string;
  labelEn: string;
  defaultTextZh: string;
  defaultTextEn: string;
}

const PALETTE_ITEMS: PaletteItem[] = [
  { shape: "round", labelZh: "开始 / 结束", labelEn: "Start / End", defaultTextZh: "开始", defaultTextEn: "Start" },
  { shape: "rect", labelZh: "处理流程", labelEn: "Process", defaultTextZh: "处理步骤", defaultTextEn: "Process" },
  { shape: "diamond", labelZh: "条件判断", labelEn: "Decision", defaultTextZh: "条件判断?", defaultTextEn: "Condition?" },
  { shape: "io", labelZh: "输入 / 输出", labelEn: "Input / Output", defaultTextZh: "读写数据", defaultTextEn: "Read / Write" },
  { shape: "subroutine", labelZh: "子流程", labelEn: "Subroutine", defaultTextZh: "调用子程序", defaultTextEn: "Subroutine" }
];

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function triggerBrowserDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function isHorizontal(dir: FlowchartDirection): boolean {
  return dir === "LR" || dir === "RL";
}

function getHandles(dir: FlowchartDirection): { sourcePos: Position; targetPos: Position } {
  if (dir === "LR") return { sourcePos: Position.Right, targetPos: Position.Left };
  if (dir === "RL") return { sourcePos: Position.Left, targetPos: Position.Right };
  if (dir === "BT") return { sourcePos: Position.Top, targetPos: Position.Bottom };
  return { sourcePos: Position.Bottom, targetPos: Position.Top };
}

function isShape(value: unknown): value is FlowchartNodeShape {
  return ["rect", "round", "diamond", "circle", "subroutine", "io"].includes(String(value));
}

function isArrow(value: unknown): value is FlowArrow {
  return flowchartArrowOptions.includes(value as FlowArrow);
}

function buildEdgeStyle(arrow: FlowArrow): Pick<FlowEdge, "markerEnd" | "style" | "animated"> {
  if (arrow === "---") {
    return {
      markerEnd: undefined,
      style: { stroke: "var(--accent-primary)", strokeWidth: 2 },
      animated: false
    };
  }
  if (arrow === "-.->") {
    return {
      markerEnd: { type: MarkerType.ArrowClosed, color: "var(--accent-primary)" },
      style: { stroke: "var(--accent-primary)", strokeWidth: 2, strokeDasharray: "6 4" },
      animated: false
    };
  }
  if (arrow === "==>") {
    return {
      markerEnd: { type: MarkerType.ArrowClosed, color: "var(--accent-primary)" },
      style: { stroke: "var(--accent-primary)", strokeWidth: 3.2 },
      animated: false
    };
  }
  return {
    markerEnd: { type: MarkerType.ArrowClosed, color: "var(--accent-primary)" },
    style: { stroke: "var(--accent-primary)", strokeWidth: 2 },
    animated: false
  };
}

function makeFlowNode(
  id: string,
  label: string,
  shape: FlowchartNodeShape,
  position: { x: number; y: number },
  direction: FlowchartDirection
): FlowNode {
  return {
    id,
    type: "flowShape",
    position,
    data: { label, shape, direction }
  };
}

function makeFlowEdge(id: string, source: string, target: string, label: string, arrow: FlowArrow): FlowEdge {
  return {
    id,
    source,
    target,
    label,
    data: { arrow },
    ...buildEdgeStyle(arrow),
    labelStyle: { fill: "var(--text-primary)", fontSize: 11, fontWeight: 600 },
    labelBgStyle: { fill: "var(--bg-elevated)", fillOpacity: 0.92 },
    labelBgPadding: [6, 3] as [number, number],
    labelBgBorderRadius: 4
  };
}

function defaultSnapshot(isZh: boolean): FlowSnapshot {
  return {
    direction: "TD",
    nodes: [
      { id: "N1", label: isZh ? "上电启动" : "Power On", shape: "round", position: { x: 220, y: 40 } },
      { id: "N2", label: isZh ? "初始化外设" : "Init Peripherals", shape: "rect", position: { x: 205, y: 150 } },
      { id: "N3", label: isZh ? "自检通过?" : "Self-Test OK?", shape: "diamond", position: { x: 205, y: 270 } },
      { id: "N4", label: isZh ? "进入主循环" : "Main Loop", shape: "subroutine", position: { x: 80, y: 410 } },
      { id: "N5", label: isZh ? "上报故障日志" : "Report Fault", shape: "io", position: { x: 340, y: 410 } }
    ],
    edges: [
      { id: "e1", source: "N1", target: "N2", label: "", arrow: "-->" },
      { id: "e2", source: "N2", target: "N3", label: "", arrow: "-->" },
      { id: "e3", source: "N3", target: "N4", label: isZh ? "是" : "Yes", arrow: "-->" },
      { id: "e4", source: "N3", target: "N5", label: isZh ? "否" : "No", arrow: "-.->" }
    ]
  };
}

function loadSavedSnapshot(isZh: boolean): FlowSnapshot {
  if (typeof window === "undefined") return defaultSnapshot(isZh);
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultSnapshot(isZh);
    const parsed = JSON.parse(raw) as Partial<FlowSnapshot>;
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges) || parsed.nodes.length === 0) {
      return defaultSnapshot(isZh);
    }
    const dir = (parsed.direction ?? "TD") as FlowchartDirection;
    return {
      direction: dir,
      nodes: parsed.nodes.map((n, idx) => ({
        id: typeof n.id === "string" && n.id.trim() ? n.id : `N${idx + 1}`,
        label: typeof n.label === "string" && n.label.trim() ? n.label : `Node ${idx + 1}`,
        shape: isShape(n.shape) ? n.shape : "rect",
        position:
          n.position && typeof n.position.x === "number" && typeof n.position.y === "number"
            ? n.position
            : { x: 160 + (idx % 3) * 200, y: 80 + Math.floor(idx / 3) * 130 }
      })),
      edges: parsed.edges
        .filter((e) => typeof e.source === "string" && typeof e.target === "string")
        .map((e, idx) => ({
          id: typeof e.id === "string" && e.id.trim() ? e.id : `e_${idx + 1}`,
          source: e.source,
          target: e.target,
          label: typeof e.label === "string" ? e.label : "",
          arrow: isArrow(e.arrow) ? e.arrow : "-->"
        }))
    };
  } catch {
    return defaultSnapshot(isZh);
  }
}

function computeLayeredPositions(model: FlowchartModel): Map<string, { x: number; y: number }> {
  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();

  for (const node of model.nodes) {
    indegree.set(node.id, 0);
    outgoing.set(node.id, []);
  }
  for (const edge of model.edges) {
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
  }

  const queue = model.nodes.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  const layers = new Map<string, number>();
  const byLayer = new Map<number, string[]>();

  while (queue.length > 0) {
    const id = queue.shift()!;
    const layer = layers.get(id) ?? 0;
    byLayer.set(layer, [...(byLayer.get(layer) ?? []), id]);
    for (const target of outgoing.get(id) ?? []) {
      const nextLayer = Math.max(layers.get(target) ?? 0, layer + 1);
      layers.set(target, nextLayer);
      const rem = (indegree.get(target) ?? 1) - 1;
      indegree.set(target, rem);
      if (rem <= 0) queue.push(target);
    }
  }

  for (const node of model.nodes) {
    if (!layers.has(node.id)) {
      const fallback = byLayer.size;
      layers.set(node.id, fallback);
      byLayer.set(fallback, [...(byLayer.get(fallback) ?? []), node.id]);
    }
  }

  const coords = new Map<string, { x: number; y: number }>();
  const horiz = isHorizontal(model.direction);
  for (const [layerIdx, ids] of [...byLayer.entries()].sort((a, b) => a[0] - b[0])) {
    ids.forEach((id, idx) => {
      if (horiz) {
        coords.set(id, { x: 80 + layerIdx * 240, y: 80 + idx * 130 });
      } else {
        coords.set(id, { x: 100 + idx * 220, y: 60 + layerIdx * 130 });
      }
    });
  }
  return coords;
}

const FlowShapeNode: React.FC<NodeProps<FlowNode>> = ({ data, selected }) => {
  const { sourcePos, targetPos } = getHandles(data.direction);
  const shape = data.shape;

  const baseBorder = selected
    ? "border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary-soft)]"
    : "border-[var(--border-strong)]";

  const handleClass =
    "!h-2.5 !w-2.5 !border-2 !border-[var(--bg-panel)] !bg-[var(--accent-primary)]";

  return (
    <div className="relative flex items-center justify-center">
      <Handle type="target" position={targetPos} className={handleClass} />

      {shape === "round" && (
        <div
          className={`flex min-h-[42px] min-w-[126px] items-center justify-center rounded-full border-2 bg-[var(--bg-elevated)] px-5 py-2 text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-sm)] ${baseBorder}`}
        >
          {data.label}
        </div>
      )}

      {shape === "rect" && (
        <div
          className={`flex min-h-[44px] min-w-[134px] items-center justify-center rounded-md border-2 bg-[var(--bg-elevated)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-sm)] ${baseBorder}`}
        >
          {data.label}
        </div>
      )}

      {shape === "diamond" && (
        <div className="relative flex h-[74px] min-w-[144px] items-center justify-center px-5">
          <div
            className={`absolute inset-1 border-2 bg-[var(--bg-elevated)] shadow-[var(--shadow-sm)] ${baseBorder}`}
            style={{ clipPath: "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)" }}
          />
          <span className="relative z-10 max-w-[100px] truncate text-center text-xs font-semibold text-[var(--text-primary)]">
            {data.label}
          </span>
        </div>
      )}

      {shape === "io" && (
        <div
          className={`flex min-h-[44px] min-w-[142px] -skew-x-12 items-center justify-center rounded-xs border-2 bg-[var(--bg-elevated)] px-5 py-2 shadow-[var(--shadow-sm)] ${baseBorder}`}
        >
          <span className="skew-x-12 text-xs font-semibold text-[var(--text-primary)]">{data.label}</span>
        </div>
      )}

      {shape === "subroutine" && (
        <div
          className={`flex min-h-[44px] min-w-[144px] items-center justify-center rounded-sm border-2 bg-[var(--bg-elevated)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-sm)] ${baseBorder}`}
          style={{ boxShadow: "inset 7px 0 0 0 var(--bg-surface), inset -7px 0 0 0 var(--bg-surface)" }}
        >
          <span className="px-2">{data.label}</span>
        </div>
      )}

      {shape === "circle" && (
        <div
          className={`flex h-[68px] w-[68px] items-center justify-center rounded-full border-2 bg-[var(--bg-elevated)] p-2 text-center text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-sm)] ${baseBorder}`}
        >
          <span className="truncate">{data.label}</span>
        </div>
      )}

      <Handle type="source" position={sourcePos} className={handleClass} />
    </div>
  );
};

const NODE_TYPES = { flowShape: FlowShapeNode };

const OfflineFlowCanvasInner: React.FC<OfflineFlowToolPanelProps> = ({ isActive }) => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === "zh-CN";
  const theme = useThemeStore((s) => s.theme);

  const initial = useMemo(() => loadSavedSnapshot(isZh), []);
  const [direction, setDirection] = useState<FlowchartDirection>(initial.direction);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(
    initial.nodes.map((n) => makeFlowNode(n.id, n.label, n.shape, n.position, initial.direction))
  );
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>(
    initial.edges.map((e) => makeFlowEdge(e.id, e.source, e.target, e.label, e.arrow))
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importDraft, setImportDraft] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Undo / Redo stacks
  const [past, setPast] = useState<FlowSnapshot[]>([]);
  const [future, setFuture] = useState<FlowSnapshot[]>([]);

  const { screenToFlowPosition, fitView } = useReactFlow<FlowNode, FlowEdge>();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const showStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null);
      statusTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  const captureSnapshot = useCallback(
    (curNodes: FlowNode[], curEdges: FlowEdge[], curDir: FlowchartDirection): FlowSnapshot => ({
      direction: curDir,
      nodes: curNodes.map((n) => ({
        id: n.id,
        label: n.data.label,
        shape: n.data.shape,
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }
      })),
      edges: curEdges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: typeof e.label === "string" ? e.label : "",
        arrow: e.data?.arrow ?? "-->"
      }))
    }),
    []
  );

  const pushUndoState = useCallback(() => {
    const snap = captureSnapshot(nodes, edges, direction);
    setPast((prev) => [...prev.slice(-29), snap]);
    setFuture([]);
  }, [captureSnapshot, nodes, edges, direction]);

  const restoreSnapshot = useCallback(
    (snap: FlowSnapshot) => {
      setDirection(snap.direction);
      setNodes(snap.nodes.map((n) => makeFlowNode(n.id, n.label, n.shape, n.position, snap.direction)));
      setEdges(snap.edges.map((e) => makeFlowEdge(e.id, e.source, e.target, e.label, e.arrow)));
      setSelectedNodeId(null);
      setSelectedEdgeId(null);
    },
    [setEdges, setNodes]
  );

  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const current = captureSnapshot(nodes, edges, direction);
    setPast((prev) => prev.slice(0, -1));
    setFuture((prev) => [current, ...prev.slice(0, 29)]);
    restoreSnapshot(previous);
  }, [past, captureSnapshot, nodes, edges, direction, restoreSnapshot]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    const current = captureSnapshot(nodes, edges, direction);
    setFuture((prev) => prev.slice(1));
    setPast((prev) => [...prev.slice(-29), current]);
    restoreSnapshot(next);
  }, [future, captureSnapshot, nodes, edges, direction, restoreSnapshot]);

  // Persist to localStorage whenever graph changes
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const snap = captureSnapshot(nodes, edges, direction);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
    } catch {
      // Ignore quota errors
    }
  }, [nodes, edges, direction, captureSnapshot]);

  // Keyboard shortcuts for Undo / Redo when active
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
      } else if (mod && (event.key.toLowerCase() === "y" || (event.key.toLowerCase() === "z" && event.shiftKey))) {
        event.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, handleUndo, handleRedo]);

  // Real-time Mermaid flowchart code generation
  const mermaidCode = useMemo(() => {
    const orderedNodes = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    const model: FlowchartModel = {
      header: "flowchart",
      direction,
      nodes: orderedNodes.map((n) => ({
        id: n.id,
        label: n.data.label,
        shape: n.data.shape
      })),
      edges: edges.map((e) => ({
        id: e.id,
        from: e.source,
        to: e.target,
        label: typeof e.label === "string" ? e.label : "",
        arrow: e.data?.arrow ?? "-->"
      }))
    };
    return stringifyFlowchart(model);
  }, [nodes, edges, direction]);

  const selectedNode = useMemo(
    () => (selectedNodeId ? nodes.find((n) => n.id === selectedNodeId) ?? null : null),
    [nodes, selectedNodeId]
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [edges, selectedEdgeId]
  );

  const nextNodeId = useCallback(() => {
    const existing = new Set(nodes.map((n) => n.id));
    let i = nodes.length + 1;
    while (existing.has(`N${i}`)) i += 1;
    return `N${i}`;
  }, [nodes]);

  const addNodeAt = useCallback(
    (shape: FlowchartNodeShape, defaultLabel: string, pos?: { x: number; y: number }) => {
      pushUndoState();
      const id = nextNodeId();
      const position =
        pos ??
        (isHorizontal(direction)
          ? { x: 100 + (nodes.length % 4) * 210, y: 80 + Math.floor(nodes.length / 4) * 130 }
          : { x: 120 + (nodes.length % 3) * 210, y: 60 + Math.floor(nodes.length / 3) * 130 });
      const newNode = makeFlowNode(id, defaultLabel, shape, position, direction);
      setNodes((prev) => [...prev, newNode]);
      setSelectedNodeId(id);
      setSelectedEdgeId(null);
    },
    [pushUndoState, nextNodeId, direction, nodes.length, setNodes]
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      pushUndoState();
      const edgeId = `e_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const edge = makeFlowEdge(edgeId, connection.source, connection.target, "", "-->");
      setEdges((prev) => addEdge(edge, prev));
      setSelectedEdgeId(edgeId);
      setSelectedNodeId(null);
    },
    [pushUndoState, setEdges]
  );

  const handleDirectionChange = (nextDir: FlowchartDirection) => {
    pushUndoState();
    setDirection(nextDir);
    setNodes((prev) => prev.map((n) => ({ ...n, data: { ...n.data, direction: nextDir } })));
  };

  const handleAutoLayout = () => {
    pushUndoState();
    const model: FlowchartModel = {
      header: "flowchart",
      direction,
      nodes: nodes.map((n) => ({ id: n.id, label: n.data.label, shape: n.data.shape })),
      edges: edges.map((e) => ({
        id: e.id,
        from: e.source,
        to: e.target,
        label: typeof e.label === "string" ? e.label : "",
        arrow: e.data?.arrow ?? "-->"
      }))
    };
    const coords = computeLayeredPositions(model);
    setNodes((prev) =>
      prev.map((n) => ({
        ...n,
        position: coords.get(n.id) ?? n.position
      }))
    );
    window.requestAnimationFrame(() => void fitView({ padding: 0.2 }));
    showStatus(isZh ? "已自动排列画布节点" : "Auto-laid out nodes");
  };

  const handleUpdateSelectedNode = (patch: Partial<Pick<FlowNodeData, "label" | "shape">>) => {
    if (!selectedNodeId) return;
    setNodes((prev) =>
      prev.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n))
    );
  };

  const handleDeleteSelectedNode = () => {
    if (!selectedNodeId) return;
    pushUndoState();
    setNodes((prev) => prev.filter((n) => n.id !== selectedNodeId));
    setEdges((prev) => prev.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(null);
  };

  const handleUpdateSelectedEdge = (label: string, arrow: FlowArrow) => {
    if (!selectedEdgeId) return;
    setEdges((prev) =>
      prev.map((e) =>
        e.id === selectedEdgeId
          ? { ...e, label, data: { arrow }, ...buildEdgeStyle(arrow) }
          : e
      )
    );
  };

  const handleDeleteSelectedEdge = () => {
    if (!selectedEdgeId) return;
    pushUndoState();
    setEdges((prev) => prev.filter((e) => e.id !== selectedEdgeId));
    setSelectedEdgeId(null);
  };

  // Palette drag-and-drop onto ReactFlow canvas
  const handleDragOver = (event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    const shapeRaw = event.dataTransfer.getData("application/x-offline-flow-shape");
    if (!isShape(shapeRaw)) return;
    const item = PALETTE_ITEMS.find((p) => p.shape === shapeRaw);
    const label = item ? (isZh ? item.defaultTextZh : item.defaultTextEn) : shapeRaw;
    const pos = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    addNodeAt(shapeRaw, label, pos);
  };

  // Save / Load JSON
  const handleSaveJson = async () => {
    const snap = captureSnapshot(nodes, edges, direction);
    const content = JSON.stringify(snap, null, 2);
    if (!isTauriRuntime()) {
      triggerBrowserDownload("offline-flowchart.json", content, "application/json;charset=utf-8");
      showStatus(isZh ? "已下载 JSON 文件" : "Downloaded JSON file");
      return;
    }
    try {
      const target = await save({
        defaultPath: "offline-flowchart.json",
        filters: [{ name: "Flowchart JSON", extensions: ["json"] }]
      });
      if (!target) return;
      await invoke("tu_write_text_file", { path: target, content });
      showStatus(isZh ? "已保存 JSON 文件" : "Saved JSON file");
    } catch (err) {
      showStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const applyJsonText = (raw: string) => {
    const parsed = JSON.parse(raw) as Partial<FlowSnapshot>;
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
      throw new Error(isZh ? "无效的流程图 JSON 结构" : "Invalid flowchart JSON structure");
    }
    pushUndoState();
    const dir = (parsed.direction ?? "TD") as FlowchartDirection;
    restoreSnapshot({
      direction: dir,
      nodes: parsed.nodes.map((n, idx) => ({
        id: typeof n.id === "string" && n.id.trim() ? n.id : `N${idx + 1}`,
        label: typeof n.label === "string" && n.label.trim() ? n.label : `Node ${idx + 1}`,
        shape: isShape(n.shape) ? n.shape : "rect",
        position:
          n.position && typeof n.position.x === "number" && typeof n.position.y === "number"
            ? n.position
            : { x: 140 + (idx % 3) * 200, y: 80 + Math.floor(idx / 3) * 130 }
      })),
      edges: parsed.edges
        .filter((e) => typeof e.source === "string" && typeof e.target === "string")
        .map((e, idx) => ({
          id: typeof e.id === "string" && e.id.trim() ? e.id : `e_${idx + 1}`,
          source: e.source,
          target: e.target,
          label: typeof e.label === "string" ? e.label : "",
          arrow: isArrow(e.arrow) ? e.arrow : "-->"
        }))
    });
    window.requestAnimationFrame(() => void fitView({ padding: 0.2 }));
    showStatus(isZh ? "已导入 JSON 流程图" : "Loaded JSON flowchart");
  };

  const handleLoadJson = async () => {
    if (!isTauriRuntime()) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "Flowchart JSON", extensions: ["json"] }]
      });
      if (!selected || typeof selected !== "string") return;
      const raw = await invoke<string>("tu_read_text_file", { path: selected });
      applyJsonText(raw);
    } catch (err) {
      showStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleBrowserJsonFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      applyJsonText(await file.text());
    } catch (err) {
      showStatus(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportMermaid = () => {
    const parsed = parseFlowchart(importDraft);
    if (!parsed.ok) {
      showStatus(parsed.error.message);
      return;
    }
    pushUndoState();
    const coords = computeLayeredPositions(parsed.data);
    restoreSnapshot({
      direction: parsed.data.direction,
      nodes: parsed.data.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        shape: n.shape,
        position: coords.get(n.id) ?? { x: 120, y: 100 }
      })),
      edges: parsed.data.edges.map((e) => ({
        id: e.id,
        source: e.from,
        target: e.to,
        label: e.label,
        arrow: isArrow(e.arrow) ? e.arrow : "-->"
      }))
    });
    setImportOpen(false);
    window.requestAnimationFrame(() => void fitView({ padding: 0.2 }));
    showStatus(isZh ? "已从 Mermaid 导入流程图" : "Imported Mermaid flowchart");
  };

  const handleResetCanvas = () => {
    pushUndoState();
    restoreSnapshot(defaultSnapshot(isZh));
    window.requestAnimationFrame(() => void fitView({ padding: 0.2 }));
    showStatus(isZh ? "已重置为默认示例" : "Reset to default flow");
  };

  const handleCopyMermaid = async () => {
    await navigator.clipboard.writeText(mermaidCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
    showStatus(isZh ? "Mermaid 代码已复制" : "Mermaid code copied");
  };

  const handleSendToMermaid = () => {
    pushMermaidImport(mermaidCode, "offline-flow");
    requestOpenTool("mermaid-tool");
    showStatus(isZh ? "已发送到 Mermaid 工具页" : "Sent to Mermaid tool");
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={(e) => void handleBrowserJsonFile(e)}
      />

      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-sidebar)] px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={past.length === 0}
            onClick={handleUndo}
            title={isZh ? "撤销 (Ctrl+Z)" : "Undo (Ctrl+Z)"}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={future.length === 0}
            onClick={handleRedo}
            title={isZh ? "重做 (Ctrl+Y)" : "Redo (Ctrl+Y)"}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <select
            value={direction}
            onChange={(e) => handleDirectionChange(e.target.value as FlowchartDirection)}
            aria-label={isZh ? "布局方向" : "Flow Direction"}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="TD">{isZh ? "方向：自上而下 (TD)" : "Top → Down (TD)"}</option>
            <option value="LR">{isZh ? "方向：从左到右 (LR)" : "Left → Right (LR)"}</option>
            <option value="BT">{isZh ? "方向：自下而上 (BT)" : "Bottom → Top (BT)"}</option>
            <option value="RL">{isZh ? "方向：从右到左 (RL)" : "Right → Left (RL)"}</option>
          </select>

          <button
            type="button"
            onClick={handleAutoLayout}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            <span>{isZh ? "自动排列" : "Auto Layout"}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setImportDraft(mermaidCode);
              setImportOpen(true);
            }}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            <span>{isZh ? "导入 Mermaid" : "Import Mermaid"}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleLoadJson()}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{isZh ? "载入 JSON" : "Load JSON"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveJson()}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{isZh ? "保存 JSON" : "Save JSON"}</span>
          </button>
          <button
            type="button"
            onClick={handleResetCanvas}
            title={isZh ? "重置示例" : "Reset canvas"}
            className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-[var(--border-default)]" />

          <button
            type="button"
            onClick={handleSendToMermaid}
            className="inline-flex h-7 items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isZh ? "发送到 Mermaid" : "Send to Mermaid"}</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      </header>

      {/* Main 3-Column Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Node Palette */}
        <aside className="flex w-[168px] shrink-0 flex-col gap-2 border-r border-[var(--border-default)] bg-[var(--bg-sidebar)] p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            <GitBranch className="h-3.5 w-3.5" />
            <span>{isZh ? "节点组件" : "Node Palette"}</span>
          </div>
          <p className="text-[10px] leading-snug text-[var(--text-muted)]">
            {isZh ? "点击添加或拖拽到右侧画布" : "Click to add or drag onto canvas"}
          </p>

          <div className="flex flex-col gap-1.5">
            {PALETTE_ITEMS.map((item) => (
              <button
                key={item.shape}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-offline-flow-shape", item.shape);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => addNodeAt(item.shape, isZh ? item.defaultTextZh : item.defaultTextEn)}
                className="flex items-center justify-between rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-2 text-left text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary-border)] hover:bg-[var(--bg-hover)] active:cursor-grabbing"
              >
                <span>{isZh ? item.labelZh : item.labelEn}</span>
                <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                  {item.shape === "round"
                    ? "( )"
                    : item.shape === "rect"
                      ? "[ ]"
                      : item.shape === "diamond"
                        ? "{ }"
                        : item.shape === "io"
                          ? "[/ /]"
                          : "[[ ]]"}
                </span>
              </button>
            ))}
          </div>

          <div className="mt-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[10px] text-[var(--text-muted)]">
            <div className="font-mono-tabular">
              {isZh ? `节点 ${nodes.length} · 连线 ${edges.length}` : `${nodes.length} nodes · ${edges.length} edges`}
            </div>
            {statusMessage && <div className="mt-1 text-[var(--status-connected)]">{statusMessage}</div>}
          </div>
        </aside>

        {/* Center ReactFlow Canvas */}
        <div className="relative min-w-0 flex-1 bg-[var(--bg-surface)]" onDragOver={handleDragOver} onDrop={handleDrop}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            className={theme === "dark" ? "dark" : undefined}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={handleConnect}
            onNodeDragStart={pushUndoState}
            onNodeClick={(_e, node) => {
              setSelectedNodeId(node.id);
              setSelectedEdgeId(null);
            }}
            onEdgeClick={(_e, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeId(null);
            }}
            onPaneClick={() => {
              setSelectedNodeId(null);
              setSelectedEdgeId(null);
            }}
            fitView
            fitViewOptions={{ padding: 0.25 }}
            minZoom={0.2}
            maxZoom={2.5}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
            <Controls />
            <MiniMap zoomable pannable />
          </ReactFlow>
        </div>

        {/* Right Properties + Live Mermaid Panel */}
        <aside className="flex w-[285px] shrink-0 flex-col border-l border-[var(--border-default)] bg-[var(--bg-panel)]">
          {/* Properties Section */}
          <div className="border-b border-[var(--border-default)] p-3 text-xs">
            <div className="mb-2 font-semibold text-[var(--text-primary)]">
              {selectedNode
                ? isZh
                  ? "节点属性"
                  : "Node Properties"
                : selectedEdge
                  ? isZh
                    ? "连线属性"
                    : "Edge Properties"
                  : isZh
                    ? "属性面板"
                    : "Inspector"}
            </div>

            {selectedNode ? (
              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">ID</span>
                  <input
                    disabled
                    value={selectedNode.id}
                    className="font-mono-tabular h-7 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-muted)]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">{isZh ? "节点文本" : "Label"}</span>
                  <input
                    value={selectedNode.data.label}
                    onChange={(e) => handleUpdateSelectedNode({ label: e.target.value })}
                    className="h-7 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">{isZh ? "节点形状" : "Shape"}</span>
                  <select
                    value={selectedNode.data.shape}
                    onChange={(e) => handleUpdateSelectedNode({ shape: e.target.value as FlowchartNodeShape })}
                    className="h-7 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)]"
                  >
                    {PALETTE_ITEMS.map((p) => (
                      <option key={p.shape} value={p.shape}>
                        {isZh ? p.labelZh : p.labelEn}
                      </option>
                    ))}
                    <option value="circle">{isZh ? "圆形" : "Circle"}</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={handleDeleteSelectedNode}
                  className="inline-flex h-7 w-full items-center justify-center gap-1 rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] text-xs font-medium text-[var(--status-error)] hover:opacity-90"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{isZh ? "删除节点" : "Delete Node"}</span>
                </button>
              </div>
            ) : selectedEdge ? (
              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">{isZh ? "连线标签" : "Edge Label"}</span>
                  <input
                    value={typeof selectedEdge.label === "string" ? selectedEdge.label : ""}
                    placeholder={isZh ? "例如：是 / 否 / 超时" : "e.g. Yes / No / Timeout"}
                    onChange={(e) => handleUpdateSelectedEdge(e.target.value, selectedEdge.data?.arrow ?? "-->")}
                    className="h-7 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)]">{isZh ? "箭头样式" : "Arrow Style"}</span>
                  <select
                    value={selectedEdge.data?.arrow ?? "-->"}
                    onChange={(e) =>
                      handleUpdateSelectedEdge(
                        typeof selectedEdge.label === "string" ? selectedEdge.label : "",
                        e.target.value as FlowArrow
                      )
                    }
                    className="font-mono-tabular h-7 w-full rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-xs text-[var(--text-primary)]"
                  >
                    {flowchartArrowOptions.map((arrow) => (
                      <option key={arrow} value={arrow}>
                        {arrow}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  onClick={handleDeleteSelectedEdge}
                  className="inline-flex h-7 w-full items-center justify-center gap-1 rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] text-xs font-medium text-[var(--status-error)] hover:opacity-90"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{isZh ? "删除连线" : "Delete Edge"}</span>
                </button>
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                {isZh
                  ? "点击画布中的节点或连线即可编辑文本、形状与箭头；拖动节点端点可新建连线。"
                  : "Click any node or edge to edit label, shape, or arrow style. Drag between node handles to connect."}
              </p>
            )}
          </div>

          {/* Real-time Mermaid Code Preview */}
          <div className="flex min-h-0 flex-1 flex-col p-3 text-xs">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-[var(--text-primary)]">
                {isZh ? "实时 Mermaid 代码" : "Live Mermaid Code"}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyMermaid()}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              >
                {copied ? <Check className="h-3 w-3 text-[var(--status-connected)]" /> : <Copy className="h-3 w-3" />}
                <span>{isZh ? "复制" : "Copy"}</span>
              </button>
            </div>
            <pre className="font-mono-tabular min-h-0 flex-1 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-2.5 text-[11px] leading-relaxed text-[var(--text-primary)] select-all">
              {mermaidCode}
            </pre>
          </div>
        </aside>
      </div>

      {/* Import Mermaid Modal */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-modal-backdrop)] p-4"
          onClick={() => setImportOpen(false)}
        >
          <div
            className="flex w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-panel)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-2.5">
              <span className="text-sm font-semibold text-[var(--text-primary)]">
                {isZh ? "从 Mermaid Flowchart 导入" : "Import Mermaid Flowchart"}
              </span>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4">
              <textarea
                rows={10}
                value={importDraft}
                onChange={(e) => setImportDraft(e.target.value)}
                spellCheck={false}
                className="font-mono-tabular w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 py-2.5">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-3 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                onClick={handleImportMermaid}
                className="h-7 rounded bg-[var(--accent-primary)] px-3.5 text-xs font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)]"
              >
                {isZh ? "解析并载入画布" : "Import to Canvas"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const OfflineFlowToolPanel: React.FC<OfflineFlowToolPanelProps> = (props) => (
  <ReactFlowProvider>
    <OfflineFlowCanvasInner {...props} />
  </ReactFlowProvider>
);

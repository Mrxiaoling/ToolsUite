export type FlowchartHeaderKind = "flowchart" | "graph";
export type FlowchartDirection = "TB" | "BT" | "LR" | "RL" | "TD";
export type FlowchartNodeShape = "rect" | "round" | "diamond" | "circle" | "subroutine" | "io";

export interface FlowchartNode {
  id: string;
  label: string;
  shape: FlowchartNodeShape;
}

export interface FlowchartEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  arrow: string;
}

export interface FlowchartModel {
  header: FlowchartHeaderKind;
  direction: FlowchartDirection;
  nodes: FlowchartNode[];
  edges: FlowchartEdge[];
}

export interface FlowchartParseError {
  line?: number;
  message: string;
}

export type FlowchartParseResult =
  | { ok: true; data: FlowchartModel }
  | { ok: false; error: FlowchartParseError };

interface ParsedNodeToken {
  id: string;
  label: string;
  shape: FlowchartNodeShape;
  explicit: boolean;
}

const FLOWCHART_HEADER_PATTERN = /^\s*(flowchart|graph)\s+(TB|BT|LR|RL|TD)\b/i;
const SIMPLE_NODE_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const EDGE_PATTERN =
  /^(?<from>.+?)\s*(?<arrow>[xo<]?(?:--+|==+|-?\.+-)[-xo>]?)\s*(?:\|(?<label>[^|]+)\|)?\s*(?<to>.+)$/;
const INLINE_LABEL_EDGE_PATTERN =
  /^(?<from>.+?)\s+(?<leftArrow>[xo<]?(?:--+|==+|-?\.+-))\s+(?<label>.+?)\s+(?<rightArrow>(?:--+|==+|-?\.+-)[-xo>]?)\s+(?<to>.+)$/;
const UNSUPPORTED_STATEMENT_PATTERN = /^(subgraph|end|style|linkStyle|classDef|class|click)\b/i;

export const flowchartNodeShapeOptions: Array<{ label: string; labelEn: string; value: FlowchartNodeShape }> = [
  { label: "矩形 (流程)", labelEn: "Process", value: "rect" },
  { label: "圆角 (起止)", labelEn: "Start / End", value: "round" },
  { label: "判断 (菱形)", labelEn: "Decision", value: "diamond" },
  { label: "输入/输出", labelEn: "Input / Output", value: "io" },
  { label: "子流程", labelEn: "Subroutine", value: "subroutine" },
  { label: "圆形", labelEn: "Circle", value: "circle" }
];

export const flowchartArrowOptions = ["-->", "---", "-.->", "==>"] as const;

function normalizeLabel(label: string, fallbackId: string) {
  const trimmed = label.trim();
  return trimmed || fallbackId;
}

function buildNodeToken(id: string, label: string, shape: FlowchartNodeShape) {
  const normalizedLabel = normalizeLabel(label, id);
  if (shape === "rect" && normalizedLabel === id) {
    return id;
  }

  switch (shape) {
    case "round":
      return `${id}(${normalizedLabel})`;
    case "diamond":
      return `${id}{${normalizedLabel}}`;
    case "circle":
      return `${id}((${normalizedLabel}))`;
    case "subroutine":
      return `${id}[[${normalizedLabel}]]`;
    case "io":
      return `${id}[/${normalizedLabel}/]`;
    case "rect":
    default:
      return `${id}[${normalizedLabel}]`;
  }
}

export function stringifyFlowchart(model: FlowchartModel) {
  const lines = [`${model.header} ${model.direction}`];
  const connectedNodeIds = new Set<string>();

  for (const edge of model.edges) {
    connectedNodeIds.add(edge.from);
    connectedNodeIds.add(edge.to);
  }

  const standaloneNodes = model.nodes.filter((node) => !connectedNodeIds.has(node.id));
  for (const node of standaloneNodes) {
    lines.push(`  ${buildNodeToken(node.id, node.label, node.shape)}`);
  }

  for (const edge of model.edges) {
    const fromNode = model.nodes.find((node) => node.id === edge.from);
    const toNode = model.nodes.find((node) => node.id === edge.to);
    if (!fromNode || !toNode) {
      continue;
    }

    const labelSegment = edge.label.trim() ? `|${edge.label.trim()}|` : "";
    lines.push(
      `  ${buildNodeToken(fromNode.id, fromNode.label, fromNode.shape)} ${edge.arrow}${labelSegment} ${buildNodeToken(
        toNode.id,
        toNode.label,
        toNode.shape
      )}`
    );
  }

  return lines.join("\n");
}

function parseNodeToken(token: string): ParsedNodeToken | null {
  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }

  const matchers: Array<{ pattern: RegExp; shape: FlowchartNodeShape }> = [
    { pattern: /^([A-Za-z0-9_-]+)\(\(([\s\S]+)\)\)$/, shape: "circle" },
    { pattern: /^([A-Za-z0-9_-]+)\[\[([\s\S]+)\]\]$/, shape: "subroutine" },
    { pattern: /^([A-Za-z0-9_-]+)\[\/([\s\S]+)\/\]$/, shape: "io" },
    { pattern: /^([A-Za-z0-9_-]+)\{([\s\S]+)\}$/, shape: "diamond" },
    { pattern: /^([A-Za-z0-9_-]+)\(([\s\S]+)\)$/, shape: "round" },
    { pattern: /^([A-Za-z0-9_-]+)\[([\s\S]+)\]$/, shape: "rect" }
  ];

  for (const matcher of matchers) {
    const matches = trimmed.match(matcher.pattern);
    if (!matches) {
      continue;
    }

    const id = matches[1] ?? "";
    const label = matches[2] ?? id;
    return {
      id,
      label: normalizeLabel(label, id),
      shape: matcher.shape,
      explicit: true
    };
  }

  if (!SIMPLE_NODE_ID_PATTERN.test(trimmed)) {
    return null;
  }

  return {
    id: trimmed,
    label: trimmed,
    shape: "rect",
    explicit: false
  };
}

function upsertNode(nodes: FlowchartNode[], token: ParsedNodeToken) {
  const existing = nodes.find((node) => node.id === token.id);
  if (!existing) {
    nodes.push({
      id: token.id,
      label: token.label,
      shape: token.shape
    });
    return;
  }

  if (!token.explicit) {
    return;
  }

  existing.label = token.label;
  existing.shape = token.shape;
}

function resolveInlineArrow(leftArrow: string, rightArrow: string) {
  const trimmedRightArrow = rightArrow.trim();
  if (trimmedRightArrow) {
    return trimmedRightArrow;
  }
  return leftArrow.trim();
}

export function parseFlowchart(code: string): FlowchartParseResult {
  const source = code.replace(/\r\n?/g, "\n");
  const lines = source.split("\n");
  const nodes: FlowchartNode[] = [];
  const edges: FlowchartEdge[] = [];

  let headerLineIndex = -1;
  let header: FlowchartHeaderKind | undefined;
  let direction: FlowchartDirection | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim() ?? "";
    if (!trimmed || trimmed.startsWith("%%")) {
      continue;
    }

    const headerMatches = trimmed.match(FLOWCHART_HEADER_PATTERN);
    if (!headerMatches) {
      return {
        ok: false,
        error: {
          line: index + 1,
          message: "画布编辑仅支持以 flowchart / graph 开头的流程图源码。"
        }
      };
    }

    headerLineIndex = index;
    header = headerMatches[1]?.toLowerCase() === "graph" ? "graph" : "flowchart";
    direction = (headerMatches[2]?.toUpperCase() ?? "TD") as FlowchartDirection;
    break;
  }

  if (headerLineIndex === -1 || !header || !direction) {
    return {
      ok: false,
      error: {
        message: "没有找到可编辑的 flowchart / graph 声明。"
      }
    };
  }

  for (let index = headerLineIndex + 1; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("%%")) {
      continue;
    }

    if (UNSUPPORTED_STATEMENT_PATTERN.test(trimmed)) {
      return {
        ok: false,
        error: {
          line: index + 1,
          message: "当前画布编辑暂不支持 subgraph、style、click、class 等高级 flowchart 语法。"
        }
      };
    }

    const inlineLabelEdgeMatches = trimmed.match(INLINE_LABEL_EDGE_PATTERN);
    if (inlineLabelEdgeMatches?.groups) {
      const fromNode = parseNodeToken(inlineLabelEdgeMatches.groups.from ?? "");
      const toNode = parseNodeToken(inlineLabelEdgeMatches.groups.to ?? "");

      if (!fromNode || !toNode) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的节点声明，画布编辑只支持常见节点形状。"
          }
        };
      }

      upsertNode(nodes, fromNode);
      upsertNode(nodes, toNode);
      edges.push({
        id: `edge-${edges.length + 1}`,
        from: fromNode.id,
        to: toNode.id,
        label: (inlineLabelEdgeMatches.groups.label ?? "").trim(),
        arrow: resolveInlineArrow(
          inlineLabelEdgeMatches.groups.leftArrow ?? "--",
          inlineLabelEdgeMatches.groups.rightArrow ?? "-->"
        )
      });
      continue;
    }

    const edgeMatches = trimmed.match(EDGE_PATTERN);
    if (edgeMatches?.groups) {
      const fromNode = parseNodeToken(edgeMatches.groups.from ?? "");
      const toNode = parseNodeToken(edgeMatches.groups.to ?? "");

      if (!fromNode || !toNode) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的节点声明，画布编辑只支持常见节点形状。"
          }
        };
      }

      upsertNode(nodes, fromNode);
      upsertNode(nodes, toNode);
      edges.push({
        id: `edge-${edges.length + 1}`,
        from: fromNode.id,
        to: toNode.id,
        label: (edgeMatches.groups.label ?? "").trim(),
        arrow: edgeMatches.groups.arrow ?? "-->"
      });
      continue;
    }

    const standaloneNode = parseNodeToken(trimmed);
    if (standaloneNode) {
      upsertNode(nodes, standaloneNode);
      continue;
    }

    return {
      ok: false,
      error: {
        line: index + 1,
        message: "存在暂不支持的 flowchart 语句，无法载入画布编辑模式。"
      }
    };
  }

  return {
    ok: true,
    data: {
      header,
      direction,
      nodes,
      edges
    }
  };
}

export function createFlowchartNodeId(nodes: FlowchartNode[]) {
  const existingIds = new Set(nodes.map((node) => node.id));
  let counter = nodes.length + 1;
  while (existingIds.has(`N${counter}`)) {
    counter += 1;
  }
  return `N${counter}`;
}

export function createFlowchartEdgeId(edges: FlowchartEdge[]) {
  let counter = edges.length + 1;
  const existingIds = new Set(edges.map((edge) => edge.id));
  while (existingIds.has(`edge-${counter}`)) {
    counter += 1;
  }
  return `edge-${counter}`;
}

import { inflateRaw } from "pako";
import { XMLParser } from "fast-xml-parser";
import {
  stringifyFlowchart,
  type FlowchartDirection,
  type FlowchartModel,
  type FlowchartNodeShape
} from "../../mermaid/logic/mermaid-flowchart";
import type { DrawioConversionWarning, DrawioSimpleEdge, DrawioSimpleNode } from "./drawio-types";

export interface DrawioToMermaidSuccess {
  ok: true;
  code: string;
  model: FlowchartModel;
  warnings: DrawioConversionWarning[];
}

export interface DrawioToMermaidFailure {
  ok: false;
  error: string;
}

export type DrawioToMermaidResult = DrawioToMermaidSuccess | DrawioToMermaidFailure;

type ParsedXml = Record<string, unknown>;
type ParsedCellLike = Record<string, unknown>;
type MermaidConvertibleNode = {
  id: string;
  label: string;
  style: string;
  x: number;
  y: number;
  width: number;
  height: number;
  shape: FlowchartNodeShape;
};

type MermaidConvertibleEdge = {
  id: string;
  source: string;
  target: string;
  label: string;
  style: string;
};

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  trimValues: false,
  parseTagValue: false,
  processEntities: true
});

function ensureArray<T>(value: T | T[] | undefined): T[] {
  if (Array.isArray(value)) {
    return value;
  }
  return value === undefined ? [] : [value];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseXml(xml: string) {
  return xmlParser.parse(xml) as ParsedXml;
}

function decodeCompressedDiagram(compressed: string) {
  const binary = atob(compressed.trim());
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const inflated = new TextDecoder().decode(inflateRaw(bytes));
  return decodeURIComponent(inflated);
}

function sanitizeLabel(raw: unknown) {
  if (typeof raw !== "string") {
    return "";
  }

  return raw
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(div|p|span|b|strong|i|em|font)[^>]*>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function toNumber(value: unknown) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function getGeometry(cell: ParsedCellLike) {
  const geometry = isRecord(cell.mxGeometry) ? cell.mxGeometry : {};
  return {
    x: toNumber(geometry.x),
    y: toNumber(geometry.y),
    width: toNumber(geometry.width),
    height: toNumber(geometry.height)
  };
}

function normalizeCell(entry: ParsedCellLike) {
  const wrappedCell = isRecord(entry.mxCell) ? entry.mxCell : entry;
  const id = String(wrappedCell.id ?? entry.id ?? "");
  if (!id) {
    return null;
  }

  return {
    id,
    parentId: typeof wrappedCell.parent === "string" ? wrappedCell.parent : typeof entry.parent === "string" ? entry.parent : "",
    value: sanitizeLabel(entry.label ?? entry.value ?? wrappedCell.value ?? ""),
    style: String(wrappedCell.style ?? entry.style ?? ""),
    vertex: String(wrappedCell.vertex ?? "") === "1",
    edge: String(wrappedCell.edge ?? "") === "1",
    source: typeof wrappedCell.source === "string" ? wrappedCell.source : "",
    target: typeof wrappedCell.target === "string" ? wrappedCell.target : "",
    ...getGeometry(wrappedCell)
  };
}

function extractCells(root: ParsedXml) {
  const cells: ReturnType<typeof normalizeCell>[] = [];

  for (const [key, value] of Object.entries(root)) {
    if (key === "mxCell") {
      for (const entry of ensureArray(value)) {
        if (isRecord(entry)) {
          cells.push(normalizeCell(entry));
        }
      }
      continue;
    }

    if (key === "#text") {
      continue;
    }

    for (const entry of ensureArray(value)) {
      if (isRecord(entry)) {
        cells.push(normalizeCell(entry));
      }
    }
  }

  return cells.filter((item): item is NonNullable<typeof item> => Boolean(item));
}

function extractGraphRoot(parsed: ParsedXml) {
  if (isRecord(parsed.mxGraphModel) && isRecord(parsed.mxGraphModel.root)) {
    return parsed.mxGraphModel.root as ParsedXml;
  }

  if (isRecord(parsed.mxfile)) {
    const diagrams = ensureArray(parsed.mxfile.diagram);
    if (diagrams.length !== 1) {
      return null;
    }

    const diagram = diagrams[0];
    if (!isRecord(diagram)) {
      return null;
    }

    if (isRecord(diagram.mxGraphModel) && isRecord(diagram.mxGraphModel.root)) {
      return diagram.mxGraphModel.root as ParsedXml;
    }

    const compressed = String(parsed.mxfile.compressed ?? "") === "true";
    const innerText = typeof diagram["#text"] === "string" ? diagram["#text"] : typeof diagram === "string" ? diagram : "";
    if (!innerText.trim()) {
      return null;
    }

    const innerXml = compressed ? decodeCompressedDiagram(innerText) : innerText;
    const innerParsed = parseXml(innerXml);
    if (isRecord(innerParsed.mxGraphModel) && isRecord(innerParsed.mxGraphModel.root)) {
      return innerParsed.mxGraphModel.root as ParsedXml;
    }
  }

  return null;
}

function isUnsupportedStyle(style: string) {
  return /(swimlane|table|image;|shape=image|shape=mxgraph\.bpmn|shape=mxgraph\.uml|shape=mxgraph\.er)/i.test(style);
}

function parseStyleValue(style: string, key: string) {
  const pattern = new RegExp(`(?:^|;)${key}=([^;]+)`, "i");
  return style.match(pattern)?.[1]?.trim() ?? "";
}

function inferShape(style: string, width: number, height: number): { shape: FlowchartNodeShape; degraded: boolean } {
  if (/predefinedprocess|predefined_process|subroutine/i.test(style)) {
    return { shape: "subroutine" satisfies FlowchartNodeShape, degraded: false };
  }
  if (/rhombus|diamond|decision/i.test(style)) {
    return { shape: "diamond" satisfies FlowchartNodeShape, degraded: false };
  }
  if (/ellipse|shape=mxgraph\.flowchart\.terminator|shape=mxgraph\.basic\.ellipse/i.test(style)) {
    const ratio = width > 0 && height > 0 ? Math.abs(width - height) / Math.max(width, height) : 1;
    return { shape: (ratio < 0.18 ? "circle" : "round") satisfies FlowchartNodeShape, degraded: false };
  }
  if (parseStyleValue(style, "rounded") === "1") {
    return { shape: "round" satisfies FlowchartNodeShape, degraded: false };
  }
  if (!style || /rect|process|rounded=0/i.test(style)) {
    return { shape: "rect" satisfies FlowchartNodeShape, degraded: false };
  }
  return { shape: "rect" satisfies FlowchartNodeShape, degraded: true };
}

function inferArrow(style: string) {
  const endArrow = parseStyleValue(style, "endArrow");
  if (!endArrow || endArrow === "none") {
    return "---";
  }
  if (parseStyleValue(style, "dashed") === "1") {
    return "-.->";
  }
  return "-->";
}

function sanitizeNodeId(rawId: string, usedIds: Set<string>) {
  let nextId = rawId.replace(/[^A-Za-z0-9_-]/g, "_");
  if (!nextId) {
    nextId = "node";
  }
  if (/^[0-9]/.test(nextId)) {
    nextId = `node_${nextId}`;
  }

  const baseId = nextId;
  let suffix = 2;
  while (usedIds.has(nextId)) {
    nextId = `${baseId}_${suffix}`;
    suffix += 1;
  }
  usedIds.add(nextId);
  return nextId;
}

function inferDirection(
  nodes: Array<Pick<DrawioSimpleNode, "id" | "x" | "y" | "width" | "height">>,
  edges: Array<Pick<DrawioSimpleEdge, "source" | "target">>
) {
  if (edges.length > 0) {
    let horizontalScore = 0;
    let verticalScore = 0;

    for (const edge of edges) {
      const source = nodes.find((item) => item.id === edge.source);
      const target = nodes.find((item) => item.id === edge.target);
      if (!source || !target) {
        continue;
      }

      const dx = target.x - source.x;
      const dy = target.y - source.y;
      horizontalScore += dx;
      verticalScore += dy;
    }

    if (Math.abs(horizontalScore) > Math.abs(verticalScore)) {
      return (horizontalScore >= 0 ? "LR" : "RL") satisfies FlowchartDirection;
    }
    if (verticalScore !== 0) {
      return (verticalScore >= 0 ? "TD" : "BT") satisfies FlowchartDirection;
    }
  }

  const minX = Math.min(...nodes.map((item) => item.x));
  const maxX = Math.max(...nodes.map((item) => item.x + item.width));
  const minY = Math.min(...nodes.map((item) => item.y));
  const maxY = Math.max(...nodes.map((item) => item.y + item.height));
  return maxX - minX > maxY - minY ? ("LR" satisfies FlowchartDirection) : ("TD" satisfies FlowchartDirection);
}

export function convertDrawioXmlToMermaid(xml: string): DrawioToMermaidResult {
  try {
    const parsed = parseXml(xml);
    const root = extractGraphRoot(parsed);
    if (!root) {
      return {
        ok: false,
        error: "当前仅支持单页 .drawio / mxGraphModel 文件转换为 Mermaid。"
      };
    }

    const allCells = extractCells(root);
    const warnings: DrawioConversionWarning[] = [];

    const rawEdges = allCells.filter((item) => item.edge);
    const edgeIdSet = new Set(rawEdges.map((item) => item.id));
    const edgeLabelById = new Map<string, string>();

    for (const item of allCells) {
      if (!item.vertex || !item.parentId || !edgeIdSet.has(item.parentId) || !item.value) {
        continue;
      }
      if (!edgeLabelById.has(item.parentId)) {
        edgeLabelById.set(item.parentId, item.value);
      }
    }

    const rawNodes = allCells.filter((item) => item.vertex && (!item.parentId || !edgeIdSet.has(item.parentId)));

    if (rawNodes.length === 0) {
      return {
        ok: false,
        error: "没有识别到可转换的 draw.io 节点。"
      };
    }

    if (rawNodes.some((item) => isUnsupportedStyle(item.style))) {
      return {
        ok: false,
        error: "检测到泳道、表格、图片或 UML/BPMN/ER 等高级图元，当前仅支持简单流程图转换。"
      };
    }

    const usedIds = new Set<string>();
    const nodeIdMap = new Map<string, string>();
    const nodes: MermaidConvertibleNode[] = rawNodes.map((item) => {
      const mermaidId = sanitizeNodeId(item.id, usedIds);
      nodeIdMap.set(item.id, mermaidId);

      const shapeInfo = inferShape(item.style, item.width, item.height);
      if (shapeInfo.degraded) {
        warnings.push({
          cellId: item.id,
          message: "节点形状已降级为 Mermaid 矩形。"
        });
      }

      return {
        id: mermaidId,
        label: item.value || mermaidId,
        style: item.style,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        shape: shapeInfo.shape
      };
    });

    const edges: MermaidConvertibleEdge[] = rawEdges
      .map((item) => {
        const source = nodeIdMap.get(item.source);
        const target = nodeIdMap.get(item.target);
        if (!source || !target) {
          warnings.push({
            cellId: item.id,
            message: "这条连线缺少有效的起点或终点，已跳过。"
          });
          return null;
        }

        return {
          id: sanitizeNodeId(`edge_${item.id}`, usedIds),
          source,
          target,
          label: item.value || edgeLabelById.get(item.id) || "",
          style: item.style
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    const model: FlowchartModel = {
      header: "flowchart",
      direction: inferDirection(nodes, edges),
      nodes: nodes.map((item) => ({
        id: item.id,
        label: item.label,
        shape: item.shape
      })),
      edges: edges.map((item) => ({
        id: item.id,
        from: item.source,
        to: item.target,
        label: item.label,
        arrow: inferArrow(item.style)
      }))
    };

    return {
      ok: true,
      code: stringifyFlowchart(model),
      model,
      warnings
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "draw.io 转 Mermaid 失败。"
    };
  }
}

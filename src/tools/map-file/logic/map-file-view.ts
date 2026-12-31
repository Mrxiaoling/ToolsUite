import type { MapTreeNode } from "./types";

export interface MapNodeIndex {
  nodes: Map<string, MapTreeNode>;
  parents: Map<string, string | null>;
}

/**
 * 全树索引。map 文件动辄上万个节点，页面里应缓存这份索引，
 * 不要每次取面包屑/选中节点都重建一次。
 */
export function buildNodeIndex(root: MapTreeNode | null): MapNodeIndex {
  const nodes = new Map<string, MapTreeNode>();
  const parents = new Map<string, string | null>();
  if (!root) return { nodes, parents };

  const stack: Array<{ node: MapTreeNode; parent: string | null }> = [{ node: root, parent: null }];
  while (stack.length > 0) {
    const { node, parent } = stack.pop()!;
    nodes.set(node.id, node);
    parents.set(node.id, parent);
    // 倒序入栈，保证弹出顺序与树的自然顺序一致（搜索结果顺序稳定）
    for (let index = node.children.length - 1; index >= 0; index -= 1) {
      stack.push({ node: node.children[index], parent: node.id });
    }
  }
  return { nodes, parents };
}

export function breadcrumbsFromIndex(index: MapNodeIndex, nodeId: string): MapTreeNode[] {
  const result: MapTreeNode[] = [];
  let current: string | null = nodeId;
  while (current) {
    const node = index.nodes.get(current);
    if (!node) break;
    result.unshift(node);
    current = index.parents.get(current) ?? null;
  }
  return result;
}

export function getBreadcrumbs(root: MapTreeNode | null, nodeId: string) {
  return breadcrumbsFromIndex(buildNodeIndex(root), nodeId);
}

export function findMatchingNodesFromIndex(index: MapNodeIndex, query: string): MapTreeNode[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const matches: MapTreeNode[] = [];
  for (const node of index.nodes.values()) {
    if (node.name.toLowerCase().includes(normalized)) {
      matches.push(node);
      continue;
    }
    if (node.sectionNames.some((value) => value.toLowerCase().includes(normalized))) matches.push(node);
  }
  return matches;
}

export function findMatchingNodes(root: MapTreeNode | null, query: string) {
  return findMatchingNodesFromIndex(buildNodeIndex(root), query);
}

export function getNodeMetric(node: MapTreeNode, metric: "flash" | "ram") {
  return metric === "flash" ? node.totals.flashBytes : node.totals.ramBytes;
}

export function splitHighlight(text: string, query: string) {
  const normalized = query.trim();
  if (!normalized) return [{ text, match: false }];
  const parts: Array<{ text: string; match: boolean }> = [];
  const pattern = new RegExp(`(${normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig");
  let lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) parts.push({ text: text.slice(lastIndex, index), match: false });
    parts.push({ text: match[0], match: true });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < text.length) parts.push({ text: text.slice(lastIndex), match: false });
  return parts.length ? parts : [{ text, match: false }];
}

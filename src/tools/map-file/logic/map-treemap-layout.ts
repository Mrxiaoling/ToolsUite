import { hierarchy, treemap, treemapSquarify, type HierarchyRectangularNode } from "d3-hierarchy";
import type { MapTreeNode, MemoryMetric } from "./types";

export interface TreemapTile {
  node: MapTreeNode;
  /** 1 = 分组层（分类/分区），2 = 分组内的成员 */
  level: 1 | 2;
  parentId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TreemapLayout {
  groups: TreemapTile[];
  tiles: TreemapTile[];
}

/** 分组顶部留出的标题条高度 */
export const GROUP_HEADER_HEIGHT = 16;
const GROUP_PADDING = 3;
const INNER_PADDING = 2;

export function nodeMetricValue(node: MapTreeNode, metric: MemoryMetric): number {
  return metric === "flash" ? node.totals.flashBytes : node.totals.ramBytes;
}

function layoutChildren(
  node: MapTreeNode,
  metric: MemoryMetric,
  width: number,
  height: number,
  padding: number
): HierarchyRectangularNode<MapTreeNode>[] {
  const laidOut = treemap<MapTreeNode>()
    .tile(treemapSquarify)
    .size([width, height])
    .paddingInner(padding)
    .paddingOuter(0)(
      hierarchy<MapTreeNode>(node)
        .sum((item) => (item.children.length > 0 ? 0 : nodeMetricValue(item, metric)))
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    );
  return laidOut.children ?? [];
}

/**
 * 与 Map-View 一致的两层布局，但只在**根层**这样画：
 * 根层是分组（分区 / 分类），分组顶部有标题条，标题条下直接铺该分组的成员；
 * 下钻之后分组只剩一个、成员数量可能上百，再给每个成员加标题条就没法看了，所以按单层铺。
 */
export function layoutTreemap(
  root: MapTreeNode | null,
  metric: MemoryMetric,
  width: number,
  height: number,
  nested = true
): TreemapLayout {
  const empty: TreemapLayout = { groups: [], tiles: [] };
  if (!root || width <= 0 || height <= 0) return empty;

  const groups: TreemapTile[] = [];
  const tiles: TreemapTile[] = [];

  for (const groupNode of layoutChildren(root, metric, width, height, nested ? GROUP_PADDING : INNER_PADDING)) {
    const groupWidth = groupNode.x1 - groupNode.x0;
    const groupHeight = groupNode.y1 - groupNode.y0;
    if ((groupNode.value ?? 0) <= 0 || groupWidth < 2 || groupHeight < 2) continue;

    groups.push({
      node: groupNode.data,
      level: 1,
      parentId: root.id,
      x: groupNode.x0,
      y: groupNode.y0,
      width: groupWidth,
      height: groupHeight
    });

    if (!nested) continue;

    // 分组太小就退化成一块纯色瓦片，不再往里画
    const innerHeight = groupHeight - GROUP_HEADER_HEIGHT;
    if (groupNode.data.children.length === 0 || innerHeight < 14) continue;

    for (const childNode of layoutChildren(groupNode.data, metric, groupWidth, innerHeight, INNER_PADDING)) {
      const childWidth = childNode.x1 - childNode.x0;
      const childHeight = childNode.y1 - childNode.y0;
      if ((childNode.value ?? 0) <= 0 || childWidth < 2 || childHeight < 2) continue;
      tiles.push({
        node: childNode.data,
        level: 2,
        parentId: groupNode.data.id,
        x: groupNode.x0 + childNode.x0,
        y: groupNode.y0 + GROUP_HEADER_HEIGHT + childNode.y0,
        width: childWidth,
        height: childHeight
      });
    }
  }

  return { groups, tiles };
}

import type { MapAllocation, MapCategory, MapTreeNode, MapTreeTotals } from "./types";

const categoryOrder: MapCategory[] = ["code", "read-only-data", "read-write-data", "zero-initialized-data", "other"];

/** 找不到分区时归到这里，保证所有记录都有归属 */
export const UNKNOWN_REGION = "未归属";

function emptyTotals(): MapTreeTotals {
  return { sizeBytes: 0, flashBytes: 0, ramBytes: 0 };
}

function addTotals(target: MapTreeTotals, entry: Pick<MapAllocation, "sizeBytes" | "flashBytes" | "ramBytes">) {
  target.sizeBytes += entry.sizeBytes;
  target.flashBytes += entry.flashBytes;
  target.ramBytes += entry.ramBytes;
}

function createNode(id: string, kind: MapTreeNode["kind"], name: string, category?: MapCategory): MapTreeNode {
  return { id, kind, name, category, sectionNames: [], entryIds: [], children: [], totals: emptyTotals() };
}

type CategoryBytes = Map<string, Map<MapCategory, number>>;

function trackCategory(bytes: CategoryBytes, nodeId: string, entry: MapAllocation) {
  let bucket = bytes.get(nodeId);
  if (!bucket) {
    bucket = new Map();
    bytes.set(nodeId, bucket);
  }
  bucket.set(entry.category, (bucket.get(entry.category) ?? 0) + entry.sizeBytes);
}

/**
 * 把一个节点下多个分类的字节数归并成一个展示用分类（取占用最大的那个）。
 * 分类树里每个节点本来就只有一种分类，这个函数对它是空操作。
 */
function applyDominantCategory(root: MapTreeNode, bytes: CategoryBytes) {
  const visit = (node: MapTreeNode) => {
    const bucket = bytes.get(node.id);
    if (bucket && bucket.size > 1) {
      let best: MapCategory = "other";
      let bestBytes = -1;
      for (const [category, value] of bucket) {
        if (value > bestBytes) {
          best = category;
          bestBytes = value;
        }
      }
      node.category = best;
    }
    node.children.forEach(visit);
  };
  visit(root);
}

interface FillPlan {
  /** 分组节点（分类 / 分区） */
  groupOf: (entry: MapAllocation) => MapTreeNode;
  /** 节点 id 前缀，保证两棵树之间不会撞 id */
  idPrefix: string;
}

function fillTree(root: MapTreeNode, entries: MapAllocation[], plan: FillPlan, bytes: CategoryBytes) {
  const moduleNodes = new Map<string, MapTreeNode>();
  const symbolNodes = new Map<string, MapTreeNode>();

  for (const entry of entries) {
    const groupNode = plan.groupOf(entry);
    const moduleKey = `${groupNode.id}|${entry.module}`;

    let moduleNode = moduleNodes.get(moduleKey);
    if (!moduleNode) {
      moduleNode = createNode(`${plan.idPrefix}module:${moduleKey}`, "module", entry.module, entry.category);
      moduleNodes.set(moduleKey, moduleNode);
      groupNode.children.push(moduleNode);
    }

    const symbolKey = `${moduleKey}|${entry.symbol}|${entry.section}|${entry.address ?? ""}`;
    let symbolNode = symbolNodes.get(symbolKey);
    if (!symbolNode) {
      symbolNode = createNode(`${plan.idPrefix}symbol:${symbolKey}`, "symbol", entry.symbol, entry.category);
      symbolNodes.set(symbolKey, symbolNode);
      moduleNode.children.push(symbolNode);
    }

    for (const node of [root, groupNode, moduleNode, symbolNode]) {
      addTotals(node.totals, entry);
      node.entryIds.push(entry.id);
      if (!node.sectionNames.includes(entry.section)) node.sectionNames.push(entry.section);
      trackCategory(bytes, node.id, entry);
    }
  }
}

function prune(node: MapTreeNode) {
  node.children = node.children.filter((child) => child.totals.sizeBytes > 0 || child.children.length > 0);
  for (const child of node.children) prune(child);
}

/** 分类 → 模块 → 符号 */
export function buildMapHierarchy(entries: MapAllocation[]): MapTreeNode {
  const root = createNode("root", "root", "Map 文件");
  const categoryNodes = new Map<MapCategory, MapTreeNode>();

  for (const category of categoryOrder) {
    const node = createNode(`category:${category}`, "category", category, category);
    categoryNodes.set(category, node);
    root.children.push(node);
  }

  const bytes: CategoryBytes = new Map();
  fillTree(root, entries, {
    groupOf: (entry) => categoryNodes.get(entry.category) ?? categoryNodes.get("other")!,
    idPrefix: "category:"
  }, bytes);

  applyDominantCategory(root, bytes);
  prune(root);
  return root;
}

/**
 * 分区 → 模块 → 符号。分区就是链接器的"桶"：
 * GNU ld 用输出段名（.text/.rodata/.data/.bss），Keil 用执行区名（ER_IROM1/RW_IRAM1）。
 */
export function buildRegionHierarchy(entries: MapAllocation[]): MapTreeNode {
  const root = createNode("root", "root", "Map 文件");
  const regionNodes = new Map<string, MapTreeNode>();

  const bytes: CategoryBytes = new Map();
  fillTree(root, entries, {
    groupOf: (entry) => {
      const name = entry.region || UNKNOWN_REGION;
      let node = regionNodes.get(name);
      if (!node) {
        node = createNode(`region:${name}`, "region", name);
        regionNodes.set(name, node);
        root.children.push(node);
      }
      return node;
    },
    idPrefix: "region:"
  }, bytes);

  applyDominantCategory(root, bytes);
  prune(root);
  // 大分区优先，读图时更符合直觉
  root.children.sort((a, b) => b.totals.sizeBytes - a.totals.sizeBytes);
  return root;
}

export function flattenTree(root: MapTreeNode): MapTreeNode[] {
  const result: MapTreeNode[] = [];
  const visit = (node: MapTreeNode) => {
    result.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  return result;
}

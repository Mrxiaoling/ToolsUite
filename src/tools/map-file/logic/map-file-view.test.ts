import { describe, expect, it } from "vitest";
import { buildMapHierarchy } from "./index";
import {
  breadcrumbsFromIndex,
  buildNodeIndex,
  findMatchingNodes,
  findMatchingNodesFromIndex,
  getBreadcrumbs,
  splitHighlight
} from "./map-file-view";

const root = buildMapHierarchy([{
  id: "one",
  category: "code",
  module: "main.o",
  symbol: "main_function",
  section: ".text",
  sizeBytes: 10,
  flashBytes: 10,
  ramBytes: 0,
  synthetic: false,
  sourceLine: 1
}]);

describe("map file view helpers", () => {
  it("builds parent indexes and breadcrumbs", () => {
    const index = buildNodeIndex(root);
    const symbol = [...index.nodes.values()].find((node) => node.kind === "symbol")!;
    expect(getBreadcrumbs(root, symbol.id).map((node) => node.kind)).toEqual(["root", "category", "module", "symbol"]);
  });

  it("finds symbols and modules by query", () => {
    expect(findMatchingNodes(root, "main").map((node) => node.name)).toContain("main_function");
  });

  it("splits highlight text without HTML injection", () => {
    expect(splitHighlight("main_function", "main")).toEqual([
      { text: "main", match: true },
      { text: "_function", match: false }
    ]);
  });

  it("reuses one cached index for breadcrumbs and search", () => {
    const index = buildNodeIndex(root);
    const symbol = [...index.nodes.values()].find((node) => node.kind === "symbol")!;

    expect(breadcrumbsFromIndex(index, symbol.id).map((node) => node.name)).toEqual([
      "Map 文件",
      "code",
      "main.o",
      "main_function"
    ]);
    expect(findMatchingNodesFromIndex(index, "MAIN").map((node) => node.name)).toContain("main_function");
    expect(findMatchingNodesFromIndex(index, "   ")).toEqual([]);
    expect(buildNodeIndex(null).nodes.size).toBe(0);
  });
});

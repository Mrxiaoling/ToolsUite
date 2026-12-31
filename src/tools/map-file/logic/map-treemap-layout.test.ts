import { describe, expect, it } from "vitest";
import { buildMapHierarchy, type MapAllocation, type MapTreeNode } from "./index";
import { layoutTreemap } from "./map-treemap-layout";

function allocation(input: Partial<MapAllocation> & { id: string; module: string; size: number }): MapAllocation {
  return {
    id: input.id,
    category: input.category ?? "code",
    module: input.module,
    symbol: input.symbol ?? "sym",
    section: input.section ?? ".text",
    sizeBytes: input.size,
    flashBytes: input.flashBytes ?? input.size,
    ramBytes: input.ramBytes ?? 0,
    synthetic: false,
    sourceLine: 1
  };
}

const tree: MapTreeNode = buildMapHierarchy([
  allocation({ id: "a", module: "main.o", size: 600 }),
  allocation({ id: "b", module: "uart.o", size: 300 }),
  allocation({ id: "c", module: "spi.o", size: 100 }),
  allocation({ id: "d", module: "data.o", size: 200, category: "read-write-data", section: ".data", flashBytes: 200, ramBytes: 200 })
]);

function overlaps(a: { x: number; y: number; width: number; height: number }, b: typeof a) {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}

describe("treemap layout", () => {
  it("draws one group level plus its members", () => {
    const { groups, tiles } = layoutTreemap(tree, "flash", 600, 400);

    expect(groups.map((group) => group.node.kind)).toEqual(["category", "category"]);
    expect(groups.every((group) => group.level === 1)).toBe(true);

    // 分类下的模块作为第二层，直接铺在分组里
    expect(tiles).toHaveLength(4);
    expect(tiles.every((tile) => tile.level === 2)).toBe(true);
    expect(tiles.map((tile) => tile.node.name).sort()).toEqual(["data.o", "main.o", "spi.o", "uart.o"]);
    expect(new Set(tiles.map((tile) => tile.parentId)).size).toBe(2);
  });

  it("falls back to a single flat level when drilled in", () => {
    const code = tree.children.find((node) => node.category === "code")!;
    const { groups, tiles } = layoutTreemap(code, "flash", 600, 400, false);

    // 下钻后不再画分组标题条，直接把成员铺满
    expect(tiles).toHaveLength(0);
    expect(groups.map((group) => group.node.name).sort()).toEqual(["main.o", "spi.o", "uart.o"]);
  });

  it("keeps members inside their group and inside the canvas", () => {
    const { groups, tiles } = layoutTreemap(tree, "flash", 600, 400);

    for (const group of groups) {
      expect(group.x).toBeGreaterThanOrEqual(0);
      expect(group.x + group.width).toBeLessThanOrEqual(600.5);
      expect(group.y + group.height).toBeLessThanOrEqual(400.5);
    }

    for (const tile of tiles) {
      const group = groups.find((item) => item.node.id === tile.parentId)!;
      expect(tile.x).toBeGreaterThanOrEqual(group.x - 0.5);
      expect(tile.y).toBeGreaterThan(group.y);
      expect(tile.x + tile.width).toBeLessThanOrEqual(group.x + group.width + 0.5);
      expect(tile.y + tile.height).toBeLessThanOrEqual(group.y + group.height + 0.5);
    }

    for (let i = 0; i < tiles.length; i += 1) {
      for (let j = i + 1; j < tiles.length; j += 1) {
        expect(overlaps(tiles[i], tiles[j])).toBe(false);
      }
    }
  });

  it("sizes members proportionally to the selected metric", () => {
    const { groups, tiles } = layoutTreemap(tree, "flash", 600, 400);
    const code = groups.find((group) => group.node.category === "code")!;
    const rw = groups.find((group) => group.node.category === "read-write-data")!;
    // 1000 与 200 的占比
    expect(code.width * code.height).toBeGreaterThan(rw.width * rw.height * 3);

    const area = (name: string) => {
      const tile = tiles.find((item) => item.node.name === name)!;
      return tile.width * tile.height;
    };
    expect(area("main.o")).toBeGreaterThan(area("uart.o"));
    expect(area("uart.o")).toBeGreaterThan(area("spi.o"));

    // RAM 视图里纯 code 分组没有占用，应当被过滤
    const ram = layoutTreemap(tree, "ram", 600, 400);
    expect(ram.groups.some((group) => group.node.category === "code")).toBe(false);
    expect(ram.tiles.map((tile) => tile.node.name)).toEqual(["data.o"]);
  });

  it("degrades a group without members to a single tile", () => {
    // 已经是最细一级（只有符号）时，分组本身就该是一块瓦片
    const flat = buildMapHierarchy([allocation({ id: "x", module: "single.o", size: 64 })]);
    const moduleNode = flat.children[0].children[0];
    const { groups, tiles } = layoutTreemap(moduleNode, "flash", 400, 300);
    expect(groups).toHaveLength(1);
    expect(tiles).toHaveLength(0);
  });

  it("returns nothing for empty or zero-sized input", () => {
    expect(layoutTreemap(null, "flash", 600, 400)).toEqual({ groups: [], tiles: [] });
    expect(layoutTreemap(tree, "flash", 0, 400)).toEqual({ groups: [], tiles: [] });
    expect(layoutTreemap(buildMapHierarchy([]), "flash", 600, 400)).toEqual({ groups: [], tiles: [] });
  });
});

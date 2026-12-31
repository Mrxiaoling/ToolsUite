import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  calculateMemoryUsage,
  categoryTotals,
  classifySection,
  detectMapDialect,
  flattenTree,
  parseCapacityInput,
  parseMapText,
  serializeMapCsv,
  serializeMapJson
} from "./index";

const currentDir = dirname(fileURLToPath(import.meta.url));

function fixture(name: string) {
  return readFileSync(resolve(currentDir, "fixtures", name), "utf8");
}

describe("map file parser", () => {
  it("detects and parses GNU ld allocations", () => {
    const result = parseMapText(fixture("gnu-ld.map"), { sourceName: "gnu-ld.map" });
    expect(result.dialect).toBe("gnu-ld");
    expect(result.allocations.length).toBeGreaterThan(0);
    expect(result.regions).toHaveLength(2);
    expect(result.hierarchy.children.some((node) => node.category === "code")).toBe(true);
  });

  it("detects ESP-IDF before generic GNU ld", () => {
    const detection = detectMapDialect(fixture("esp-idf.map"));
    expect(detection.dialect).toBe("esp-idf");
  });

  it("detects Keil and ArtInChip formats", () => {
    expect(detectMapDialect(fixture("keil-armclang.map")).dialect).toBe("keil-armclang");
    expect(detectMapDialect(fixture("artinchip.map")).dialect).toBe("artinchip");
  });

  it("parses Keil/ArmClang memory map rows", () => {
    const result = parseMapText(fixture("keil-armclang.map"));
    expect(result.dialect).toBe("keil-armclang");
    expect(result.regions).toHaveLength(3);
    expect(result.allocations).toHaveLength(9);

    const totals = categoryTotals(result.allocations);
    expect(totals.get("code")?.flashBytes).toBe(0x8 + 0x88 + 0x12c + 0x40);
    expect(totals.get("read-only-data")?.flashBytes).toBe(0x188 + 0x24);
    expect(totals.get("read-write-data")?.flashBytes).toBe(0x10);
    expect(totals.get("read-write-data")?.ramBytes).toBe(0x10);
    expect(totals.get("zero-initialized-data")?.flashBytes).toBe(0);
    expect(totals.get("zero-initialized-data")?.ramBytes).toBe(0x200 + 0x400);

    // 尺寸列不能被 Exec Addr 顶替（旧实现会取到 0x08000000 这类地址）
    expect(result.allocations.every((entry) => entry.sizeBytes > 0 && entry.sizeBytes < 0x10000)).toBe(true);

    const dataEntry = result.allocations.find((entry) => entry.section === ".data");
    expect(dataEntry?.module).toBe("main.o");
    expect(dataEntry?.address).toBe(0x20000000);
    expect(dataEntry?.loadAddress).toBe(0x080003a8);

    // 段名里带函数名时可以直接得到符号；库成员要拆成 归档/目标文件
    const symbolEntry = result.allocations.find((entry) => entry.section === ".text.Reset_Handler");
    expect(symbolEntry?.symbol).toBe("Reset_Handler");
    const archiveEntry = result.allocations.find((entry) => entry.section === ".ARM.Collect$$$$00000000");
    expect(archiveEntry?.module).toBe("[mc_w.l] entry.o");
  });

  it("keeps initialized writable data in both Flash and RAM", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    const rw = result.allocations.filter((entry) => entry.category === "read-write-data");
    expect(rw.length).toBeGreaterThan(0);
    expect(rw.every((entry) => entry.flashBytes > 0 && entry.ramBytes > 0)).toBe(true);
  });

  it("keeps zero initialized data out of Flash", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    const zi = result.allocations.filter((entry) => entry.category === "zero-initialized-data");
    expect(zi.length).toBeGreaterThan(0);
    expect(zi.every((entry) => entry.flashBytes === 0 && entry.ramBytes > 0)).toBe(true);
  });

  it("builds category, module, and symbol levels", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    const nodes = flattenTree(result.hierarchy);
    expect(nodes.some((node) => node.kind === "category")).toBe(true);
    expect(nodes.some((node) => node.kind === "module")).toBe(true);
    expect(nodes.some((node) => node.kind === "symbol")).toBe(true);
  });

  it("builds a region hierarchy on top of output sections", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    const regions = result.regionHierarchy.children;

    expect(regions.map((node) => node.name)).toEqual(expect.arrayContaining([".text", ".rodata", ".data", ".bss"]));
    expect(regions.every((node) => node.kind === "region")).toBe(true);

    const text = regions.find((node) => node.name === ".text")!;
    expect(text.children.every((node) => node.kind === "module")).toBe(true);
    expect(text.children[0].children.every((node) => node.kind === "symbol")).toBe(true);

    // 分区树与分类树只是分组方式不同，总量必须一致
    expect(result.regionHierarchy.totals.sizeBytes).toBe(result.hierarchy.totals.sizeBytes);
    expect(result.regionHierarchy.totals.flashBytes).toBe(result.hierarchy.totals.flashBytes);
  });

  it("labels library modules as [lib.a] obj.o", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    const libEntry = result.allocations.find((entry) => entry.archiveFile);
    expect(libEntry?.module).toBe("[libc.a] init.o");
  });

  it("calculates capacities and overflow", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    const usage = calculateMemoryUsage(result.allocations, { flashBytes: 1, ramBytes: 1 });
    expect(usage.flash.overCapacity).toBe(true);
    expect(usage.ram.overCapacity).toBe(true);
  });

  it("parses capacity input with units and hex", () => {
    expect(parseCapacityInput("512KB")).toBe(512 * 1024);
    expect(parseCapacityInput("0x1000")).toBe(4096);
    expect(parseCapacityInput("invalid")).toBeUndefined();
  });

  it("serializes JSON and escaped CSV", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    expect(serializeMapJson(result)).toContain('"allocations"');
    expect(serializeMapCsv(result.allocations).split("\n")[0]).toContain("category,region,module");
  });

  it("returns diagnostics for unknown input", () => {
    const result = parseMapText(fixture("malformed.map"));
    expect(result.dialect).toBe("unknown");
    expect(result.diagnostics.some((item) => item.severity === "error")).toBe(true);
  });

  it("aggregates category totals", () => {
    const result = parseMapText(fixture("gnu-ld.map"));
    const totals = categoryTotals(result.allocations);
    expect(totals.get("code")?.flashBytes).toBeGreaterThan(0);
  });
});

describe("section filtering and classification", () => {
  it("drops non-alloc debug, attribute and comment sections from memory totals", () => {
    const result = parseMapText(fixture("gnu-ld-nonalloc.map"));
    expect(result.dialect).toBe("gnu-ld");

    expect(result.allocations.some((entry) => /^\.(debug|ARM\.attributes|comment)/.test(entry.section))).toBe(false);

    // 只有 .text(0x10 + 0x20) 与 .data(0x10)；非 alloc 段一律不计入
    const flash = result.allocations.reduce((sum, entry) => sum + entry.flashBytes, 0);
    const ram = result.allocations.reduce((sum, entry) => sum + entry.ramBytes, 0);
    expect(flash).toBe(0x30 + 0x10);
    expect(ram).toBe(0x10);
  });

  it("classifies by section token instead of bare prefix", () => {
    const result = parseMapText(fixture("gnu-ld-nonalloc.map"));
    const dataLog = result.allocations.find((entry) => entry.section === ".text.DataLog");
    expect(dataLog?.category).toBe("code");
    expect(dataLog?.ramBytes).toBe(0);
  });

  it("does not let .datalog / .datax be treated as .data", () => {
    expect(classifySection(".text.DataLog")).toBe("code");
    expect(classifySection(".datalog")).toBe("other");
    expect(classifySection(".texture")).toBe("other");
    expect(classifySection(".data.counter")).toBe("read-write-data");
    expect(classifySection(".rodata.data")).toBe("read-only-data");
    expect(classifySection(".bss.buffer")).toBe("zero-initialized-data");
    expect(classifySection(".text", ".iram0.text")).toBe("code");
  });

  it("parses AC5 style sections (i.main / OUTLINED_FUNCTION / COMPRESSED)", () => {
    const result = parseMapText(fixture("keil-ac5.map"));
    expect(result.dialect).toBe("keil-armclang");
    expect(result.allocations).toHaveLength(5);

    const main = result.allocations.find((entry) => entry.section === "i.main");
    expect(main?.symbol).toBe("main");
    expect(main?.synthetic).toBe(false);

    // 编译器拆出来的 OUTLINED_FUNCTION_n 不做符号展示
    const outlined = result.allocations.find((entry) => entry.section === ".text.OUTLINED_FUNCTION_12");
    expect(outlined?.synthetic).toBe(true);

    // 压缩加载的段没有 load address
    const compressed = result.allocations.find((entry) => entry.section === "i.foo");
    expect(compressed?.sizeBytes).toBe(0x20);
    expect(compressed?.loadAddress).toBeUndefined();

    const constData = result.allocations.find((entry) => entry.section === ".constdata");
    expect(constData?.category).toBe("read-only-data");
  });

  it("counts overlapping merged string sections only once", () => {
    const result = parseMapText(fixture("gnu-ld-merged.map"));
    // .rodata 声明 0x18=24 字节，四条贡献累加却是 0x28=40；
    // b/d 的字节完全被 a/c 覆盖（字符串合并），应当分别被丢弃/裁剪。
    const rodata = result.allocations.filter((entry) => entry.section.startsWith(".rodata"));
    expect(rodata.map((entry) => entry.section).sort()).toEqual([".rodata.a.str1.4", ".rodata.c.str1.4"]);
    expect(rodata.reduce((sum, entry) => sum + entry.sizeBytes, 0)).toBe(0x18);
    expect(result.diagnostics.some((item) => item.message.includes("地址重叠"))).toBe(true);

    // .data 不重叠，保持原样
    const data = result.allocations.find((entry) => entry.section === ".data.counter");
    expect(data?.sizeBytes).toBe(0x8);
  });
});

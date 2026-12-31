import { archiveAndObject, diagnostic, makeAllocation } from "./common";
import { categoryMemory, moduleName, parseAddress, parseNumeric, regionKind } from "../normalize";
import type { MapAllocation, MapCategory, MapDialectParser, MemoryRegion, ParserContext, RawMapOutput } from "../types";

// Keil / ArmClang（armlink）map 的核心是 Memory Map 的明细表：
//   Exec Addr    Load Addr    Size         Type   Attr      Idx    E Section Name        Object
//   0x08000000   0x08000000   0x00000188   Data   RO            3    .isr_vector         startup.o
// Type + Attr 已经直接给出分类（Code / Data+RO / Data+RW / Zero），不需要再从段名去猜。
const regionPattern = /^\s*(Load Region|Execution Region)\s+(\S+)\s*\(([^)]*)\)/i;
const regionBasePattern = /(?:Exec\s+)?base:\s*(0x[0-9a-f]+)/i;
const regionSizePattern = /\bsize:\s*(0x[0-9a-f]+)/i;

const rowPattern =
  /^\s*(0x[0-9a-f]{1,8})\s+(0x[0-9a-f]{1,8}|-|COMPRESSED)\s+(0x[0-9a-f]{1,8})\s+(Code|Data|Zero)\s+(RO|RW)(?:\s+(.*))?$/i;

function parseRegions(lines: string[]): MemoryRegion[] {
  const regions: MemoryRegion[] = [];
  for (const line of lines) {
    const match = line.match(regionPattern);
    if (!match) continue;
    const attributes = match[3];
    const origin = parseAddress(attributes.match(regionBasePattern)?.[1] ?? "");
    const lengthBytes = parseNumeric(attributes.match(regionSizePattern)?.[1] ?? "");
    if (origin === undefined || lengthBytes === undefined) continue;
    regions.push({ name: match[2], kind: regionKind(match[2]), origin, lengthBytes });
  }
  return regions;
}

function categoryFor(type: string, attribute: string): MapCategory {
  switch (type.toLowerCase()) {
    case "code":
      return "code";
    case "zero":
      return "zero-initialized-data";
    default:
      return attribute.toUpperCase() === "RO" ? "read-only-data" : "read-write-data";
  }
}

interface RowColumns {
  section: string;
  object: string;
}

/** 尾部几列是 "Idx [E] Section Object"：Idx 可能为空，E 列可能是 * 或 E，按位置剔除。 */
function parseRowColumns(rest: string | undefined): RowColumns | undefined {
  if (!rest) return undefined;
  const tokens = rest
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => !/^\d+$/.test(token) && token !== "*" && token.toUpperCase() !== "E");
  if (tokens.length < 2) return undefined;
  return { section: tokens[0], object: tokens[tokens.length - 1] };
}

/** AC6 用 `.text.Reset_Handler`、AC5 用 `i.main`，两种写法都能直接得到符号名。 */
function symbolFromSection(section: string): string | undefined {
  const ac6 = section.match(/^\.(?:text|rodata|data|bss|constdata|arm)\.([A-Za-z_$][\w$]*)$/i);
  if (ac6) {
    // OUTLINED_FUNCTION_n 是编译器拆分出来的伪函数，不当成符号展示
    return /^OUTLINED_FUNCTION_/i.test(ac6[1]) ? undefined : ac6[1];
  }
  const ac5 = section.match(/^i\.([A-Za-z_$][\w$]*)$/);
  return ac5?.[1];
}

export const keilArmclangParser: MapDialectParser = {
  dialect: "keil-armclang",
  detect(lines) {
    const text = lines.join("\n");
    let score = 0;
    if (/load region/i.test(text)) score += 0.3;
    if (/execution region/i.test(text)) score += 0.3;
    if (/ZI-data|RO-data|RW-data|image symbol table/i.test(text)) score += 0.4;
    return Math.min(score, 1);
  },
  parse(context: ParserContext): RawMapOutput {
    const allocations: MapAllocation[] = [];
    const diagnostics = [];
    const regions = parseRegions(context.lines);
    let inMemoryMap = false;
    let currentRegion = "";

    context.lines.forEach((line, index) => {
      if (/memory map of the image/i.test(line)) {
        inMemoryMap = true;
        return;
      }

      const region = line.match(regionPattern);
      if (region) {
        currentRegion = region[2];
        return;
      }

      // 只认 Memory Map 段落里的明细行，避免把 "Image Symbol Table" 等表格算进来。
      if (!inMemoryMap) return;
      const row = line.match(rowPattern);
      if (!row) return;

      const columns = parseRowColumns(row[6]);
      if (!columns) return;

      const size = parseNumeric(row[3]) ?? 0;
      if (size <= 0) return;

      const category = categoryFor(row[4], row[5]);
      const memory = categoryMemory(category, size);
      const objectInfo = archiveAndObject(columns.object);
      const symbol = symbolFromSection(columns.section);

      allocations.push(makeAllocation({
        category,
        module: moduleName(objectInfo.objectFile, objectInfo.archiveFile) || currentRegion || "unknown",
        symbol: symbol ?? `[${columns.section} contribution]`,
        section: columns.section,
        region: currentRegion || undefined,
        sizeBytes: size,
        flashBytes: memory.flashBytes,
        ramBytes: memory.ramBytes,
        address: parseAddress(row[1]),
        loadAddress: row[2] === "-" || /compressed/i.test(row[2]) ? undefined : parseAddress(row[2]),
        objectFile: objectInfo.objectFile,
        archiveFile: objectInfo.archiveFile,
        sourceLine: index + 1,
        rawText: line,
        synthetic: !symbol
      }));
    });

    if (allocations.length === 0) {
      diagnostics.push(diagnostic("未解析到 Keil/ArmClang 的 Memory Map 明细行（Exec Addr / Type / Attr / Section / Object）。", 1, "", "error"));
    }
    return { regions, allocations, diagnostics };
  }
};

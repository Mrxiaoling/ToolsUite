import { archiveAndObject, diagnostic, extractAddressAndSize, isAllocatedSection, makeAllocation } from "./common";
import { categoryMemory, classifySection, moduleName, parseAddress, parseNumeric, regionKind } from "../normalize";
import type { MapAllocation, MapDialectParser, ParserContext, RawMapOutput, MemoryRegion } from "../types";

function parseRegions(lines: string[]): MemoryRegion[] {
  const regions: MemoryRegion[] = [];
  lines.forEach((line) => {
    const match = line.match(/^\s*(FLASH|ROM|RAM|SRAM|DRAM|IRAM|[A-Z][A-Z0-9_-]*MEM)\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+|[\d,]+)/i);
    if (!match) return;
    const origin = parseAddress(match[2]);
    const lengthBytes = parseNumeric(match[3]);
    if (origin !== undefined && lengthBytes !== undefined) regions.push({ name: match[1], kind: regionKind(match[1]), origin, lengthBytes });
  });
  return regions;
}

export const artinchipParser: MapDialectParser = {
  dialect: "artinchip",
  detect(lines) {
    const text = lines.join("\n").toLowerCase();
    if (!/artinchip|artin-chip|d13x|d12x|riscv64-unknown-elf/.test(text)) return 0;
    let score = 0.65;
    if (/memory map|section|symbol/.test(text)) score += 0.2;
    if (/riscv64-unknown-elf/.test(text)) score += 0.15;
    return Math.min(score, 1);
  },
  parse(context: ParserContext): RawMapOutput {
    const allocations: MapAllocation[] = [];
    const diagnostics = [];
    const regions = parseRegions(context.lines);
    let currentSection = "";

    context.lines.forEach((line, index) => {
      const lineNumber = index + 1;
      const section = line.match(/^\s*(\.[A-Za-z0-9_.$-]+)\s+(0x[0-9a-f]+)\s+(0x[0-9a-f]+|[\d,]+)/i);
      if (section) currentSection = section[1];
      const objectInfo = archiveAndObject(line);
      if (!objectInfo.objectFile && !objectInfo.archiveFile) return;
      const parsed = extractAddressAndSize(line);
      if (!currentSection || !isAllocatedSection(currentSection)) return;
      if (!parsed.size || parsed.size <= 0) return;
      const category = classifySection(currentSection, line);
      const memory = categoryMemory(category, parsed.size);
      allocations.push(makeAllocation({
        category,
        module: moduleName(objectInfo.objectFile, objectInfo.archiveFile),
        symbol: `[${currentSection} contribution]`,
        section: currentSection,
        region: currentSection,
        sizeBytes: parsed.size,
        flashBytes: memory.flashBytes,
        ramBytes: memory.ramBytes,
        address: parsed.address,
        sourceLine: lineNumber,
        rawText: line,
        objectFile: objectInfo.objectFile,
        archiveFile: objectInfo.archiveFile,
        synthetic: true
      }));
    });

    if (allocations.length === 0) diagnostics.push(diagnostic("未解析到 ArtInChip 的段、模块或符号记录。", 1, "", "error"));
    return { regions, allocations, diagnostics };
  }
};

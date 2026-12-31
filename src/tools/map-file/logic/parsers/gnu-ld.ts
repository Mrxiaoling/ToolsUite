import { archiveAndObject, diagnostic, isAllocatedSection, isLikelySymbol, isNonAllocatedSection, makeAllocation } from "./common";
import { classifySection, categoryMemory, moduleName, parseAddress, parseNumeric, regionKind } from "../normalize";
import type { MapAllocation, MapDialectParser, ParserContext, RawMapOutput, MemoryRegion } from "../types";

const hexNumber = "(?:0x)?[0-9a-f]+";
const outputSectionPattern = new RegExp(
  `^(\\.[.$A-Za-z_][\\w.$-]*)(?:\\s+(${hexNumber})\\s+(${hexNumber}))?(?:\\s+load address\\s+(${hexNumber}))?\\s*$`,
  "i"
);
const inputContributionPattern = new RegExp(
  `^\\s+(\\.[.$A-Za-z_][\\w.$-]*)\\s+(${hexNumber})\\s+(${hexNumber})\\s+(.+)$`,
  "i"
);
const continuationContributionPattern = new RegExp(
  `^\\s+(${hexNumber})\\s+(${hexNumber})\\s+(.+)$`,
  "i"
);
const inputSectionHeaderPattern = /^\s+(\.[.$A-Za-z_][\w.$-]*)\s*$/i;

type OutputSection = {
  name: string;
  address?: number;
  size: number;
  loadAddress?: number;
  line: number;
  raw: string;
};

/** 单个输出段内的按字节占用位图，用于消除地址重叠（合并字符串段）造成的重复计数。 */
interface SectionCoverage {
  base: number;
  bytes: Uint8Array;
}

/** 超过这个体积就不做重叠检测：异常 map 里可能出现 0xffffffff 这种长度。 */
const MAX_COVERAGE_BYTES = 8 * 1024 * 1024;

function parseRegions(lines: string[]): MemoryRegion[] {
  const regions: MemoryRegion[] = [];
  const start = lines.findIndex((line) => /memory configuration/i.test(line));
  if (start < 0) return regions;
  for (const line of lines.slice(start + 1)) {
    if (/linker script|section/i.test(line)) break;
    const match = line.trim().match(/^(\S+)\s+(0x[0-9a-f]+|[0-9a-f]+)\s+(0x[0-9a-f]+|[\d,]+|[-*]+)(?:\s+.*)?$/i);
    if (!match || match[3] === "*") continue;
    const origin = parseAddress(match[2]);
    const lengthBytes = parseNumeric(match[3]);
    if (origin !== undefined && lengthBytes !== undefined) {
      regions.push({ name: match[1], kind: regionKind(match[1]), origin, lengthBytes });
    }
  }
  return regions;
}

function parseOutputSection(line: string, lineNumber: number): OutputSection | undefined {
  const match = line.match(outputSectionPattern);
  if (!match) return undefined;
  const address = match[2] ? parseAddress(match[2]) : undefined;
  const size = match[3] ? parseNumeric(match[3]) : 0;
  const loadAddress = match[4] ? parseAddress(match[4]) : undefined;
  return { name: match[1], address, size: size ?? 0, loadAddress, line: lineNumber, raw: line };
}

function parseContribution(
  line: string,
  pendingSection: string | undefined
): { section: string; address: number; size: number; rest: string } | undefined {
  const direct = line.match(inputContributionPattern);
  const continuation = line.match(continuationContributionPattern);
  const match = direct ?? continuation;
  if (!match) return undefined;

  const section = direct?.[1] ?? pendingSection;
  const addressToken = direct?.[2] ?? continuation?.[1];
  const sizeToken = direct?.[3] ?? continuation?.[2];
  const rest = direct?.[4] ?? continuation?.[3];
  if (!section || !addressToken || !sizeToken || !rest) return undefined;

  const address = parseAddress(addressToken);
  const size = parseNumeric(sizeToken);
  if (address === undefined || size === undefined) return undefined;
  return { section, address, size, rest };
}

function outputSectionContains(section: OutputSection, address: number): boolean {
  // 输出段没有地址时无法校验，保持信任；有地址就必须落在 [address, address + size) 内，
  // 否则说明这条贡献属于别的段（典型例子：地址 0 附近的调试段）。
  if (section.address === undefined) return true;
  if (section.size <= 0) return false;
  return address >= section.address && address < section.address + section.size;
}

function contributionSymbol(section: string, rest: string): string {
  const symbol = rest.split(/\s+/).find((token) => isLikelySymbol(token) && !/\.(?:o|a|obj|lib)$/i.test(token));
  return symbol || `[${section} contribution]`;
}

export const gnuLdParser: MapDialectParser = {
  dialect: "gnu-ld",
  detect(lines) {
    const text = lines.join("\n");
    let score = 0;
    if (/memory configuration/i.test(text)) score += 0.4;
    if (/linker script and memory map/i.test(text)) score += 0.45;
    if (/^\s*LOAD\s+/m.test(text)) score += 0.1;
    if (/\.text|\.rodata|\.data|\.bss/.test(text)) score += 0.05;
    return Math.min(score, 1);
  },
  parse(context: ParserContext): RawMapOutput {
    const allocations: MapAllocation[] = [];
    const diagnostics = [];
    const regions = parseRegions(context.lines);
    const sectionTotals = new Map<string, OutputSection>();
    let inLinkedMap = false;
    let currentOutput: OutputSection | undefined;
    let currentCoverage: SectionCoverage | undefined;
    let pendingInputSection: string | undefined;
    let overlapBytes = 0;
    let overlapEntries = 0;

    /**
     * GCC 会把 `.rodata.str1.4` 这类可合并段折叠到同一地址，map 里每条贡献仍报"合并前"的大小，
     * 直接求和会比输出段声明的体积大（本项目实测 .rodata 4448 声明 vs 7791 累加）。
     * 这里按字节扣掉已被前面的贡献覆盖过的部分，保证一个字节只算一次。
     */
    const countUniqueBytes = (address: number, size: number): number | undefined => {
      if (!currentCoverage) return size;
      const start = Math.max(address, currentCoverage.base);
      const end = Math.min(address + size, currentCoverage.base + currentCoverage.bytes.length);
      if (end <= start) return undefined;
      let unique = 0;
      for (let cursor = start; cursor < end; cursor += 1) {
        const offset = cursor - currentCoverage.base;
        if (!currentCoverage.bytes[offset]) {
          currentCoverage.bytes[offset] = 1;
          unique += 1;
        }
      }
      if (unique < size) {
        overlapEntries += 1;
        overlapBytes += size - unique;
      }
      return unique > 0 ? unique : undefined;
    };

    context.lines.forEach((line, index) => {
      const lineNumber = index + 1;
      if (/linker script and memory map/i.test(line)) {
        inLinkedMap = true;
        currentOutput = undefined;
        currentCoverage = undefined;
        pendingInputSection = undefined;
        return;
      }
      if (!inLinkedMap) return;
      if (/^\s*cross reference table/i.test(line) || /^\s*output\(/i.test(line)) {
        inLinkedMap = false;
        return;
      }
      if (/^\s*LOAD\s+/i.test(line)) {
        currentOutput = undefined;
        currentCoverage = undefined;
        pendingInputSection = undefined;
        return;
      }

      const outputSection = parseOutputSection(line, lineNumber);
      if (outputSection && !/^\s/.test(line)) {
        // .debug_* / .comment / .ARM.attributes 等非 alloc 段不占 Flash/RAM，直接跳出其作用域。
        currentOutput = isAllocatedSection(outputSection.name) ? outputSection : undefined;
        currentCoverage = currentOutput
          && currentOutput.address !== undefined
          && currentOutput.size > 0
          && currentOutput.size <= MAX_COVERAGE_BYTES
          ? { base: currentOutput.address, bytes: new Uint8Array(currentOutput.size) }
          : undefined;
        pendingInputSection = undefined;
        if (currentOutput && outputSection.size > 0) sectionTotals.set(outputSection.name, outputSection);
        return;
      }
      if (!currentOutput) return;

      const inputHeader = line.match(inputSectionHeaderPattern);
      const contribution = parseContribution(line, pendingInputSection);
      if (contribution) {
        pendingInputSection = undefined;
        if (isNonAllocatedSection(contribution.section)) return;
        const objectInfo = archiveAndObject(contribution.rest);
        if (!objectInfo.objectFile && !objectInfo.archiveFile) return;
        if (contribution.address === 0 || contribution.size <= 0) return;
        if (!outputSectionContains(currentOutput, contribution.address)) return;

        const sizeBytes = countUniqueBytes(contribution.address, contribution.size);
        if (!sizeBytes) return;

        const category = classifySection(contribution.section, currentOutput.name);
        const memory = categoryMemory(category, sizeBytes);
        const symbol = contributionSymbol(contribution.section, contribution.rest);
        allocations.push(makeAllocation({
          category,
          module: moduleName(objectInfo.objectFile, objectInfo.archiveFile),
          symbol,
          section: contribution.section,
          region: currentOutput.name,
          sizeBytes,
          flashBytes: memory.flashBytes,
          ramBytes: memory.ramBytes,
          address: contribution.address,
          loadAddress: currentOutput.loadAddress,
          sourceLine: lineNumber,
          rawText: line,
          objectFile: objectInfo.objectFile,
          archiveFile: objectInfo.archiveFile,
          synthetic: symbol.startsWith("[")
        }));
        return;
      }
      pendingInputSection = inputHeader?.[1];
    });

    if (overlapEntries > 0) {
      diagnostics.push(diagnostic(`已合并 ${overlapEntries} 处地址重叠的贡献（多为 .rodata.str 合并段），少计 ${overlapBytes} 字节重复。`, 1, ""));
    }

    if (allocations.length === 0 && sectionTotals.size > 0) {
      for (const total of sectionTotals.values()) {
        const category = classifySection(total.name);
        const memory = categoryMemory(category, total.size);
        allocations.push(makeAllocation({
          category,
          module: "[section totals]",
          symbol: `[${total.name} total]`,
          section: total.name,
          region: total.name,
          sizeBytes: total.size,
          flashBytes: memory.flashBytes,
          ramBytes: memory.ramBytes,
          address: total.address,
          loadAddress: total.loadAddress,
          sourceLine: total.line,
          rawText: total.raw,
          synthetic: true
        }));
      }
      diagnostics.push(diagnostic("未发现对象/符号贡献，已使用输出段合计生成 Treemap。", 1, ""));
    }
    if (allocations.length === 0) diagnostics.push(diagnostic("未解析到可视化的段或符号记录。", 1, "", "error"));
    return { regions, allocations, diagnostics };
  }
};

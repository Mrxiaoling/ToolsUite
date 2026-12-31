import { parseAddress, parseNumeric } from "../normalize";
import type { MapAllocation, MapCategory, ParseDiagnostic } from "../types";

export function nonEmptyLines(text: string): string[] {
  return text.replace(/^\uFEFF/, "").split(/\r?\n/);
}

export function diagnostic(message: string, line: number, rawText: string, severity: "warning" | "error" = "warning"): ParseDiagnostic {
  return { severity, message, line, rawText };
}

export function extractAddressAndSize(line: string): { address?: number; size?: number } {
  const tokens = line.trim().split(/\s+/);
  const addressIndex = tokens.findIndex((token) => /^(?:0x)?[0-9a-f]{4,16}$/i.test(token));
  if (addressIndex < 0) return {};
  const address = parseAddress(tokens[addressIndex]);
  const size = tokens
    .slice(addressIndex + 1)
    .map((token) => parseNumeric(token))
    .find((value) => value !== undefined);
  return { address, size };
}

export function objectPathFromLine(line: string): string | undefined {
  const match = line.match(/(?:^|\s)([^\s()]+\.(?:o|a|obj|lib|axf|elf))(?:\([^)]*\))?(?:\s|$)/i);
  return match?.[1];
}

export function archiveAndObject(line: string): { archiveFile?: string; objectFile?: string } {
  // Keil 的库后缀是 .l / .lib，GNU 是 .a / .ar，这里一并识别。
  const archive = line.match(/([^\s()]+\.(?:a|ar|lib|l))\(([^)]+)\)/i);
  if (archive) return { archiveFile: archive[1], objectFile: archive[2] };
  const object = objectPathFromLine(line);
  return object ? { objectFile: object } : {};
}

export function makeAllocation(input: {
  category: MapCategory;
  module: string;
  symbol: string;
  section: string;
  sizeBytes: number;
  flashBytes: number;
  ramBytes: number;
  sourceLine: number;
  rawText: string;
  region?: string;
  address?: number;
  loadAddress?: number;
  objectFile?: string;
  archiveFile?: string;
  synthetic?: boolean;
}): MapAllocation {
  const id = [input.category, input.module, input.section, input.symbol, input.address ?? "", input.sourceLine].join("|");
  return { ...input, id, synthetic: input.synthetic ?? false };
}

export function isLikelySymbol(name: string): boolean {
  return /^[A-Za-z_.$?][\w.$?@-]*$/.test(name) && !/^0x[\da-f]+$/i.test(name);
}

// 链接器 map 里这些段不带 SHF_ALLOC，不占 Flash/RAM，必须排除，否则会把体积算大。
// 注意不能用「地址是否为 0」来判断：`.ARM.attributes` / `.comment` 的 VMA 常常是 0x43 之类的非 0 值。
const nonAllocatedSectionPattern =
  /^\.(?:debug|comment|ARM\.attributes|gnu\.attributes|note|stab|gnu_debuglink|symtab|strtab|shstrtab|llvm_addrsig)/i;

export function isNonAllocatedSection(name: string): boolean {
  return nonAllocatedSectionPattern.test(name.trim());
}

export function isAllocatedSection(name: string): boolean {
  return !isNonAllocatedSection(name);
}

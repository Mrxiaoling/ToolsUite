import { buildMapHierarchy, buildRegionHierarchy } from "./hierarchy";
import { artinchipParser } from "./parsers/artinchip";
import { espIdfParser } from "./parsers/esp-idf";
import { gnuLdParser } from "./parsers/gnu-ld";
import { keilArmclangParser } from "./parsers/keil-armclang";
import { nonEmptyLines } from "./parsers/common";
import type { DetectionResult, MapDialect, MapDialectParser, ParseMapOptions, ParseMapResult, ParserContext } from "./types";

const parsers: MapDialectParser[] = [espIdfParser, keilArmclangParser, artinchipParser, gnuLdParser];

export function detectMapDialect(text: string): DetectionResult {
  const lines = nonEmptyLines(text);
  const scored = parsers
    .map((parser) => ({ dialect: parser.dialect, confidence: parser.detect(lines) }))
    .sort((a, b) => b.confidence - a.confidence);
  const best = scored[0] ?? { dialect: "unknown" as MapDialect, confidence: 0 };
  return {
    dialect: best.confidence >= 0.25 ? best.dialect : "unknown",
    confidence: best.confidence,
    alternatives: scored.slice(1, 4)
  };
}

export function parseMapText(text: string, options: ParseMapOptions = {}): ParseMapResult {
  const lines = nonEmptyLines(text);
  const detection = detectMapDialect(text);
  const selected = options.dialect && options.dialect !== "auto" ? options.dialect : detection.dialect;
  const parser = parsers.find((item) => item.dialect === selected);

  if (!parser) {
    const empty = buildMapHierarchy([]);
    return {
      sourceName: options.sourceName,
      dialect: "unknown",
      detection,
      regions: [],
      allocations: [],
      hierarchy: empty,
      regionHierarchy: buildRegionHierarchy([]),
      diagnostics: [{ severity: "error", message: "无法识别 Map 文件格式，请手动选择方言。" }]
    };
  }

  const output = parser.parse({ text, lines } satisfies ParserContext);
  return {
    sourceName: options.sourceName,
    dialect: parser.dialect,
    detection,
    regions: output.regions,
    allocations: output.allocations,
    hierarchy: buildMapHierarchy(output.allocations),
    regionHierarchy: buildRegionHierarchy(output.allocations),
    diagnostics: output.diagnostics
  };
}

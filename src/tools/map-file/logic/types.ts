export type MapDialect = "gnu-ld" | "esp-idf" | "keil-armclang" | "artinchip" | "unknown";
export type MapCategory = "code" | "read-only-data" | "read-write-data" | "zero-initialized-data" | "other";
export type MemoryMetric = "flash" | "ram";

export interface MapAllocation {
  id: string;
  category: MapCategory;
  /** 所属分区：GNU ld 的输出段名（.text/.data…）或 Keil 的执行区名（ER_IROM1…） */
  region?: string;
  module: string;
  symbol: string;
  section: string;
  objectFile?: string;
  archiveFile?: string;
  address?: number;
  loadAddress?: number;
  sizeBytes: number;
  flashBytes: number;
  ramBytes: number;
  synthetic: boolean;
  sourceLine: number;
  rawText?: string;
}

export interface MemoryRegion {
  name: string;
  kind: "flash" | "ram" | "unknown";
  origin?: number;
  lengthBytes?: number;
  usedBytes?: number;
}

export interface CapacityConfig {
  flashBytes?: number;
  ramBytes?: number;
}

export interface MemoryUsage {
  metric: MemoryMetric;
  usedBytes: number;
  capacityBytes?: number;
  percent?: number;
  overCapacity: boolean;
}

export interface MapTreeTotals {
  sizeBytes: number;
  flashBytes: number;
  ramBytes: number;
}

export type MapTreeNodeKind = "root" | "region" | "category" | "module" | "symbol";

export interface MapTreeNode {
  id: string;
  kind: MapTreeNodeKind;
  name: string;
  category?: MapCategory;
  sectionNames: string[];
  entryIds: string[];
  children: MapTreeNode[];
  totals: MapTreeTotals;
}

export interface ParseDiagnostic {
  severity: "warning" | "error";
  message: string;
  line?: number;
  rawText?: string;
}

export interface DetectionAlternative {
  dialect: MapDialect;
  confidence: number;
}

export interface DetectionResult {
  dialect: MapDialect;
  confidence: number;
  alternatives: DetectionAlternative[];
}

export interface ParsedMapDocument {
  sourceName?: string;
  dialect: MapDialect;
  detection: DetectionResult;
  regions: MemoryRegion[];
  allocations: MapAllocation[];
  /** 分类 → 模块 → 符号 */
  hierarchy: MapTreeNode;
  /** 分区（GNU ld 的输出段 / Keil 的执行区）→ 模块 → 符号 */
  regionHierarchy: MapTreeNode;
  diagnostics: ParseDiagnostic[];
}

export interface ParseMapOptions {
  dialect?: MapDialect | "auto";
  sourceName?: string;
}

export interface ParseMapResult extends ParsedMapDocument {}

export interface RawMapOutput {
  regions: MemoryRegion[];
  allocations: MapAllocation[];
  diagnostics: ParseDiagnostic[];
}

export interface ParserContext {
  text: string;
  lines: string[];
}

export interface MapDialectParser {
  dialect: MapDialect;
  detect(lines: string[]): number;
  parse(context: ParserContext): RawMapOutput;
}

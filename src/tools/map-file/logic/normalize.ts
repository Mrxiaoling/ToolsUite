import type { MapCategory } from "./types";

export function parseNumeric(value: string): number | undefined {
  const normalized = value.trim().replace(/,/g, "");
  if (!normalized) return undefined;

  const suffix = normalized.match(/^([-+]?\d+(?:\.\d+)?)\s*(K|KB|M|MB|B)?$/i);
  if (suffix) {
    const base = Number(suffix[1]);
    if (!Number.isFinite(base)) return undefined;
    const unit = suffix[2]?.toUpperCase();
    const multiplier = unit === "M" || unit === "MB" ? 1024 * 1024 : unit === "K" || unit === "KB" ? 1024 : 1;
    return base * multiplier;
  }

  if (/^0x[0-9a-f]+$/i.test(normalized)) {
    const number = Number.parseInt(normalized, 16);
    return Number.isSafeInteger(number) ? number : undefined;
  }

  const number = Number(normalized);
  return Number.isFinite(number) && number >= 0 ? number : undefined;
}

export function parseAddress(value: string): number | undefined {
  const match = value.trim().match(/^(?:0x)?[0-9a-f]+$/i);
  if (!match) return undefined;
  const number = Number.parseInt(match[0].replace(/^0x/i, ""), 16);
  return Number.isSafeInteger(number) ? number : undefined;
}

export function normalizePath(value: string | undefined): string {
  if (!value) return "unknown";
  return value.trim().replace(/\\/g, "/").replace(/^\.\//, "");
}

/**
 * 模块展示名，与 Map-View 一致：库成员写成 `[libc_nano.a] libc_a-exit.o`，
 * 普通目标文件只写文件名。库名/文件名都只保留最后一段路径。
 */
export function moduleName(objectFile?: string, archiveFile?: string): string {
  const source = normalizePath(objectFile || archiveFile);
  const archive = archiveFile ? normalizePath(archiveFile).split("/").pop() : undefined;
  const object = objectFile ? normalizePath(objectFile).split("/").pop() : undefined;
  if (archive && object) return `[${archive}] ${object}`;
  return object || archive || source;
}

// 段族匹配：锚定段名前缀并要求边界，避免 `.data` 命中 `.datalog`、
// `.text.send_data_processing` 因为函数名里的 `data` 被误判成 RW Data。
// 优先级 ZI → RO → RW → Code，保证 `.rodata.data` 归 RO。
const sectionFamilyRules: Array<{ category: MapCategory; pattern: RegExp }> = [
  {
    category: "zero-initialized-data",
    pattern: /^\.?(?:bss|sbss|zbss|noinit|uninit|common|zero|zi)(?:[._-]|$)/
  },
  {
    category: "read-only-data",
    pattern: /^\.?(?:rodata|srodata|ro[-_]?data|const|literal)(?:[._-]|$)/
  },
  {
    category: "read-write-data",
    pattern: /^\.?(?:data|sdata|rw[-_]?data|dram[0-9]*|ccmram|sdram)(?:[._-]|$)/
  },
  {
    category: "code",
    // isr_vector 是中断向量表，参照 Map-View 的归类也放在 Code 里
    pattern: /^\.?(?:isr[_-]?vector|vectors?|text|code|init|fini|iram[0-9]*|itcm|exec|executable|glue[0-9]*)(?:[._-]|$)/
  }
];

function classifyName(name: string): MapCategory | undefined {
  const lower = name.trim().toLowerCase();
  if (!lower) return undefined;
  // 先整体匹配，再逐级去掉外层前缀重试，覆盖 `.flash.text`、`.iram0.text` 这类嵌套命名。
  const candidates = [lower];
  const parts = lower.split(".");
  for (let index = 1; index < parts.length; index += 1) {
    const candidate = parts.slice(index).join(".");
    if (candidate) candidates.push(candidate);
  }

  for (const candidate of candidates) {
    for (const rule of sectionFamilyRules) {
      if (rule.pattern.test(candidate)) return rule.category;
    }
  }
  return undefined;
}

export function classifySection(section: string, hint = ""): MapCategory {
  // 先看输入段名，识别不出来才回退到所属输出段名，避免输出段名污染输入段分类。
  return classifyName(section) ?? (hint ? classifyName(hint) : undefined) ?? "other";
}

export function categoryMemory(category: MapCategory, sizeBytes: number, loadSizeBytes = sizeBytes) {
  switch (category) {
    case "zero-initialized-data":
      return { sizeBytes, flashBytes: 0, ramBytes: sizeBytes };
    case "read-write-data":
      return { sizeBytes, flashBytes: loadSizeBytes, ramBytes: sizeBytes };
    case "other":
      return { sizeBytes, flashBytes: loadSizeBytes, ramBytes: 0 };
    default:
      return { sizeBytes, flashBytes: loadSizeBytes, ramBytes: 0 };
  }
}

export function regionKind(name: string): "flash" | "ram" | "unknown" {
  const lower = name.toLowerCase();
  if (/flash|rom|irom|code|qspi|xip/.test(lower)) return "flash";
  if (/ram|sram|dram|iram|sdata|rw|zi/.test(lower)) return "ram";
  return "unknown";
}

import type { MemoryRegion } from "./types";

/**
 * 用 map 里声明的 region 反推容量：同类 region 取最大的一块。
 * 之所以不求和：STM32/ESP 常见多块小 region（CCM RAM、DROM/IROM），
 * 求和会把占用率摊薄，反而不如最大那块接近"用户心里的容量"。
 */
export function largestRegionBytes(regions: MemoryRegion[], kind: "flash" | "ram"): number | undefined {
  const sizes = regions
    .filter((region) => region.kind === kind && (region.lengthBytes ?? 0) > 0)
    .map((region) => region.lengthBytes as number);
  return sizes.length > 0 ? Math.max(...sizes) : undefined;
}

/** 输出成可以直接回填到输入框的形式：`896KB` / `1MB` / `1234`（不是 1024 整数倍时用字节）。 */
export function formatCapacity(bytes: number): string {
  if (bytes >= 1024 * 1024 && bytes % (1024 * 1024) === 0) return `${bytes / (1024 * 1024)}MB`;
  if (bytes >= 1024 && bytes % 1024 === 0) return `${bytes / 1024}KB`;
  return String(bytes);
}

export interface Capacities {
  flash?: string;
  ram?: string;
}

export function inferCapacities(regions: MemoryRegion[]): Capacities {
  const flash = largestRegionBytes(regions, "flash");
  const ram = largestRegionBytes(regions, "ram");
  return {
    flash: flash === undefined ? undefined : formatCapacity(flash),
    ram: ram === undefined ? undefined : formatCapacity(ram)
  };
}

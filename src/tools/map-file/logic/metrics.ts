import type { CapacityConfig, MapAllocation, MapCategory, MemoryMetric, MemoryUsage } from "./types";

export function calculateMemoryUsage(entries: MapAllocation[], capacities: CapacityConfig = {}) {
  const flashUsed = entries.reduce((sum, entry) => sum + entry.flashBytes, 0);
  const ramUsed = entries.reduce((sum, entry) => sum + entry.ramBytes, 0);
  return {
    flash: usage("flash", flashUsed, capacities.flashBytes),
    ram: usage("ram", ramUsed, capacities.ramBytes)
  };
}

function usage(metric: MemoryMetric, usedBytes: number, capacityBytes?: number): MemoryUsage {
  const percent = capacityBytes && capacityBytes > 0 ? (usedBytes / capacityBytes) * 100 : undefined;
  return { metric, usedBytes, capacityBytes, percent, overCapacity: percent !== undefined && percent > 100 };
}

export function categoryTotals(entries: MapAllocation[]) {
  const totals = new Map<MapCategory, { sizeBytes: number; flashBytes: number; ramBytes: number }>();
  for (const entry of entries) {
    const current = totals.get(entry.category) ?? { sizeBytes: 0, flashBytes: 0, ramBytes: 0 };
    current.sizeBytes += entry.sizeBytes;
    current.flashBytes += entry.flashBytes;
    current.ramBytes += entry.ramBytes;
    totals.set(entry.category, current);
  }
  return totals;
}

export function formatBytes(value: number | undefined): string {
  if (value === undefined) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(2)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

export function parseCapacityInput(value: string): number | undefined {
  const normalized = value.trim().replace(/,/g, "");
  if (!normalized) return undefined;
  const match = normalized.match(/^(0x[0-9a-f]+|\d+(?:\.\d+)?)\s*(b|kb|k|mb|m)?$/i);
  if (!match) return undefined;
  const base = match[1].toLowerCase().startsWith("0x") ? Number.parseInt(match[1], 16) : Number(match[1]);
  const unit = match[2]?.toLowerCase();
  const multiplier = unit === "m" || unit === "mb" ? 1024 * 1024 : unit === "k" || unit === "kb" ? 1024 : 1;
  const result = base * multiplier;
  return Number.isFinite(result) && result >= 0 ? result : undefined;
}

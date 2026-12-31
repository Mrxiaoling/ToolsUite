import type { MapAllocation, ParsedMapDocument } from "./types";

export function serializeMapJson(document: ParsedMapDocument): string {
  return JSON.stringify({
    sourceName: document.sourceName,
    dialect: document.dialect,
    detection: document.detection,
    regions: document.regions,
    allocations: document.allocations,
    diagnostics: document.diagnostics
  }, null, 2);
}

export function serializeMapCsv(entries: MapAllocation[]): string {
  const headers = ["category", "region", "module", "symbol", "section", "objectFile", "archiveFile", "address", "loadAddress", "sizeBytes", "flashBytes", "ramBytes", "sourceLine", "synthetic"];
  const escape = (value: unknown) => {
    const text = value === undefined ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [
    headers.join(","),
    ...entries.map((entry) => [
      entry.category, entry.region, entry.module, entry.symbol, entry.section, entry.objectFile, entry.archiveFile,
      entry.address === undefined ? "" : `0x${entry.address.toString(16).toUpperCase()}`,
      entry.loadAddress === undefined ? "" : `0x${entry.loadAddress.toString(16).toUpperCase()}`,
      entry.sizeBytes, entry.flashBytes, entry.ramBytes, entry.sourceLine, entry.synthetic
    ].map(escape).join(","))
  ].join("\n");
}

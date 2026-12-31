import { describe, expect, it } from "vitest";
import type { MemoryRegion } from "./types";
import { formatCapacity, inferCapacities, largestRegionBytes } from "./map-capacity";

const regions: MemoryRegion[] = [
  { name: "FLASH", kind: "flash", origin: 0x08000000, lengthBytes: 0x000e0000 },
  { name: "RAM", kind: "ram", origin: 0x20000000, lengthBytes: 0x00020000 },
  { name: "CCMRAM", kind: "ram", origin: 0x10000000, lengthBytes: 0x00010000 },
  { name: "UNKNOWN", kind: "unknown", origin: 0, lengthBytes: 0x1000 },
  { name: "EMPTY", kind: "flash", origin: 0x90000000, lengthBytes: 0 }
];

describe("capacity inference", () => {
  it("takes the largest region per kind instead of summing", () => {
    expect(largestRegionBytes(regions, "flash")).toBe(0x000e0000);
    expect(largestRegionBytes(regions, "ram")).toBe(0x00020000);
  });

  it("returns undefined when a kind has no usable region", () => {
    expect(largestRegionBytes([{ name: "X", kind: "flash", lengthBytes: 0 }], "flash")).toBeUndefined();
    expect(inferCapacities([])).toEqual({ flash: undefined, ram: undefined });
  });

  it("formats capacities as editable input text", () => {
    expect(formatCapacity(0x000e0000)).toBe("896KB");
    expect(formatCapacity(0x00100000)).toBe("1MB");
    expect(formatCapacity(0x00020000)).toBe("128KB");
    expect(formatCapacity(1000)).toBe("1000");
    expect(formatCapacity(1536)).toBe("1536");
  });

  it("infers both capacities from one pass", () => {
    expect(inferCapacities(regions)).toEqual({ flash: "896KB", ram: "128KB" });
  });
});

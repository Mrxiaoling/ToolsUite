import { describe, expect, it } from "vitest";
import { computeExportSize, parseViewBoxAttribute } from "./treemap-export";

describe("treemap export helpers", () => {
  it("parses viewBox written with spaces or commas", () => {
    expect(parseViewBoxAttribute("0 0 720 520")).toEqual({ width: 720, height: 520 });
    expect(parseViewBoxAttribute("0,0,320,360")).toEqual({ width: 320, height: 360 });
    expect(parseViewBoxAttribute("  0 0 1440 1040 ")).toEqual({ width: 1440, height: 1040 });
  });

  it("rejects malformed viewBox instead of producing a zero-size image", () => {
    expect(parseViewBoxAttribute(null)).toBeNull();
    expect(parseViewBoxAttribute("")).toBeNull();
    expect(parseViewBoxAttribute("0 0 720")).toBeNull();
    expect(parseViewBoxAttribute("0 0 0 520")).toBeNull();
    expect(parseViewBoxAttribute("0 0 NaN 520")).toBeNull();
  });

  it("scales the export size and never returns zero", () => {
    expect(computeExportSize({ width: 720, height: 520 }, 2)).toEqual({ width: 1440, height: 1040 });
    expect(computeExportSize({ width: 720, height: 520 }, 0)).toEqual({ width: 720, height: 520 });
    expect(computeExportSize({ width: 1, height: 1 }, 0.1)).toEqual({ width: 1, height: 1 });
  });
});

import { describe, expect, it } from "vitest";
import {
  computeBcc,
  computeLrc,
  formatAppendedHexFrame,
  formatChecksumHex0x,
  formatChecksumResult,
  parseChecksumInput,
} from "./index";

describe("bcc-tool", () => {
  it("parses spaced hex input", () => {
    const result = parseChecksumInput("31 32 33 34", "hex");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([0x31, 0x32, 0x33, 0x34]);
  });

  it("parses continuous hex input", () => {
    const result = parseChecksumInput("31323334", "hex");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([0x31, 0x32, 0x33, 0x34]);
  });

  it("rejects odd-length or invalid hex input", () => {
    expect(parseChecksumInput("313", "hex").ok).toBe(false);
    expect(parseChecksumInput("31 ZZ", "hex").ok).toBe(false);
  });

  it("parses ascii input and rejects non-ascii characters", () => {
    const result = parseChecksumInput("1234", "ascii");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([49, 50, 51, 52]);
    expect(parseChecksumInput("中文", "ascii").ok).toBe(false);
  });

  it("computes bcc algorithms", () => {
    const bytes = new Uint8Array([0x31, 0x32, 0x33, 0x34]);
    expect(computeBcc(bytes, "xor")).toBe(0x04);
    expect(computeBcc(bytes, "sum")).toBe(0xca);
    expect(computeBcc(bytes, "sumInvert")).toBe(0x35);
  });

  it("computes lrc algorithms", () => {
    const bytes = new Uint8Array([0x31, 0x32, 0x33, 0x34]);
    expect(computeLrc(bytes, "twosComplement")).toBe(0x36);
    expect(computeLrc(bytes, "xor")).toBe(0x04);
    expect(computeLrc(bytes, "sumInvert")).toBe(0x35);
  });

  it("formats checksum outputs", () => {
    expect(formatChecksumResult(10)).toEqual({
      hex: "0A",
      dec: "10",
      oct: "12",
      bin: "00001010",
    });
    expect(formatChecksumHex0x(10)).toBe("0x0A");
  });

  it("formats appended hex frame preview", () => {
    const bytes = new Uint8Array([0x31, 0x32, 0x33, 0x34]);
    expect(formatAppendedHexFrame(bytes, 0x04)).toEqual({
      payloadHex: "31 32 33 34",
      checksumHex: "04",
      fullHexSpaced: "31 32 33 34 04",
      fullHexCompact: "3132333404",
    });
  });
});

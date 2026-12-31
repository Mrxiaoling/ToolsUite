import { describe, expect, it } from "vitest";
import {
  computeAndFormatCrc,
  createCrcParametersFromHex,
  findCrcPreset,
  formatHexBytesSpaced,
  parseCrcInput,
  polynomialToFormula,
} from "./index";

describe("crc-tool", () => {
  it("parses hex input with separators", () => {
    const result = parseCrcInput("0x31 0x32, 33 34", "hex");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([0x31, 0x32, 0x33, 0x34]);
  });

  it("parses utf-8 string input", () => {
    const result = parseCrcInput("OpenAI", "string");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([79, 112, 101, 110, 65, 73]);
  });

  it("parses base64 input", () => {
    const result = parseCrcInput("MTIzNDU2Nzg5", "base64");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([49, 50, 51, 52, 53, 54, 55, 56, 57]);
  });

  it("builds formula from polynomial", () => {
    expect(polynomialToFormula(16, 0x1021n)).toBe("x16+x12+x5+1");
  });

  it("validates custom parameter fields", () => {
    const result = createCrcParametersFromHex(16, "1021", "FFFF", "FFFF", true, true);
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      width: 16,
      poly: 0x1021n,
      init: 0xffffn,
      xorOut: 0xffffn,
      refin: true,
      refout: true,
    });
  });

  it("computes CRC-16/X25 for 123456789", () => {
    const preset = findCrcPreset("crc-16/x25");
    expect(preset).toBeDefined();

    const bytes = parseCrcInput("123456789", "string").data ?? new Uint8Array();
    const result = computeAndFormatCrc(bytes, preset!);

    expect(result.hex).toBe("906E");
    expect(result.hexSwapped).toBe("6E90");
    expect(result.dec).toBe("36974");
    expect(result.bin).toBe("1001000001101110");
    expect(result.base64).toBe("kG4=");
  });

  it("computes CRC-16/MODBUS for 123456789", () => {
    const preset = findCrcPreset("crc-16/modbus");
    expect(preset).toBeDefined();

    const bytes = parseCrcInput("123456789", "string").data ?? new Uint8Array();
    const result = computeAndFormatCrc(bytes, preset!);

    expect(result.hex).toBe("4B37");
    expect(result.hexSwapped).toBe("374B");
  });

  it("computes CRC-16/CCITT-FALSE for 123456789", () => {
    const preset = findCrcPreset("crc-16/ccitt-false");
    expect(preset).toBeDefined();

    const bytes = parseCrcInput("123456789", "string").data ?? new Uint8Array();
    const result = computeAndFormatCrc(bytes, preset!);

    expect(result.hex).toBe("29B1");
  });

  it("computes CRC-8/MAXIM-DOW for 123456789", () => {
    const preset = findCrcPreset("crc-8/maxim-dow");
    expect(preset).toBeDefined();

    const bytes = parseCrcInput("123456789", "string").data ?? new Uint8Array();
    const result = computeAndFormatCrc(bytes, preset!);

    expect(result.hex).toBe("A1");
    expect(result.hexSwapped).toBe("A1");
    expect(result.base64).toBe("oQ==");
  });

  it("computes CRC-32 standard presets for 123456789", () => {
    const bytes = parseCrcInput("123456789", "string").data ?? new Uint8Array();

    const crc32 = findCrcPreset("crc-32");
    expect(crc32).toBeDefined();
    const crc32Res = computeAndFormatCrc(bytes, crc32!);
    expect(crc32Res.hex).toBe("CBF43926");
    expect(crc32Res.hexSwapped).toBe("2639F4CB");
    expect(formatHexBytesSpaced(crc32Res.hexSwapped)).toBe("26 39 F4 CB");

    const mpeg2 = findCrcPreset("crc-32/mpeg-2");
    expect(mpeg2).toBeDefined();
    expect(computeAndFormatCrc(bytes, mpeg2!).hex).toBe("0376E6E7");

    const crc32c = findCrcPreset("crc-32c");
    expect(crc32c).toBeDefined();
    expect(computeAndFormatCrc(bytes, crc32c!).hex).toBe("E3069283");
  });
});

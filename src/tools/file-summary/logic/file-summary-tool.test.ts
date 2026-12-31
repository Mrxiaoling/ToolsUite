import { describe, expect, it } from "vitest";
import {
  computeSummaryFromBinary,
  computeSummaryFromInput,
  normalizeSummaryAlgorithm,
  parseSummaryInput,
  readBinaryInput,
  summaryAlgorithms,
  verifyExpectedDigest,
} from "./index";

describe("file-summary-tool", () => {
  it("exposes the supported algorithms", () => {
    expect(summaryAlgorithms.map((item) => item.id)).toEqual(["md5", "sha-1", "sha-256", "crc-32"]);
  });

  it("normalizes algorithm aliases", () => {
    expect(normalizeSummaryAlgorithm("SHA1")).toBe("sha-1");
    expect(normalizeSummaryAlgorithm("sha-256")).toBe("sha-256");
    expect(normalizeSummaryAlgorithm("crc32")).toBe("crc-32");
    expect(normalizeSummaryAlgorithm("unknown")).toBeUndefined();
  });

  it("parses hex input with common separators", () => {
    const result = parseSummaryInput("0x31 0x32, 33 34", "hex");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([0x31, 0x32, 0x33, 0x34]);
  });

  it("parses base64 input", () => {
    const result = parseSummaryInput("MTIzNDU2Nzg5", "base64");
    expect(result.ok).toBe(true);
    expect(Array.from(result.data ?? [])).toEqual([49, 50, 51, 52, 53, 54, 55, 56, 57]);
  });

  it("rejects invalid input content", () => {
    expect(parseSummaryInput("", "string").ok).toBe(false);
    expect(parseSummaryInput("313", "hex").ok).toBe(false);
    expect(parseSummaryInput("31 GG", "hex").ok).toBe(false);
    expect(parseSummaryInput("%%%=", "base64").ok).toBe(false);
  });

  it("reads binary input from array buffers and blobs", async () => {
    const arrayBufferResult = await readBinaryInput(new Uint8Array([0x31, 0x32]).buffer);
    expect(arrayBufferResult.ok).toBe(true);
    expect(Array.from(arrayBufferResult.data ?? [])).toEqual([0x31, 0x32]);

    const blobResult = await readBinaryInput(new Blob([new Uint8Array([0x33, 0x34])]));
    expect(blobResult.ok).toBe(true);
    expect(Array.from(blobResult.data ?? [])).toEqual([0x33, 0x34]);
  });

  it("computes MD5 for utf-8 string input", async () => {
    const result = await computeSummaryFromInput("123456789", "string", "md5");
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      algorithm: "md5",
      hex: "25F9E794323B453885F5181F1B624D0B",
      base64: "JfnnlDI7RTiF9RgfG2JNCw==",
      byteLength: 16,
      bitLength: 128,
    });
  });

  it("computes SHA-1 for utf-8 string input", async () => {
    const result = await computeSummaryFromInput("123456789", "string", "sha-1");
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      algorithm: "sha-1",
      hex: "F7C3BC1D808E04732ADF679965CCC34CA7AE3441",
      byteLength: 20,
      bitLength: 160,
    });
  });

  it("computes SHA-256 for base64-decoded input", async () => {
    const result = await computeSummaryFromInput("MTIzNDU2Nzg5", "base64", "sha-256");
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      algorithm: "sha-256",
      hex: "15E2B0D3C33891EBB0F1EF609EC419420C20E320CE94C65FBC8C3312448EB225",
      byteLength: 32,
      bitLength: 256,
    });
  });

  it("computes CRC-32 for binary file-like input", async () => {
    const result = await computeSummaryFromBinary(new Blob(["123456789"]), "crc-32");
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      algorithm: "crc-32",
      hex: "CBF43926",
      base64: "y/Q5Jg==",
      byteLength: 4,
      bitLength: 32,
    });
  });

  it("verifies expected digest against computed results", async () => {
    const md5 = (await computeSummaryFromInput("123456789", "string", "md5")).data!;
    const crc32 = (await computeSummaryFromInput("123456789", "string", "crc-32")).data!;
    const list = [md5, crc32];

    expect(verifyExpectedDigest("", list)).toEqual({ status: "idle", matchedAlgorithms: [] });
    expect(verifyExpectedDigest("0x cb f4 39 26", list)).toEqual({
      status: "match",
      matchedAlgorithms: ["crc-32"],
      matchedFormat: "hex",
    });
    expect(verifyExpectedDigest("25f9e794323b453885f5181f1b624d0b", list)).toEqual({
      status: "match",
      matchedAlgorithms: ["md5"],
      matchedFormat: "hex",
    });
    expect(verifyExpectedDigest("JfnnlDI7RTiF9RgfG2JNCw==", list)).toEqual({
      status: "match",
      matchedAlgorithms: ["md5"],
      matchedFormat: "base64",
    });
    expect(verifyExpectedDigest("DEADBEEF", list)).toEqual({
      status: "mismatch",
      matchedAlgorithms: [],
    });
  });
});

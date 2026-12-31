import type {
  BccAlgorithm,
  ChecksumInputMode,
  FormattedChecksumResult,
  LrcAlgorithm,
  Result,
} from "./types";

export function parseChecksumInput(input: string, mode: ChecksumInputMode): Result<Uint8Array> {
  if (!input.trim()) {
    return { ok: false, error: "请输入待校验数据" };
  }

  if (mode === "ascii") {
    const bytes = new Uint8Array(input.length);
    for (let index = 0; index < input.length; index += 1) {
      const code = input.charCodeAt(index);
      if (code > 0x7f) {
        return { ok: false, error: "ASCII 模式仅支持 0x00 到 0x7F 的字符" };
      }
      bytes[index] = code;
    }
    return { ok: true, data: bytes };
  }

  const normalized = input.replace(/\s+/g, "");
  if (!normalized) {
    return { ok: false, error: "请输入待校验数据" };
  }
  if (!/^[0-9a-fA-F]+$/.test(normalized)) {
    return { ok: false, error: "Hex 模式仅支持十六进制字符和空白分隔" };
  }
  if (normalized.length % 2 !== 0) {
    return { ok: false, error: "Hex 数据长度必须为偶数" };
  }

  const bytes = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < normalized.length; index += 2) {
    bytes[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
  }

  return { ok: true, data: bytes };
}

function sumBytes(bytes: Uint8Array): number {
  return bytes.reduce((total, byte) => (total + byte) & 0xff, 0);
}

export function computeBcc(bytes: Uint8Array, algorithm: BccAlgorithm): number {
  switch (algorithm) {
    case "xor":
      return bytes.reduce((total, byte) => total ^ byte, 0);
    case "sum":
      return sumBytes(bytes);
    case "sumInvert":
      return (~sumBytes(bytes)) & 0xff;
  }
}

export function computeLrc(bytes: Uint8Array, algorithm: LrcAlgorithm): number {
  switch (algorithm) {
    case "twosComplement":
      return ((~sumBytes(bytes) + 1) & 0xff) >>> 0;
    case "xor":
      return bytes.reduce((total, byte) => total ^ byte, 0);
    case "sumInvert":
      return (~sumBytes(bytes)) & 0xff;
  }
}

export function formatChecksumResult(value: number): FormattedChecksumResult {
  const normalized = value & 0xff;
  return {
    hex: normalized.toString(16).toUpperCase().padStart(2, "0"),
    dec: normalized.toString(10),
    oct: normalized.toString(8),
    bin: normalized.toString(2).padStart(8, "0"),
  };
}

export function formatChecksumHex0x(value: number): string {
  const normalized = value & 0xff;
  return `0x${normalized.toString(16).toUpperCase().padStart(2, "0")}`;
}

export function formatAppendedHexFrame(bytes: Uint8Array, checksum: number): {
  payloadHex: string;
  checksumHex: string;
  fullHexSpaced: string;
  fullHexCompact: string;
} {
  const payloadParts = Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0"));
  const checksumHex = (checksum & 0xff).toString(16).toUpperCase().padStart(2, "0");
  const payloadHex = payloadParts.join(" ");
  const fullHexSpaced = payloadParts.length > 0 ? `${payloadHex} ${checksumHex}` : checksumHex;
  const fullHexCompact = `${payloadParts.join("")}${checksumHex}`;
  return {
    payloadHex,
    checksumHex,
    fullHexSpaced,
    fullHexCompact,
  };
}

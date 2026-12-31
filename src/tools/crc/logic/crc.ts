import type {
  CrcComputeResult,
  CrcInputMode,
  CrcParameters,
  CrcPreset,
  CrcPresetGroup,
  Result,
} from "./types";

const utf8Encoder = new TextEncoder();

function getNodeBuffer() {
  return (
    globalThis as {
      Buffer?: {
        from(
          input: string | Uint8Array,
          encoding?: string,
        ): {
          values(): IterableIterator<number>;
          toString(encoding?: string): string;
        };
      };
    }
  ).Buffer;
}

function getWidthMask(width: number): bigint {
  return (1n << BigInt(width)) - 1n;
}

function formatHexValue(value: bigint, width: number): string {
  return value.toString(16).toUpperCase().padStart(Math.max(2, Math.ceil(width / 4)), "0");
}

function reflectBits(value: bigint, width: number): bigint {
  let reflected = 0n;
  for (let index = 0; index < width; index += 1) {
    if (((value >> BigInt(index)) & 1n) === 1n) {
      reflected |= 1n << BigInt(width - index - 1);
    }
  }
  return reflected;
}

function encodeBase64(bytes: Uint8Array): Result<string> {
  try {
    let binary = "";
    const chunkSize = 8192;
    for (let index = 0; index < bytes.length; index += chunkSize) {
      binary += String.fromCharCode(...bytes.slice(index, index + chunkSize));
    }

    if (typeof btoa === "function") {
      return { ok: true, data: btoa(binary) };
    }

    const nodeBuffer = getNodeBuffer();
    if (nodeBuffer) {
      return { ok: true, data: nodeBuffer.from(bytes).toString("base64") };
    }
  } catch {
    return { ok: false, error: "当前环境不支持 Base64 编码" };
  }

  return { ok: false, error: "当前环境不支持 Base64 编码" };
}

function decodeBase64(input: string): Result<Uint8Array> {
  const normalized = input.replace(/\s+/g, "");
  if (!normalized) {
    return { ok: false, error: "请输入待校验内容" };
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    return { ok: false, error: "Base64 输入不符合规范" };
  }

  try {
    if (typeof atob === "function") {
      const binary = atob(normalized);
      return { ok: true, data: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
    }

    const nodeBuffer = getNodeBuffer();
    if (nodeBuffer) {
      return { ok: true, data: Uint8Array.from(nodeBuffer.from(normalized, "base64").values()) };
    }
  } catch {
    return { ok: false, error: "Base64 输入不符合规范" };
  }

  return { ok: false, error: "当前环境不支持 Base64 解码" };
}

export function polynomialToFormula(width: number, poly: bigint): string {
  const terms = [`x${width}`];

  for (let index = width - 1; index >= 0; index -= 1) {
    if (((poly >> BigInt(index)) & 1n) === 0n) {
      continue;
    }

    if (index === 0) {
      terms.push("1");
    } else if (index === 1) {
      terms.push("x");
    } else {
      terms.push(`x${index}`);
    }
  }

  return terms.join("+");
}

function createPreset(
  id: string,
  label: string,
  group: CrcPresetGroup,
  params: CrcParameters,
): CrcPreset {
  return {
    ...params,
    id,
    label,
    group,
    polyHex: formatHexValue(params.poly, params.width),
    initHex: formatHexValue(params.init, params.width),
    xorOutHex: formatHexValue(params.xorOut, params.width),
    formula: polynomialToFormula(params.width, params.poly),
  };
}

export const crcPresets: CrcPreset[] = [
  createPreset("crc-8", "CRC-8", "CRC8", {
    width: 8,
    poly: 0x07n,
    init: 0x00n,
    xorOut: 0x00n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-8/autosar", "CRC-8/AUTOSAR", "CRC8", {
    width: 8,
    poly: 0x2fn,
    init: 0xffn,
    xorOut: 0xffn,
    refin: false,
    refout: false,
  }),
  createPreset("crc-8/cdma2000", "CRC-8/CDMA2000", "CRC8", {
    width: 8,
    poly: 0x9bn,
    init: 0xffn,
    xorOut: 0x00n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-8/darc", "CRC-8/DARC", "CRC8", {
    width: 8,
    poly: 0x39n,
    init: 0x00n,
    xorOut: 0x00n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-8/dvb-s2", "CRC-8/DVB-S2", "CRC8", {
    width: 8,
    poly: 0xd5n,
    init: 0x00n,
    xorOut: 0x00n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-8/ebu", "CRC-8/EBU", "CRC8", {
    width: 8,
    poly: 0x1dn,
    init: 0xffn,
    xorOut: 0x00n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-8/i-code", "CRC-8/I-CODE", "CRC8", {
    width: 8,
    poly: 0x1dn,
    init: 0xfdn,
    xorOut: 0x00n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-8/itu", "CRC-8/ITU", "CRC8", {
    width: 8,
    poly: 0x07n,
    init: 0x00n,
    xorOut: 0x55n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-8/maxim-dow", "CRC-8/MAXIM-DOW", "CRC8", {
    width: 8,
    poly: 0x31n,
    init: 0x00n,
    xorOut: 0x00n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-8/rohc", "CRC-8/ROHC", "CRC8", {
    width: 8,
    poly: 0x07n,
    init: 0xffn,
    xorOut: 0x00n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-8/sae-j1850", "CRC-8/SAE-J1850", "CRC8", {
    width: 8,
    poly: 0x1dn,
    init: 0xffn,
    xorOut: 0xffn,
    refin: false,
    refout: false,
  }),
  createPreset("crc-8/wcdma", "CRC-8/WCDMA", "CRC8", {
    width: 8,
    poly: 0x9bn,
    init: 0x00n,
    xorOut: 0x00n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/arc", "CRC-16/ARC", "CRC16", {
    width: 16,
    poly: 0x8005n,
    init: 0x0000n,
    xorOut: 0x0000n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/aug-ccitt", "CRC-16/AUG-CCITT", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0x1d0fn,
    xorOut: 0x0000n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/ccitt-false", "CRC-16/CCITT-FALSE", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0xffffn,
    xorOut: 0x0000n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/cms", "CRC-16/CMS", "CRC16", {
    width: 16,
    poly: 0x8005n,
    init: 0xffffn,
    xorOut: 0x0000n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/dect-r", "CRC-16/DECT-R", "CRC16", {
    width: 16,
    poly: 0x0589n,
    init: 0x0000n,
    xorOut: 0x0001n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/dect-x", "CRC-16/DECT-X", "CRC16", {
    width: 16,
    poly: 0x0589n,
    init: 0x0000n,
    xorOut: 0x0000n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/dnp", "CRC-16/DNP", "CRC16", {
    width: 16,
    poly: 0x3d65n,
    init: 0x0000n,
    xorOut: 0xffffn,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/genibus", "CRC-16/GENIBUS", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0xffffn,
    xorOut: 0xffffn,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/gsm", "CRC-16/GSM", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0x0000n,
    xorOut: 0xffffn,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/kermit", "CRC-16/KERMIT", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0x0000n,
    xorOut: 0x0000n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/maxim-dow", "CRC-16/MAXIM-DOW", "CRC16", {
    width: 16,
    poly: 0x8005n,
    init: 0x0000n,
    xorOut: 0xffffn,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/mcrf4xx", "CRC-16/MCRF4XX", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0xffffn,
    xorOut: 0x0000n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/modbus", "CRC-16/MODBUS", "CRC16", {
    width: 16,
    poly: 0x8005n,
    init: 0xffffn,
    xorOut: 0x0000n,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/profibus", "CRC-16/PROFIBUS", "CRC16", {
    width: 16,
    poly: 0x1dcfn,
    init: 0xffffn,
    xorOut: 0xffffn,
    refin: false,
    refout: false,
  }),
  createPreset("crc-16/usb", "CRC-16/USB", "CRC16", {
    width: 16,
    poly: 0x8005n,
    init: 0xffffn,
    xorOut: 0xffffn,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/x25", "CRC-16/X25", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0xffffn,
    xorOut: 0xffffn,
    refin: true,
    refout: true,
  }),
  createPreset("crc-16/xmodem", "CRC-16/XMODEM", "CRC16", {
    width: 16,
    poly: 0x1021n,
    init: 0x0000n,
    xorOut: 0x0000n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-32", "CRC-32", "CRC32", {
    width: 32,
    poly: 0x04c11db7n,
    init: 0xffffffffn,
    xorOut: 0xffffffffn,
    refin: true,
    refout: true,
  }),
  createPreset("crc-32/mpeg-2", "CRC-32/MPEG-2", "CRC32", {
    width: 32,
    poly: 0x04c11db7n,
    init: 0xffffffffn,
    xorOut: 0x00000000n,
    refin: false,
    refout: false,
  }),
  createPreset("crc-32/bzip2", "CRC-32/BZIP2", "CRC32", {
    width: 32,
    poly: 0x04c11db7n,
    init: 0xffffffffn,
    xorOut: 0xffffffffn,
    refin: false,
    refout: false,
  }),
  createPreset("crc-32c", "CRC-32C", "CRC32", {
    width: 32,
    poly: 0x1edc6f41n,
    init: 0xffffffffn,
    xorOut: 0xffffffffn,
    refin: true,
    refout: true,
  }),
  createPreset("crc-32/posix", "CRC-32/POSIX", "CRC32", {
    width: 32,
    poly: 0x04c11db7n,
    init: 0x00000000n,
    xorOut: 0xffffffffn,
    refin: false,
    refout: false,
  }),
  createPreset("crc-32/jamcrc", "CRC-32/JAMCRC", "CRC32", {
    width: 32,
    poly: 0x04c11db7n,
    init: 0xffffffffn,
    xorOut: 0x00000000n,
    refin: true,
    refout: true,
  }),
];

export function findCrcPreset(presetId: string): CrcPreset | undefined {
  return crcPresets.find((preset) => preset.id === presetId);
}

export function parseCrcInput(input: string, mode: CrcInputMode): Result<Uint8Array> {
  if (mode === "string") {
    if (!input.length) {
      return { ok: false, error: "请输入待校验内容" };
    }
    return { ok: true, data: utf8Encoder.encode(input) };
  }

  if (mode === "base64") {
    return decodeBase64(input);
  }

  const normalized = input
    .trim()
    .replace(/0x/gi, "")
    .replace(/[\s,{}[\]]/g, "");

  if (!normalized) {
    return { ok: false, error: "请输入待校验内容" };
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

export function validateWidth(width: number): Result<number> {
  if (!Number.isInteger(width) || width < 1 || width > 32) {
    return { ok: false, error: "宽度位数需为 1 到 32 之间的整数" };
  }
  return { ok: true, data: width };
}

export function parseCrcHexValue(input: string, width: number, label: string): Result<bigint> {
  const widthResult = validateWidth(width);
  if (!widthResult.ok) {
    return { ok: false, error: widthResult.error };
  }

  const normalized = input.trim().replace(/^0x/i, "");
  if (!normalized) {
    return { ok: false, error: `${label}不能为空` };
  }
  if (!/^[0-9a-fA-F]+$/.test(normalized)) {
    return { ok: false, error: `${label}仅支持十六进制字符` };
  }

  const value = BigInt(`0x${normalized}`);
  if (value > getWidthMask(width)) {
    return { ok: false, error: `${label}超出 ${width} 位范围` };
  }

  return { ok: true, data: value };
}

export function createCrcParametersFromHex(
  width: number,
  polyHex: string,
  initHex: string,
  xorOutHex: string,
  refin: boolean,
  refout: boolean,
): Result<CrcParameters> {
  const widthResult = validateWidth(width);
  if (!widthResult.ok || !widthResult.data) {
    return { ok: false, error: widthResult.error };
  }

  const polyResult = parseCrcHexValue(polyHex, width, "多项式 POLY");
  if (!polyResult.ok || polyResult.data === undefined) {
    return { ok: false, error: polyResult.error };
  }

  const initResult = parseCrcHexValue(initHex, width, "初始值 INIT");
  if (!initResult.ok || initResult.data === undefined) {
    return { ok: false, error: initResult.error };
  }

  const xorOutResult = parseCrcHexValue(xorOutHex, width, "结果异或值 XOROUT");
  if (!xorOutResult.ok || xorOutResult.data === undefined) {
    return { ok: false, error: xorOutResult.error };
  }

  return {
    ok: true,
    data: {
      width,
      poly: polyResult.data,
      init: initResult.data,
      xorOut: xorOutResult.data,
      refin,
      refout,
    },
  };
}

export function computeCrc(bytes: Uint8Array, params: CrcParameters): bigint {
  const mask = getWidthMask(params.width);
  const topBit = 1n << BigInt(params.width - 1);
  const poly = params.poly & mask;
  const reflectedPoly = reflectBits(poly, params.width);
  let crc = params.init & mask;

  for (const byte of bytes) {
    if (params.refin) {
      for (let bit = 0; bit < 8; bit += 1) {
        const inputBit = (BigInt(byte) >> BigInt(bit)) & 1n;
        const mix = (crc & 1n) ^ inputBit;
        crc >>= 1n;
        if (mix === 1n) {
          crc ^= reflectedPoly;
        }
      }
    } else {
      for (let bit = 0; bit < 8; bit += 1) {
        const inputBit = (BigInt(byte) >> BigInt(7 - bit)) & 1n;
        const mix = ((crc & topBit) === 0n ? 0n : 1n) ^ inputBit;
        crc = (crc << 1n) & mask;
        if (mix === 1n) {
          crc ^= poly;
        }
      }
    }
  }

  if (params.refin !== params.refout) {
    crc = reflectBits(crc, params.width);
  }

  return (crc ^ params.xorOut) & mask;
}

export function formatCrcResult(value: bigint, width: number): CrcComputeResult {
  const mask = getWidthMask(width);
  const normalized = value & mask;
  const byteLength = Math.max(1, Math.ceil(width / 8));
  const bytes = new Uint8Array(byteLength);

  for (let index = 0; index < byteLength; index += 1) {
    const shift = BigInt((byteLength - index - 1) * 8);
    bytes[index] = Number((normalized >> shift) & 0xffn);
  }

  const base64 = encodeBase64(bytes);
  const hex = normalized.toString(16).toUpperCase().padStart(Math.max(2, Math.ceil(width / 4)), "0");
  const hexSwapped = Array.from(bytes)
    .reverse()
    .map((byte) => byte.toString(16).toUpperCase().padStart(2, "0"))
    .join("");

  return {
    value: normalized,
    bytes,
    hex,
    hexSwapped,
    dec: normalized.toString(10),
    oct: normalized.toString(8).padStart(Math.max(1, Math.ceil(width / 3)), "0"),
    bin: normalized.toString(2).padStart(width, "0"),
    base64: base64.data ?? "",
  };
}

export function computeAndFormatCrc(bytes: Uint8Array, params: CrcParameters): CrcComputeResult {
  return formatCrcResult(computeCrc(bytes, params), params.width);
}

export function formatHexBytesSpaced(hex: string): string {
  const pairs: string[] = [];
  for (let index = 0; index < hex.length; index += 2) {
    pairs.push(hex.slice(index, index + 2));
  }
  return pairs.join(" ");
}

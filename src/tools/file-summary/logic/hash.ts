import type {
  BinaryInputSource,
  DigestVerificationResult,
  Result,
  SummaryAlgorithm,
  SummaryAlgorithmDefinition,
  SummaryInputMode,
  SummaryResult,
} from "./types";

const utf8Encoder = new TextEncoder();

const md5ShiftTable = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11,
  16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const md5RoundConstants = Array.from(
  { length: 64 },
  (_, index) => Math.floor(Math.abs(Math.sin(index + 1)) * 0x100000000) >>> 0,
);

const crc32Table = createCrc32Table();

export const summaryAlgorithms: SummaryAlgorithmDefinition[] = [
  { id: "md5", label: "MD5", outputBits: 128 },
  { id: "sha-1", label: "SHA-1", outputBits: 160 },
  { id: "sha-256", label: "SHA-256", outputBits: 256 },
  { id: "crc-32", label: "CRC-32", outputBits: 32 },
];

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

function add32(...values: number[]) {
  let total = 0;
  for (const value of values) {
    total = (total + value) >>> 0;
  }
  return total;
}

function leftRotate(value: number, shift: number) {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

function rightRotate(value: number, shift: number) {
  return ((value >>> shift) | (value << (32 - shift))) >>> 0;
}

function readUint32BigEndian(bytes: Uint8Array, offset: number) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function writeUint32BigEndian(target: Uint8Array, offset: number, value: number) {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

function readUint32LittleEndian(bytes: Uint8Array, offset: number) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function writeUint32LittleEndian(target: Uint8Array, offset: number, value: number) {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function numberToBytesBigEndian(value: number, byteLength: number) {
  const bytes = new Uint8Array(byteLength);
  for (let index = 0; index < byteLength; index += 1) {
    const shift = (byteLength - index - 1) * 8;
    bytes[index] = (value >>> shift) & 0xff;
  }
  return bytes;
}

function createCrc32Table() {
  const table = new Uint32Array(256);

  for (let index = 0; index < table.length; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    table[index] = value >>> 0;
  }

  return table;
}

function formatSummaryResult(algorithm: SummaryAlgorithm, bytes: Uint8Array): SummaryResult {
  const hex = Array.from(bytes, (byte) => byte.toString(16).toUpperCase().padStart(2, "0")).join("");

  return {
    algorithm,
    hex,
    base64: encodeBase64(bytes),
    bytes,
    byteLength: bytes.length,
    bitLength: bytes.length * 8,
  };
}

function encodeBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 8192;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(index, index + chunkSize));
  }

  if (typeof btoa === "function") {
    return btoa(binary);
  }

  const nodeBuffer = getNodeBuffer();
  if (nodeBuffer) {
    return nodeBuffer.from(bytes).toString("base64");
  }

  throw new Error("Current environment does not support Base64 encoding.");
}

function decodeBase64(input: string): Result<Uint8Array> {
  const normalized = input.replace(/\s+/g, "");
  if (!normalized) {
    return { ok: false, error: "Please provide data to summarize." };
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 !== 0) {
    return { ok: false, error: "Base64 input is not valid." };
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
    return { ok: false, error: "Base64 input is not valid." };
  }

  return { ok: false, error: "Current environment does not support Base64 decoding." };
}

function md5Digest(input: Uint8Array) {
  const bitLength = BigInt(input.length) * 8n;
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const bytes = new Uint8Array(paddedLength);
  const words = new Uint32Array(16);

  bytes.set(input);
  bytes[input.length] = 0x80;

  for (let index = 0; index < 8; index += 1) {
    bytes[paddedLength - 8 + index] = Number((bitLength >> BigInt(index * 8)) & 0xffn);
  }

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = readUint32LittleEndian(bytes, offset + index * 4);
    }

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let index = 0; index < 64; index += 1) {
      let f = 0;
      let g = 0;

      if (index < 16) {
        f = (b & c) | (~b & d);
        g = index;
      } else if (index < 32) {
        f = (d & b) | (~d & c);
        g = (5 * index + 1) % 16;
      } else if (index < 48) {
        f = b ^ c ^ d;
        g = (3 * index + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * index) % 16;
      }

      const previousD = d;
      d = c;
      c = b;
      b = add32(b, leftRotate(add32(a, f, md5RoundConstants[index], words[g]), md5ShiftTable[index]));
      a = previousD;
    }

    a0 = add32(a0, a);
    b0 = add32(b0, b);
    c0 = add32(c0, c);
    d0 = add32(d0, d);
  }

  const digest = new Uint8Array(16);
  writeUint32LittleEndian(digest, 0, a0);
  writeUint32LittleEndian(digest, 4, b0);
  writeUint32LittleEndian(digest, 8, c0);
  writeUint32LittleEndian(digest, 12, d0);

  return digest;
}

function crc32Digest(input: Uint8Array) {
  let crc = 0xffffffff;

  for (const byte of input) {
    crc = (crc >>> 8) ^ crc32Table[(crc ^ byte) & 0xff];
  }

  return numberToBytesBigEndian((crc ^ 0xffffffff) >>> 0, 4);
}

const sha256RoundConstants = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function padBigEndian64(input: Uint8Array): Uint8Array {
  const bitLength = BigInt(input.length) * 8n;
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const bytes = new Uint8Array(paddedLength);
  bytes.set(input);
  bytes[input.length] = 0x80;

  for (let index = 0; index < 8; index += 1) {
    bytes[paddedLength - 1 - index] = Number((bitLength >> BigInt(index * 8)) & 0xffn);
  }
  return bytes;
}

function sha1Digest(input: Uint8Array): Uint8Array {
  const bytes = padBigEndian64(input);
  const w = new Uint32Array(80);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = readUint32BigEndian(bytes, offset + i * 4);
    }
    for (let i = 16; i < 80; i += 1) {
      w[i] = leftRotate(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;

    for (let i = 0; i < 80; i += 1) {
      let f = 0;
      let k = 0;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }

      const temp = add32(leftRotate(a, 5), f, e, k, w[i]);
      e = d;
      d = c;
      c = leftRotate(b, 30);
      b = a;
      a = temp;
    }

    h0 = add32(h0, a);
    h1 = add32(h1, b);
    h2 = add32(h2, c);
    h3 = add32(h3, d);
    h4 = add32(h4, e);
  }

  const digest = new Uint8Array(20);
  writeUint32BigEndian(digest, 0, h0);
  writeUint32BigEndian(digest, 4, h1);
  writeUint32BigEndian(digest, 8, h2);
  writeUint32BigEndian(digest, 12, h3);
  writeUint32BigEndian(digest, 16, h4);
  return digest;
}

function sha256Digest(input: Uint8Array): Uint8Array {
  const bytes = padBigEndian64(input);
  const w = new Uint32Array(64);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = readUint32BigEndian(bytes, offset + i * 4);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rightRotate(w[i - 15], 7) ^ rightRotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rightRotate(w[i - 2], 17) ^ rightRotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = add32(w[i - 16], s0, w[i - 7], s1);
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = add32(h, S1, ch, sha256RoundConstants[i], w[i]);
      const S0 = rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = add32(S0, maj);

      h = g;
      g = f;
      f = e;
      e = add32(d, temp1);
      d = c;
      c = b;
      b = a;
      a = add32(temp1, temp2);
    }

    h0 = add32(h0, a);
    h1 = add32(h1, b);
    h2 = add32(h2, c);
    h3 = add32(h3, d);
    h4 = add32(h4, e);
    h5 = add32(h5, f);
    h6 = add32(h6, g);
    h7 = add32(h7, h);
  }

  const digest = new Uint8Array(32);
  writeUint32BigEndian(digest, 0, h0);
  writeUint32BigEndian(digest, 4, h1);
  writeUint32BigEndian(digest, 8, h2);
  writeUint32BigEndian(digest, 12, h3);
  writeUint32BigEndian(digest, 16, h4);
  writeUint32BigEndian(digest, 20, h5);
  writeUint32BigEndian(digest, 24, h6);
  writeUint32BigEndian(digest, 28, h7);
  return digest;
}

async function subtleDigest(algorithm: "SHA-1" | "SHA-256", input: Uint8Array): Promise<Result<Uint8Array>> {
  if (globalThis.crypto?.subtle) {
    try {
      const buffer = new ArrayBuffer(input.byteLength);
      new Uint8Array(buffer).set(input);
      const digest = await globalThis.crypto.subtle.digest(algorithm, buffer);
      return { ok: true, data: new Uint8Array(digest) };
    } catch {
      // Fall back to pure-TypeScript FIPS 180-4 implementation (e.g. jsdom / non-secure contexts)
    }
  }

  try {
    return {
      ok: true,
      data: algorithm === "SHA-1" ? sha1Digest(input) : sha256Digest(input),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Failed to compute digest.",
    };
  }
}

function cloneBytes(bytes: Uint8Array) {
  return Uint8Array.from(bytes);
}

export function normalizeSummaryAlgorithm(input: string): SummaryAlgorithm | undefined {
  const normalized = input.trim().toLowerCase();

  switch (normalized) {
    case "md5":
      return "md5";
    case "sha1":
    case "sha-1":
      return "sha-1";
    case "sha256":
    case "sha-256":
      return "sha-256";
    case "crc32":
    case "crc-32":
      return "crc-32";
    default:
      return undefined;
  }
}

export function parseSummaryInput(input: string, mode: SummaryInputMode): Result<Uint8Array> {
  if (mode === "string") {
    if (!input.length) {
      return { ok: false, error: "Please provide data to summarize." };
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
    return { ok: false, error: "Please provide data to summarize." };
  }
  if (!/^[0-9a-fA-F]+$/.test(normalized)) {
    return { ok: false, error: "Hex input only supports hexadecimal characters and separators." };
  }
  if (normalized.length % 2 !== 0) {
    return { ok: false, error: "Hex input must contain an even number of characters." };
  }

  const bytes = new Uint8Array(normalized.length / 2);
  for (let index = 0; index < normalized.length; index += 2) {
    bytes[index / 2] = Number.parseInt(normalized.slice(index, index + 2), 16);
  }

  return { ok: true, data: bytes };
}

export async function readBinaryInput(source: BinaryInputSource): Promise<Result<Uint8Array>> {
  if (source instanceof Uint8Array) {
    return { ok: true, data: cloneBytes(source) };
  }

  if (source instanceof ArrayBuffer) {
    return { ok: true, data: new Uint8Array(source.slice(0)) };
  }

  if (ArrayBuffer.isView(source)) {
    return {
      ok: true,
      data: new Uint8Array(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)),
    };
  }

  if (typeof Blob !== "undefined" && source instanceof Blob) {
    try {
      if (typeof source.arrayBuffer === "function") {
        const buffer = await source.arrayBuffer();
        return { ok: true, data: new Uint8Array(buffer) };
      }
      if (typeof FileReader !== "undefined") {
        const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            if (reader.result instanceof ArrayBuffer) {
              resolve(reader.result);
            } else {
              reject(new Error("Failed to read binary input."));
            }
          };
          reader.onerror = () => reject(reader.error ?? new Error("Failed to read binary input."));
          reader.readAsArrayBuffer(source);
        });
        return { ok: true, data: new Uint8Array(buffer) };
      }
      return { ok: false, error: "Current environment does not support Blob reading." };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to read binary input.",
      };
    }
  }

  return { ok: false, error: "Unsupported binary input source." };
}

export async function computeSummary(
  bytes: Uint8Array,
  algorithm: SummaryAlgorithm,
): Promise<Result<SummaryResult>> {
  if (algorithm === "md5") {
    return { ok: true, data: formatSummaryResult(algorithm, md5Digest(bytes)) };
  }

  if (algorithm === "crc-32") {
    return { ok: true, data: formatSummaryResult(algorithm, crc32Digest(bytes)) };
  }

  const subtleResult = await subtleDigest(algorithm === "sha-1" ? "SHA-1" : "SHA-256", bytes);
  if (!subtleResult.ok || !subtleResult.data) {
    return { ok: false, error: subtleResult.error };
  }

  return { ok: true, data: formatSummaryResult(algorithm, subtleResult.data) };
}

export async function computeSummaryFromInput(
  input: string,
  mode: SummaryInputMode,
  algorithm: SummaryAlgorithm,
): Promise<Result<SummaryResult>> {
  const parseResult = parseSummaryInput(input, mode);
  if (!parseResult.ok || !parseResult.data) {
    return { ok: false, error: parseResult.error };
  }

  return computeSummary(parseResult.data, algorithm);
}

export async function computeSummaryFromBinary(
  source: BinaryInputSource,
  algorithm: SummaryAlgorithm,
): Promise<Result<SummaryResult>> {
  const readResult = await readBinaryInput(source);
  if (!readResult.ok || !readResult.data) {
    return { ok: false, error: readResult.error };
  }

  return computeSummary(readResult.data, algorithm);
}

export function verifyExpectedDigest(
  expectedInput: string,
  results: SummaryResult[],
): DigestVerificationResult {
  const trimmed = expectedInput.trim();
  if (!trimmed || results.length === 0) {
    return { status: "idle", matchedAlgorithms: [] };
  }

  const normalizedHex = trimmed
    .replace(/^0x/i, "")
    .replace(/[\s:-]/g, "")
    .toUpperCase();

  const hexMatches = results
    .filter((item) => item.hex.toUpperCase() === normalizedHex)
    .map((item) => item.algorithm);

  if (hexMatches.length > 0) {
    return {
      status: "match",
      matchedAlgorithms: hexMatches,
      matchedFormat: "hex",
    };
  }

  const normalizedBase64 = trimmed.replace(/\s+/g, "");
  const base64Matches = results
    .filter((item) => item.base64 === normalizedBase64)
    .map((item) => item.algorithm);

  if (base64Matches.length > 0) {
    return {
      status: "match",
      matchedAlgorithms: base64Matches,
      matchedFormat: "base64",
    };
  }

  return { status: "mismatch", matchedAlgorithms: [] };
}

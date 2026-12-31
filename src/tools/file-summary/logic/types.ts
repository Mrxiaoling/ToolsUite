export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export type SummaryInputMode = "hex" | "string" | "base64";

export type SummaryAlgorithm = "md5" | "sha-1" | "sha-256" | "crc-32";

export type BinaryInputSource = Uint8Array | ArrayBuffer | ArrayBufferView | Blob;

export interface SummaryAlgorithmDefinition {
  id: SummaryAlgorithm;
  label: string;
  outputBits: number;
}

export interface SummaryResult {
  algorithm: SummaryAlgorithm;
  hex: string;
  base64: string;
  bytes: Uint8Array;
  byteLength: number;
  bitLength: number;
}

export interface DigestVerificationResult {
  status: "idle" | "match" | "mismatch";
  matchedAlgorithms: SummaryAlgorithm[];
  matchedFormat?: "hex" | "base64";
}

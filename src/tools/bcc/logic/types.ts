export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export type ChecksumInputMode = "hex" | "ascii";

export type BccAlgorithm = "xor" | "sum" | "sumInvert";

export type LrcAlgorithm = "twosComplement" | "xor" | "sumInvert";

export interface FormattedChecksumResult {
  hex: string;
  dec: string;
  oct: string;
  bin: string;
}

export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export type CrcInputMode = "hex" | "string" | "base64";

export type CrcPresetGroup = "CRC8" | "CRC16" | "CRC32";

export interface CrcParameters {
  width: number;
  poly: bigint;
  init: bigint;
  xorOut: bigint;
  refin: boolean;
  refout: boolean;
}

export interface CrcPreset extends CrcParameters {
  id: string;
  label: string;
  group: CrcPresetGroup;
  polyHex: string;
  initHex: string;
  xorOutHex: string;
  formula: string;
}

export interface FormattedCrcResult {
  hex: string;
  hexSwapped: string;
  dec: string;
  oct: string;
  bin: string;
  base64: string;
}

export interface CrcComputeResult extends FormattedCrcResult {
  value: bigint;
  bytes: Uint8Array;
}

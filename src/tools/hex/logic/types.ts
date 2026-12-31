export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export type HexDataFormat =
  | 'utf8'
  | 'utf16le'
  | 'utf16be'
  | 'gbk'
  | 'hex'
  | 'base64'
  | 'base32';

export type HexOutputStyle = 'compact' | 'space' | 'cpp';

export interface HexConvertOptions {
  hexStyle?: HexOutputStyle;
}

export interface HexHistoryEntry {
  id: string;
  raw: string;
  format: HexDataFormat;
  preview: string;
  createdAt: number;
}

export interface Base64Result {
  ok: boolean;
  data?: string;
  error?: string;
}

export interface ImageInfo {
  width: number;
  height: number;
  format: string;
  sizeBytes: number;
}

export interface Base64HistoryEntry {
  id: string;
  raw: string;
  mode: 'encode' | 'decode' | 'imageToBase64' | 'base64ToImage';
  createdAt: number;
  preview: string;
}

export type Base64Mode = 'encode' | 'decode' | 'imageToBase64' | 'base64ToImage';

export interface Base64TextOptions {
  urlSafe?: boolean;
}

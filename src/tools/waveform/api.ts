import { invoke } from '@tauri-apps/api/core';

export function formatWaveformError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; code?: unknown };
    if (typeof obj.message === 'string') {
      return typeof obj.code === 'string' ? `[${obj.code}] ${obj.message}` : obj.message;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

export async function waveformExportCsv(
  path: string,
  headers: string[],
  rows: number[][],
  timestampsMs?: number[] | null
): Promise<number> {
  return invoke<number>('waveform_export_csv', {
    path,
    headers,
    rows,
    timestampsMs: timestampsMs ?? null,
  });
}

export async function waveformExportPng(
  path: string,
  base64Png: string
): Promise<number> {
  return invoke<number>('waveform_export_png', {
    path,
    base64Png,
  });
}

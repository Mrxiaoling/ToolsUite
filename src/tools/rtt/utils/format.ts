export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatBytesPerSec(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatAbsTimestamp(timestampMs: number): string {
  const date = new Date(timestampMs);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function formatDeltaTimestamp(deltaMs: number): string {
  if (!Number.isFinite(deltaMs) || deltaMs < 0) return '+0.000s';
  if (deltaMs < 1000) return `+${Math.round(deltaMs)}ms`;
  if (deltaMs < 60_000) return `+${(deltaMs / 1000).toFixed(3)}s`;
  const mins = Math.floor(deltaMs / 60_000);
  const secs = ((deltaMs % 60_000) / 1000).toFixed(1);
  return `+${mins}m${secs}s`;
}

export function formatHexAddress(addr: number | null | undefined): string {
  if (addr === null || addr === undefined || !Number.isFinite(addr)) return '';
  return `0x${addr.toString(16).toUpperCase().padStart(8, '0')}`;
}

export function parseHexAddressInput(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.toLowerCase().startsWith('0x') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) return null;
  const parsed = Number.parseInt(cleaned, 16);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return null;
  return parsed;
}

export function parseHexBytes(input: string): number[] | null {
  const cleaned = input.replace(/0x/gi, '').replace(/[\s,:-]+/g, '');
  if (!cleaned) return [];
  if (!/^[0-9a-fA-F]+$/.test(cleaned) || cleaned.length % 2 !== 0) {
    return null;
  }
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 2) {
    bytes.push(Number.parseInt(cleaned.slice(i, i + 2), 16));
  }
  return bytes;
}

export function encodeUtf8(text: string): number[] {
  return Array.from(new TextEncoder().encode(text));
}

export function getParentDir(filePath: string): string {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (idx <= 0) return filePath;
  return filePath.slice(0, idx);
}

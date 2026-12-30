const UNIT_MULTIPLIERS: Record<string, number> = {
  '': 1,
  b: 1,
  k: 1024,
  kb: 1024,
  kib: 1024,
  m: 1024 * 1024,
  mb: 1024 * 1024,
  mib: 1024 * 1024,
  g: 1024 * 1024 * 1024,
  gb: 1024 * 1024 * 1024,
  gib: 1024 * 1024 * 1024,
};

/**
 * Parses an offset or size string such as:
 * - Hex: "0x08001000", "0X100"
 * - Decimal: "65536", "0", "1_024"
 * - Size with unit: "64KB", "4K", "1MB", "1M", "1.5KB", "2GiB"
 * Returns a non-negative integer, or null if invalid.
 */
export function parseOffsetOrSize(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const compact = trimmed.replace(/[\s_]/g, '');

  // Hexadecimal
  if (/^0[xX][0-9a-fA-F]+$/.test(compact)) {
    const val = Number.parseInt(compact, 16);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }

  // Decimal integer or float with optional binary size unit
  const match = compact.match(/^(\d+(?:\.\d+)?)([a-zA-Z]*)$/);
  if (!match) return null;

  const numStr = match[1];
  const unitKey = match[2].toLowerCase();
  const multiplier = UNIT_MULTIPLIERS[unitKey];
  if (multiplier === undefined) return null;

  const numeric = Number.parseFloat(numStr);
  if (!Number.isFinite(numeric) || numeric < 0) return null;

  const result = Math.round(numeric * multiplier);
  if (!Number.isSafeInteger(result) || result < 0) return null;

  // Reject fractional byte without unit (e.g. "12.5")
  if (unitKey === '' && numStr.includes('.')) return null;

  return result;
}

/**
 * Formats an address or offset as zero-padded uppercase hex (e.g. "0x08001000").
 */
export function formatHexAddr(addr: number, width = 8): string {
  const safe = Math.max(0, Math.floor(addr));
  const hex = safe.toString(16).toUpperCase().padStart(width, '0');
  return `0x${hex}`;
}

/**
 * Formats a single byte (0..255) as 2-digit uppercase hex (e.g. "0A", "FF").
 */
export function formatHexByte(b: number): string {
  return (b & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

/**
 * Formats a byte count into a human-readable string (e.g. "0 B", "4.00 KB", "1.50 MB").
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb % 1 === 0 ? kb.toFixed(0) : kb.toFixed(2)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb % 1 === 0 ? mb.toFixed(0) : mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb % 1 === 0 ? gb.toFixed(0) : gb.toFixed(2)} GB`;
}

/**
 * Formats a byte (0..255) as printable ASCII character, or '.' for non-printable bytes.
 */
export function toAsciiChar(b: number): string {
  return b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
}

/**
 * Formats a CRC/checksum integer as zero-padded uppercase hex with 0x prefix.
 */
export function formatHexValue(value: number, hexDigits: number): string {
  const unsigned = value >>> 0;
  return `0x${unsigned.toString(16).toUpperCase().padStart(hexDigits, '0')}`;
}

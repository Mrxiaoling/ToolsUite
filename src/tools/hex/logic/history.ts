import type { HexDataFormat, HexHistoryEntry } from './types';

export const HEX_HISTORY_KEY = 'tools-unite:hex-history';
export const HEX_MAX_HISTORY = 20;

function safeWindow(): Window | undefined {
  return typeof window === 'undefined' ? undefined : window;
}

export function createHexHistoryEntry(raw: string, format: HexDataFormat): HexHistoryEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    raw,
    format,
    preview: raw.replace(/\s+/g, ' ').slice(0, 80) || '（空内容）',
    createdAt: Date.now(),
  };
}

export function loadHexHistory(): HexHistoryEntry[] {
  const targetWindow = safeWindow();
  if (!targetWindow) return [];

  try {
    const serialized = targetWindow.localStorage.getItem(HEX_HISTORY_KEY);
    if (!serialized) return [];

    const parsed = JSON.parse(serialized) as HexHistoryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persist(entries: HexHistoryEntry[]): void {
  const targetWindow = safeWindow();
  if (!targetWindow) return;
  try {
    targetWindow.localStorage.setItem(HEX_HISTORY_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota / access errors
  }
}

export function saveHexHistory(entry: HexHistoryEntry): HexHistoryEntry[] {
  const nextEntries = [
    entry,
    ...loadHexHistory().filter((item) => item.raw !== entry.raw || item.format !== entry.format),
  ].slice(0, HEX_MAX_HISTORY);
  persist(nextEntries);
  return nextEntries;
}

export function removeHexHistory(id: string): HexHistoryEntry[] {
  const nextEntries = loadHexHistory().filter((entry) => entry.id !== id);
  persist(nextEntries);
  return nextEntries;
}

export function clearHexHistory(): HexHistoryEntry[] {
  persist([]);
  return [];
}

import type { HistoryEntry } from "./types";

export const HISTORY_KEY = "tools-unite:json-history";
export const MAX_HISTORY = 20;

function safeWindow(): Window | undefined {
  return typeof window === "undefined" ? undefined : window;
}

export function createHistoryEntry(raw: string): HistoryEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    raw,
    preview: raw.replace(/\s+/g, " ").slice(0, 80) || "(empty)",
    createdAt: Date.now(),
  };
}

export function loadHistory(): HistoryEntry[] {
  const targetWindow = safeWindow();
  if (!targetWindow) {
    return [];
  }

  try {
    const serialized = targetWindow.localStorage.getItem(HISTORY_KEY);
    if (!serialized) {
      return [];
    }
    const parsed = JSON.parse(serialized) as HistoryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persist(entries: HistoryEntry[]): void {
  const targetWindow = safeWindow();
  if (!targetWindow) {
    return;
  }
  try {
    targetWindow.localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveHistory(entry: HistoryEntry): HistoryEntry[] {
  const nextEntries = [
    entry,
    ...loadHistory().filter((item) => item.raw !== entry.raw),
  ].slice(0, MAX_HISTORY);
  persist(nextEntries);
  return nextEntries;
}

export function removeHistory(id: string): HistoryEntry[] {
  const nextEntries = loadHistory().filter((entry) => entry.id !== id);
  persist(nextEntries);
  return nextEntries;
}

export function clearHistory(): HistoryEntry[] {
  persist([]);
  return [];
}

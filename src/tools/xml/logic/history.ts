import type { XmlHistoryEntry } from "./types";

export const XML_HISTORY_KEY = "tools-unite:xml-history";
export const XML_MAX_HISTORY = 20;

function safeWindow(): Window | undefined {
  return typeof window === "undefined" ? undefined : window;
}

export function createXmlHistoryEntry(raw: string): XmlHistoryEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    raw,
    preview: raw.replace(/\s+/g, " ").slice(0, 80) || "(empty)",
    createdAt: Date.now(),
  };
}

export function loadXmlHistory(): XmlHistoryEntry[] {
  const targetWindow = safeWindow();
  if (!targetWindow) {
    return [];
  }

  try {
    const serialized = targetWindow.localStorage.getItem(XML_HISTORY_KEY);
    if (!serialized) {
      return [];
    }
    const parsed = JSON.parse(serialized) as XmlHistoryEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persist(entries: XmlHistoryEntry[]): void {
  const targetWindow = safeWindow();
  if (!targetWindow) {
    return;
  }

  try {
    targetWindow.localStorage.setItem(XML_HISTORY_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveXmlHistory(entry: XmlHistoryEntry): XmlHistoryEntry[] {
  const nextEntries = [
    entry,
    ...loadXmlHistory().filter((item) => item.raw !== entry.raw),
  ].slice(0, XML_MAX_HISTORY);
  persist(nextEntries);
  return nextEntries;
}

export function removeXmlHistory(id: string): XmlHistoryEntry[] {
  const nextEntries = loadXmlHistory().filter((entry) => entry.id !== id);
  persist(nextEntries);
  return nextEntries;
}

export function clearXmlHistory(): XmlHistoryEntry[] {
  persist([]);
  return [];
}

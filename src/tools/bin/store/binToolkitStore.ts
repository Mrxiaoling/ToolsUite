import { create } from 'zustand';
import type {
  BinFileSummary,
  BinSearchMatch,
  ExtractedString,
  MergePlanRequest,
  ParsedStructResult,
  SplitPlanRequest,
} from '../types';

export const PAGE_SIZE = 16384;
export const MAX_CACHED_PAGES = 32;

export type BinToolTab = 'inspect' | 'merge' | 'split';

export interface BinSessionState {
  sessionId: string;
  activeTab: BinToolTab;
  filePath: string | null;
  fillByte: number;
  summary: BinFileSummary | null;
  loading: boolean;
  error: string | null;
  pages: Record<number, number[]>;
  pageOrder: number[];
  selectionStart: number | null;
  selectionEnd: number | null;
  jumpTarget: { offset: number; seq: number } | null;
  searchMatches: BinSearchMatch[];
  activeMatchIdx: number;
  strings: ExtractedString[];
  structResult: ParsedStructResult | null;
  mergePlan: MergePlanRequest;
  splitPlan: SplitPlanRequest;
}

export function createDefaultMergePlan(): MergePlanRequest {
  return {
    mode: 'offset',
    base_address: 0x08000000,
    fill_byte: 0xff,
    alignment: 4,
    target_total_size: null,
    append_crc: 'none',
    items: [],
  };
}

export function createDefaultSplitPlan(sourcePath = ''): SplitPlanRequest {
  return {
    source_path: sourcePath,
    base_address: 0,
    mode: 'partitions',
    partitions: [
      { id: 'part-1', name: 'bootloader', offset: 0, length: 0x8000 },
      { id: 'part-2', name: 'app', offset: 0x8000, length: 0x20000 },
    ],
    chunk_size: 65536,
    part_count: 2,
    pad_last_chunk: false,
    fill_byte: 0xff,
    trim_leading: false,
    trim_trailing: true,
    trim_byte: 0xff,
    output_prefix: null,
    source_fill_byte: 0xff,
  };
}

function createDefaultSession(sessionId: string): BinSessionState {
  return {
    sessionId,
    activeTab: 'inspect',
    filePath: null,
    fillByte: 0xff,
    summary: null,
    loading: false,
    error: null,
    pages: {},
    pageOrder: [],
    selectionStart: null,
    selectionEnd: null,
    jumpTarget: null,
    searchMatches: [],
    activeMatchIdx: -1,
    strings: [],
    structResult: null,
    mergePlan: createDefaultMergePlan(),
    splitPlan: createDefaultSplitPlan(),
  };
}

export interface BinToolkitStore {
  sessions: Record<string, BinSessionState>;
  ensureSession: (sessionId: string) => void;
  removeSession: (sessionId: string) => void;
  setActiveTab: (sessionId: string, tab: BinToolTab) => void;
  setSummary: (sessionId: string, summary: BinFileSummary, fillByte?: number) => void;
  setPage: (sessionId: string, pageIndex: number, bytes: number[]) => void;
  getByte: (sessionId: string, offset: number) => number | undefined;
  setSelection: (sessionId: string, start: number | null, end: number | null) => void;
  requestJump: (sessionId: string, offset: number) => void;
  setSearchState: (
    sessionId: string,
    matches: BinSearchMatch[],
    activeMatchIdx: number
  ) => void;
  setStrings: (sessionId: string, strings: ExtractedString[]) => void;
  setStructResult: (sessionId: string, result: ParsedStructResult | null) => void;
  updateMergePlan: (
    sessionId: string,
    patch:
      | Partial<MergePlanRequest>
      | ((prev: MergePlanRequest) => MergePlanRequest)
  ) => void;
  updateSplitPlan: (
    sessionId: string,
    patch:
      | Partial<SplitPlanRequest>
      | ((prev: SplitPlanRequest) => SplitPlanRequest)
  ) => void;
  setLoading: (sessionId: string, loading: boolean) => void;
  setError: (sessionId: string, error: string | null) => void;
  clearFile: (sessionId: string) => void;
}

function withSession(
  sessions: Record<string, BinSessionState>,
  sessionId: string,
  updater: (session: BinSessionState) => BinSessionState
): Record<string, BinSessionState> {
  const existing = sessions[sessionId] ?? createDefaultSession(sessionId);
  return {
    ...sessions,
    [sessionId]: updater(existing),
  };
}

export const useBinToolkitStore = create<BinToolkitStore>((set, get) => ({
  sessions: {},

  ensureSession: (sessionId) => {
    set((state) => {
      if (state.sessions[sessionId]) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: createDefaultSession(sessionId),
        },
      };
    });
  },

  removeSession: (sessionId) => {
    set((state) => {
      if (!(sessionId in state.sessions)) return state;
      const next = { ...state.sessions };
      delete next[sessionId];
      return { sessions: next };
    });
  },

  setActiveTab: (sessionId, tab) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        activeTab: tab,
      })),
    }));
  },

  setSummary: (sessionId, summary, fillByte) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        filePath: summary.path,
        fillByte: fillByte ?? s.fillByte,
        summary,
        loading: false,
        error: null,
        pages: {},
        pageOrder: [],
        selectionStart: null,
        selectionEnd: null,
        searchMatches: [],
        activeMatchIdx: -1,
        strings: [],
        structResult: null,
        jumpTarget: { offset: 0, seq: (s.jumpTarget?.seq ?? 0) + 1 },
      })),
    }));
  },

  setPage: (sessionId, pageIndex, bytes) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => {
        const pages = { ...s.pages, [pageIndex]: bytes };
        const pageOrder = s.pageOrder.filter((idx) => idx !== pageIndex);
        pageOrder.push(pageIndex);

        while (pageOrder.length > MAX_CACHED_PAGES) {
          const evicted = pageOrder.shift();
          if (evicted !== undefined) {
            delete pages[evicted];
          }
        }

        return {
          ...s,
          pages,
          pageOrder,
        };
      }),
    }));
  },

  getByte: (sessionId, offset) => {
    const session = get().sessions[sessionId];
    if (!session || offset < 0) return undefined;
    const pageIndex = Math.floor(offset / PAGE_SIZE);
    const page = session.pages[pageIndex];
    if (!page) return undefined;
    return page[offset % PAGE_SIZE];
  },

  setSelection: (sessionId, start, end) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        selectionStart: start,
        selectionEnd: end,
      })),
    }));
  },

  requestJump: (sessionId, offset) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => {
        const maxOffset = s.summary ? Math.max(0, s.summary.size - 1) : offset;
        const clamped = Math.max(0, Math.min(Math.floor(offset), maxOffset));
        return {
          ...s,
          jumpTarget: {
            offset: clamped,
            seq: (s.jumpTarget?.seq ?? 0) + 1,
          },
        };
      }),
    }));
  },

  setSearchState: (sessionId, matches, activeMatchIdx) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        searchMatches: matches,
        activeMatchIdx,
      })),
    }));
  },

  setStrings: (sessionId, strings) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        strings,
      })),
    }));
  },

  setStructResult: (sessionId, result) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        structResult: result,
      })),
    }));
  },

  updateMergePlan: (sessionId, patch) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        mergePlan:
          typeof patch === 'function'
            ? patch(s.mergePlan)
            : { ...s.mergePlan, ...patch },
      })),
    }));
  },

  updateSplitPlan: (sessionId, patch) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        splitPlan:
          typeof patch === 'function'
            ? patch(s.splitPlan)
            : { ...s.splitPlan, ...patch },
      })),
    }));
  },

  setLoading: (sessionId, loading) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        loading,
      })),
    }));
  },

  setError: (sessionId, error) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        error,
      })),
    }));
  },

  clearFile: (sessionId) => {
    set((state) => ({
      sessions: withSession(state.sessions, sessionId, (s) => ({
        ...s,
        filePath: null,
        summary: null,
        loading: false,
        error: null,
        pages: {},
        pageOrder: [],
        selectionStart: null,
        selectionEnd: null,
        jumpTarget: null,
        searchMatches: [],
        activeMatchIdx: -1,
        strings: [],
        structResult: null,
      })),
    }));
  },
}));

import { create } from 'zustand';
import type { ToolId } from '@/core/tool-registry';

export interface OpenToolRequest {
  id: number;
  toolId: ToolId;
}

export interface PendingMermaidImport {
  id: number;
  code: string;
  source: string;
}

export interface ToolBridgeState {
  openToolRequest: OpenToolRequest | null;
  pendingMermaidImport: PendingMermaidImport | null;
  requestOpenTool: (toolId: ToolId) => void;
  clearOpenToolRequest: (id?: number) => void;
  pushMermaidImport: (code: string, source: string) => void;
  consumeMermaidImport: () => PendingMermaidImport | null;
}

let requestSeq = 0;

function nextId(): number {
  requestSeq += 1;
  return requestSeq;
}

export const useToolBridgeStore = create<ToolBridgeState>((set, get) => ({
  openToolRequest: null,
  pendingMermaidImport: null,
  requestOpenTool: (toolId) => {
    set({
      openToolRequest: {
        id: nextId(),
        toolId,
      },
    });
  },
  clearOpenToolRequest: (id) => {
    const current = get().openToolRequest;
    if (!current) {
      return;
    }
    if (id !== undefined && current.id !== id) {
      return;
    }
    set({ openToolRequest: null });
  },
  pushMermaidImport: (code, source) => {
    set({
      pendingMermaidImport: {
        id: nextId(),
        code,
        source,
      },
    });
  },
  consumeMermaidImport: () => {
    const current = get().pendingMermaidImport;
    if (!current) {
      return null;
    }
    set({ pendingMermaidImport: null });
    return current;
  },
}));

export function requestOpenTool(toolId: ToolId): void {
  useToolBridgeStore.getState().requestOpenTool(toolId);
}

export function clearOpenToolRequest(id?: number): void {
  useToolBridgeStore.getState().clearOpenToolRequest(id);
}

export function pushMermaidImport(code: string, source: string): void {
  useToolBridgeStore.getState().pushMermaidImport(code, source);
}

export function consumeMermaidImport(): PendingMermaidImport | null {
  return useToolBridgeStore.getState().consumeMermaidImport();
}

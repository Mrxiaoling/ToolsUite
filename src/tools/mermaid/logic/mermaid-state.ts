export interface MermaidStateNode {
  id: string;
}

export interface MermaidStateTransition {
  id: string;
  from: string;
  to: string;
  label: string;
}

export interface MermaidStateDiagramModel {
  header: "stateDiagram-v2";
  direction: "" | "LR" | "RL" | "TB" | "BT";
  states: MermaidStateNode[];
  transitions: MermaidStateTransition[];
}

export interface MermaidStateParseError {
  line?: number;
  message: string;
}

export type MermaidStateParseResult =
  | { ok: true; data: MermaidStateDiagramModel }
  | { ok: false; error: MermaidStateParseError };

const STATE_HEADER_PATTERN = /^\s*stateDiagram-v2\b/i;
const STATE_ID_PATTERN = /^(?:\[\*\]|[A-Za-z0-9_-]+)$/;
const STATE_DECLARATION_PATTERN = /^state\s+(?<id>[A-Za-z0-9_-]+)$/i;
const STATE_ALIAS_PATTERN = /^state\s+"(?<label>[^"]+)"\s+as\s+(?<id>[A-Za-z0-9_-]+)$/i;
const STATE_DIRECTION_PATTERN = /^direction\s+(?<direction>LR|RL|TB|BT)$/i;
const STATE_TRANSITION_PATTERN =
  /^(?<from>\[\*\]|[A-Za-z0-9_-]+)\s*-->\s*(?<to>\[\*\]|[A-Za-z0-9_-]+)(?:\s*:\s*(?<label>.+))?$/;

function cloneStateNode(node: MermaidStateNode): MermaidStateNode {
  return { id: node.id };
}

function normalizeStateId(raw: string) {
  const trimmed = raw.trim();
  return STATE_ID_PATTERN.test(trimmed) ? trimmed : null;
}

function ensureStateNode(states: MermaidStateNode[], id: string) {
  let current = states.find((item) => item.id === id);
  if (!current) {
    current = { id };
    states.push(current);
  }
  return current;
}

export function createStateNodeId(states: MermaidStateNode[]) {
  let index = states.filter((state) => state.id !== "[*]").length + 1;
  while (states.some((state) => state.id === `State${index}`)) {
    index += 1;
  }
  return `State${index}`;
}

export function createStateTransitionId(transitions: MermaidStateTransition[]) {
  let index = transitions.length + 1;
  while (transitions.some((transition) => transition.id === `transition-${index}`)) {
    index += 1;
  }
  return `transition-${index}`;
}

export function parseStateDiagram(code: string): MermaidStateParseResult {
  const source = code.replace(/\r\n?/g, "\n");
  const lines = source.split("\n");

  const states: MermaidStateNode[] = [];
  const transitions: MermaidStateTransition[] = [];

  let headerLineIndex = -1;
  let direction: MermaidStateDiagramModel["direction"] = "";

  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim() ?? "";
    if (!trimmed || trimmed.startsWith("%%")) {
      continue;
    }

    if (!STATE_HEADER_PATTERN.test(trimmed)) {
      return {
        ok: false,
        error: {
          line: index + 1,
          message: "本地可视编辑仅支持以 stateDiagram-v2 开头的 Mermaid 状态图源码。"
        }
      };
    }

    headerLineIndex = index;
    break;
  }

  if (headerLineIndex === -1) {
    return {
      ok: false,
      error: {
        message: "没有找到可编辑的 stateDiagram-v2 声明。"
      }
    };
  }

  for (let index = headerLineIndex + 1; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim() ?? "";
    if (!trimmed || trimmed.startsWith("%%")) {
      continue;
    }

    const directionMatch = trimmed.match(STATE_DIRECTION_PATTERN);
    if (directionMatch?.groups?.direction) {
      direction = directionMatch.groups.direction.toUpperCase() as MermaidStateDiagramModel["direction"];
      continue;
    }

    const transitionMatch = trimmed.match(STATE_TRANSITION_PATTERN);
    if (transitionMatch?.groups) {
      const fromId = normalizeStateId(transitionMatch.groups.from ?? "");
      const toId = normalizeStateId(transitionMatch.groups.to ?? "");
      if (!fromId || !toId) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的状态转换声明。"
          }
        };
      }

      ensureStateNode(states, fromId);
      ensureStateNode(states, toId);
      transitions.push({
        id: createStateTransitionId(transitions),
        from: fromId,
        to: toId,
        label: (transitionMatch.groups.label ?? "").trim()
      });
      continue;
    }

    const aliasMatch = trimmed.match(STATE_ALIAS_PATTERN);
    if (aliasMatch?.groups?.id) {
      const stateId = normalizeStateId(aliasMatch.groups.id);
      if (!stateId) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的状态声明。"
          }
        };
      }

      ensureStateNode(states, stateId);
      continue;
    }

    const stateMatch = trimmed.match(STATE_DECLARATION_PATTERN);
    if (stateMatch?.groups?.id) {
      const stateId = normalizeStateId(stateMatch.groups.id);
      if (!stateId) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的状态声明。"
          }
        };
      }

      ensureStateNode(states, stateId);
      continue;
    }

    return {
      ok: false,
      error: {
        line: index + 1,
        message: "当前本地状态图编辑暂不支持这条 Mermaid 语法。"
      }
    };
  }

  return {
    ok: true,
    data: {
      header: "stateDiagram-v2",
      direction,
      states: states.map(cloneStateNode),
      transitions
    }
  };
}

export function stringifyStateDiagram(model: MermaidStateDiagramModel) {
  const lines: string[] = [model.header];

  if (model.direction) {
    lines.push(`  direction ${model.direction}`);
  }

  const connectedIds = new Set<string>();
  for (const transition of model.transitions) {
    connectedIds.add(transition.from);
    connectedIds.add(transition.to);
  }

  for (const state of model.states) {
    if (state.id === "[*]" || connectedIds.has(state.id)) {
      continue;
    }
    lines.push(`  state ${state.id}`);
  }

  for (const transition of model.transitions) {
    const labelSegment = transition.label.trim() ? ` : ${transition.label.trim()}` : "";
    lines.push(`  ${transition.from} --> ${transition.to}${labelSegment}`);
  }

  return lines.join("\n");
}

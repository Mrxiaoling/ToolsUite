export interface StyledSpan {
  text: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
}

interface AnsiState {
  fg?: string;
  bg?: string;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  reverse: boolean;
}

// Standard 16-color ANSI palette mapped to CSS variables with high-legibility dark defaults
const STANDARD_COLORS = [
  'var(--ansi-black, #4b5563)',
  'var(--ansi-red, #ef4444)',
  'var(--ansi-green, #22c55e)',
  'var(--ansi-yellow, #eab308)',
  'var(--ansi-blue, #3b82f6)',
  'var(--ansi-magenta, #a855f7)',
  'var(--ansi-cyan, #06b6d4)',
  'var(--ansi-white, #e5e7eb)',
];

const BRIGHT_COLORS = [
  'var(--ansi-bright-black, #6b7280)',
  'var(--ansi-bright-red, #f87171)',
  'var(--ansi-bright-green, #4ade80)',
  'var(--ansi-bright-yellow, #facc15)',
  'var(--ansi-bright-blue, #60a5fa)',
  'var(--ansi-bright-magenta, #c084fc)',
  'var(--ansi-bright-cyan, #22d3ee)',
  'var(--ansi-bright-white, #f9fafb)',
];

// Regex matching ANSI CSI sequences (including SEGGER RTT_CTRL_* codes) and OSC sequences
// eslint-disable-next-line no-control-regex
const ANSI_STRIP_REGEX = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

// eslint-disable-next-line no-control-regex
const ANSI_TOKEN_REGEX = /(\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_])/g;

function xterm256ToCss(index: number): string | undefined {
  if (index < 0 || index > 255 || !Number.isInteger(index)) return undefined;
  if (index < 8) return STANDARD_COLORS[index];
  if (index < 16) return BRIGHT_COLORS[index - 8];
  if (index < 232) {
    const i = index - 16;
    const r = Math.floor(i / 36);
    const g = Math.floor((i % 36) / 6);
    const b = i % 6;
    const levels = [0, 95, 135, 175, 215, 255];
    return `rgb(${levels[r]}, ${levels[g]}, ${levels[b]})`;
  }
  const gray = 8 + (index - 232) * 10;
  return `rgb(${gray}, ${gray}, ${gray})`;
}

export function stripAnsi(input: string): string {
  if (!input || !input.includes('\x1b')) return input;
  return input.replace(ANSI_STRIP_REGEX, '');
}

// Checks for CSI / SGR ANSI escape sequences (ESC [ or 8-bit CSI 0x9B)
// eslint-disable-next-line no-control-regex
const HAS_ANSI_REGEX = /\x1b\[|\x9b/;

export function hasAnsiCodes(text: string): boolean {
  if (!text) return false;
  return HAS_ANSI_REGEX.test(text);
}

// Optional leading timestamp prefix (e.g. "00:01:02.345 " or "[00:01:02.345] ")
const LOG_PREFIX_LEAD = /^\s*(?:\[[\d:.+\s-]+\]\s*|\d{2}:\d{2}:\d{2}(?:\.\d+)?\s+)?/;

const LOG_ERROR_PREFIX =
  /^(?:E\/|E\s|\[(?:E|ERR|ERROR|FATAL|CRIT|CRITICAL)\]|(?:ERR|ERROR|FATAL|CRITICAL):)/;
const LOG_WARN_PREFIX =
  /^(?:W\/|W\s|\[(?:W|WRN|WARN|WARNING)\]|(?:WRN|WARN|WARNING):)/;
const LOG_INFO_PREFIX =
  /^(?:I\/|I\s|\[(?:I|INF|INFO)\]|(?:INF|INFO):)/;
const LOG_DEBUG_PREFIX =
  /^(?:D\/|D\s|\[(?:D|DBG|DEBUG)\]|(?:DBG|DEBUG):)/;
const LOG_TRACE_PREFIX =
  /^(?:V\/|V\s|T\/|T\s|\[(?:V|T|VRB|TRACE|VERBOSE)\]|(?:VRB|TRACE|VERBOSE):)/;

/**
 * Detects common embedded firmware log prefixes (ESP-IDF, Zephyr, RT-Thread, EasyLogger)
 * and returns one of 5 verified theme CSS color variables, or null if unmatched.
 */
export function detectLogPrefixColor(text: string): string | null {
  if (!text) return null;
  const trimmed = text.replace(LOG_PREFIX_LEAD, '');
  if (!trimmed) return null;
  if (LOG_ERROR_PREFIX.test(trimmed)) return 'var(--log-error)';
  if (LOG_WARN_PREFIX.test(trimmed)) return 'var(--log-warn)';
  if (LOG_INFO_PREFIX.test(trimmed)) return 'var(--log-info)';
  if (LOG_DEBUG_PREFIX.test(trimmed)) return 'var(--log-debug)';
  if (LOG_TRACE_PREFIX.test(trimmed)) return 'var(--accent-cyan)';
  return null;
}

function createEmptyState(): AnsiState {
  return {
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    strikethrough: false,
    reverse: false,
  };
}

function applySgrParams(state: AnsiState, rawParams: string): void {
  const parts = rawParams === '' ? [0] : rawParams.split(';').map((p) => (p === '' ? 0 : Number(p)));
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i];
    if (Number.isNaN(code)) continue;

    if (code === 0) {
      state.fg = undefined;
      state.bg = undefined;
      state.bold = false;
      state.dim = false;
      state.italic = false;
      state.underline = false;
      state.strikethrough = false;
      state.reverse = false;
    } else if (code === 1) {
      state.bold = true;
    } else if (code === 2) {
      state.dim = true;
    } else if (code === 3) {
      state.italic = true;
    } else if (code === 4) {
      state.underline = true;
    } else if (code === 7) {
      state.reverse = true;
    } else if (code === 9) {
      state.strikethrough = true;
    } else if (code === 22) {
      state.bold = false;
      state.dim = false;
    } else if (code === 23) {
      state.italic = false;
    } else if (code === 24) {
      state.underline = false;
    } else if (code === 27) {
      state.reverse = false;
    } else if (code === 29) {
      state.strikethrough = false;
    } else if (code >= 30 && code <= 37) {
      state.fg = STANDARD_COLORS[code - 30];
    } else if (code === 39) {
      state.fg = undefined;
    } else if (code >= 40 && code <= 47) {
      state.bg = STANDARD_COLORS[code - 40];
    } else if (code === 49) {
      state.bg = undefined;
    } else if (code >= 90 && code <= 97) {
      state.fg = BRIGHT_COLORS[code - 90];
    } else if (code >= 100 && code <= 107) {
      state.bg = BRIGHT_COLORS[code - 100];
    } else if (code === 38 || code === 48) {
      const mode = parts[i + 1];
      if (mode === 5 && i + 2 < parts.length) {
        const color = xterm256ToCss(parts[i + 2]);
        if (code === 38) state.fg = color;
        else state.bg = color;
        i += 2;
      } else if (mode === 2 && i + 4 < parts.length) {
        const r = Math.max(0, Math.min(255, parts[i + 2] || 0));
        const g = Math.max(0, Math.min(255, parts[i + 3] || 0));
        const b = Math.max(0, Math.min(255, parts[i + 4] || 0));
        const color = `rgb(${r}, ${g}, ${b})`;
        if (code === 38) state.fg = color;
        else state.bg = color;
        i += 4;
      }
    }
  }
}

export function parseAnsi(input: string): StyledSpan[] {
  if (!input) return [];
  if (!input.includes('\x1b')) {
    return [{ text: input }];
  }

  const state = createEmptyState();
  const spans: StyledSpan[] = [];

  ANSI_TOKEN_REGEX.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = ANSI_TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      const text = input.slice(lastIndex, match.index);
      const fg = state.reverse ? state.bg ?? 'var(--bg-primary, #0f172a)' : state.fg;
      const bg = state.reverse ? state.fg ?? 'var(--text-primary, #e2e8f0)' : state.bg;
      const span: StyledSpan = { text };
      if (fg) span.fg = fg;
      if (bg) span.bg = bg;
      if (state.bold) span.bold = true;
      if (state.dim) span.dim = true;
      if (state.italic) span.italic = true;
      if (state.underline) span.underline = true;
      if (state.strikethrough) span.strikethrough = true;
      spans.push(span);
    }

    const token = match[0];
    // Handle CSI SGR sequence: ESC [ ... m
    if (token.startsWith('\x1b[') && token.endsWith('m')) {
      const params = token.slice(2, -1);
      applySgrParams(state, params);
    }
    // Non-SGR escape sequences (cursor move, erase, OSC, etc.) are safely ignored

    lastIndex = ANSI_TOKEN_REGEX.lastIndex;
  }

  if (lastIndex < input.length) {
    const text = input.slice(lastIndex);
    const fg = state.reverse ? state.bg ?? 'var(--bg-primary, #0f172a)' : state.fg;
    const bg = state.reverse ? state.fg ?? 'var(--text-primary, #e2e8f0)' : state.bg;
    const span: StyledSpan = { text };
    if (fg) span.fg = fg;
    if (bg) span.bg = bg;
    if (state.bold) span.bold = true;
    if (state.dim) span.dim = true;
    if (state.italic) span.italic = true;
    if (state.underline) span.underline = true;
    if (state.strikethrough) span.strikethrough = true;
    spans.push(span);
  }

  return spans;
}

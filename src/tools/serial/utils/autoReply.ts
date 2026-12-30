import type { AutoReplyRule } from '../types';

function parseHexPattern(pattern: string): Array<number | null> | null {
  const tokens = pattern
    .trim()
    .replace(/0x/gi, '')
    .replace(/[,:-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) return null;

  const result: Array<number | null> = [];
  for (const tok of tokens) {
    if (tok === '??' || tok === '**' || tok === '?') {
      result.push(null);
      continue;
    }
    if (tok.length % 2 !== 0) {
      return null;
    }
    for (let i = 0; i < tok.length; i += 2) {
      const pair = tok.slice(i, i + 2);
      if (pair === '??' || pair === '**') {
        result.push(null);
      } else if (/^[0-9a-fA-F]{2}$/.test(pair)) {
        result.push(Number.parseInt(pair, 16));
      } else {
        return null;
      }
    }
  }
  return result.length > 0 ? result : null;
}

export function matchAutoReplyRule(
  rule: AutoReplyRule,
  frameBytes: Uint8Array | number[],
  frameText: string
): boolean {
  if (!rule.enabled) return false;
  const pattern = rule.pattern;
  if (!pattern || !pattern.trim()) return false;

  switch (rule.match_mode) {
    case 'hex': {
      const needle = parseHexPattern(pattern);
      if (!needle || needle.length > frameBytes.length) return false;
      const limit = frameBytes.length - needle.length;
      for (let i = 0; i <= limit; i++) {
        let matched = true;
        for (let j = 0; j < needle.length; j++) {
          const expected = needle[j];
          if (expected !== null && (frameBytes[i + j] & 0xff) !== expected) {
            matched = false;
            break;
          }
        }
        if (matched) return true;
      }
      return false;
    }

    case 'text': {
      if (rule.case_sensitive) {
        return frameText.includes(pattern);
      }
      return frameText.toLowerCase().includes(pattern.toLowerCase());
    }

    case 'regex': {
      try {
        const flags = rule.case_sensitive ? '' : 'i';
        const re = new RegExp(pattern, flags);
        return re.test(frameText);
      } catch {
        return false;
      }
    }
  }
}

import type { JsonValue, ParseResult, Result } from "./types";

function getLineAndColumn(
  input: string,
  offset: number,
): { line: number; column: number; snippet: string } {
  const safeOffset = Math.max(0, Math.min(offset, input.length));
  const before = input.slice(0, safeOffset);
  const line = before.split("\n").length;
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineEndIndex = input.indexOf("\n", safeOffset);
  const lineEnd = lineEndIndex === -1 ? input.length : lineEndIndex;

  return {
    line,
    column: safeOffset - lineStart + 1,
    snippet: input.slice(lineStart, lineEnd),
  };
}

function parseJsonError(
  input: string,
  error: unknown,
): Pick<ParseResult, "error" | "errorLine" | "errorColumn" | "errorOffset" | "errorSnippet"> {
  const message = error instanceof Error ? error.message : "Unknown JSON parse error";
  const positionMatch = /position\s+(\d+)/i.exec(message);
  const position = positionMatch ? Number(positionMatch[1]) : undefined;

  if (position !== undefined && !Number.isNaN(position)) {
    const { line, column, snippet } = getLineAndColumn(input, position);
    return {
      error: message,
      errorLine: line,
      errorColumn: column,
      errorOffset: position,
      errorSnippet: snippet,
    };
  }

  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message);
  if (lineColMatch) {
    const line = Number(lineColMatch[1]);
    const column = Number(lineColMatch[2]);
    const lines = input.split("\n");
    return {
      error: message,
      errorLine: line,
      errorColumn: column,
      errorSnippet: lines[line - 1] ?? "",
    };
  }

  return { error: message };
}

export function parseJson(input: string): ParseResult {
  try {
    const value = JSON.parse(input) as JsonValue;
    return {
      ok: true,
      data: value,
    };
  } catch (error) {
    return {
      ok: false,
      ...parseJsonError(input, error),
    };
  }
}

export function formatJson(input: string, indent: number): Result<string> {
  const parsed = parseJson(input);
  if (!parsed.ok || parsed.data === undefined) {
    return { ok: false, error: parsed.error };
  }

  return {
    ok: true,
    data: JSON.stringify(parsed.data, null, indent),
  };
}

export function compressJson(input: string): Result<string> {
  const parsed = parseJson(input);
  if (!parsed.ok || parsed.data === undefined) {
    return { ok: false, error: parsed.error };
  }

  return {
    ok: true,
    data: JSON.stringify(parsed.data),
  };
}

export function escapeJsonText(input: string): string {
  return JSON.stringify(input).slice(1, -1);
}

export function unescapeJsonText(input: string): Result<string> {
  try {
    return {
      ok: true,
      data: JSON.parse(`"${input.replace(/"/g, '\\"')}"`) as string,
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Invalid escape sequence",
    };
  }
}

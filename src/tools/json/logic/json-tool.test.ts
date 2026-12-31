import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildJsonTree,
  clearHistory,
  compressJson,
  createHistoryEntry,
  escapeJsonText,
  formatJson,
  generateCode,
  loadHistory,
  parseJson,
  removeHistory,
  saveHistory,
  unescapeJsonText,
} from "./index";

describe("json-tool", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("formats valid json", () => {
    const result = formatJson('{"name":"tool"}', 2);
    expect(result.ok).toBe(true);
    expect(result.data).toContain('\n  "name": "tool"\n');
  });

  it("rejects invalid json with location", () => {
    const result = parseJson('{"name":"tool",}');
    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(result.errorLine).toBe(1);
    expect(result.errorColumn).toBe(16);
    expect(result.errorSnippet).toBe('{"name":"tool",}');
  });

  it("compresses json", () => {
    const result = compressJson('{\n  "name": "tool"\n}');
    expect(result.ok).toBe(true);
    expect(result.data).toBe('{"name":"tool"}');
  });

  it("escapes and unescapes text", () => {
    expect(escapeJsonText('a"b')).toBe('a\\"b');
    const result = unescapeJsonText("hello\\nworld");
    expect(result.ok).toBe(true);
    expect(result.data).toBe("hello\nworld");
  });

  it("builds a tree", () => {
    const parsed = parseJson('{"name":"tool","tags":[1,2]}');
    expect(parsed.ok).toBe(true);
    const tree = buildJsonTree(parsed.data!);
    expect(tree).toHaveLength(2);
    expect(tree[1].children).toHaveLength(2);
  });

  it("generates typescript, java, and rust code with custom root type name", () => {
    const parsed = parseJson('{"user_name":"ling","items":[{"id":1}]}');
    const tsResult = generateCode(parsed.data!, "typescript");
    expect(tsResult.ok).toBe(true);
    expect(tsResult.data).toContain("export interface Root");
    expect(tsResult.data).toContain("userName");

    const customTs = generateCode(parsed.data!, "typescript", "DeviceConfig");
    expect(customTs.ok).toBe(true);
    expect(customTs.data).toContain("export interface DeviceConfig");

    const javaResult = generateCode(parsed.data!, "java", "DeviceConfig");
    expect(javaResult.ok).toBe(true);
    expect(javaResult.data).toContain("public class DeviceConfig");

    const rustResult = generateCode(parsed.data!, "rust", "DeviceConfig");
    expect(rustResult.ok).toBe(true);
    expect(rustResult.data).toContain("pub struct DeviceConfig");
    expect(rustResult.data).toContain('#[serde(rename = "user_name")]');
  });

  it("persists history locally", () => {
    const entry = createHistoryEntry('{"name":"tool"}');
    const entries = saveHistory(entry);
    expect(entries).toHaveLength(1);
    expect(loadHistory()).toHaveLength(1);
    expect(removeHistory(entry.id)).toHaveLength(0);
    expect(clearHistory()).toHaveLength(0);
  });
});

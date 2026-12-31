import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildXmlTree,
  clearXmlHistory,
  compressXml,
  createXmlHistoryEntry,
  escapeXmlText,
  formatXml,
  loadXmlHistory,
  parseXml,
  removeXmlHistory,
  saveXmlHistory,
  sortXml,
  unescapeXmlText,
  xmlToCsv,
  xmlToHtml,
  xmlToJson,
  xmlToYaml,
} from "./index";

describe("xml-tool", () => {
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

  it("formats valid xml", () => {
    const result = formatXml("<root><b>2</b><a>1</a></root>", 2);
    expect(result.ok).toBe(true);
    expect(result.data).toContain("<root>");
    expect(result.data).toContain("  <b>2</b>");
  });

  it("returns validator line and column for invalid xml", () => {
    const result = parseXml("<root><a></root>");
    expect(result.ok).toBe(false);
    expect(result.errorLine).toBe(1);
    expect(result.errorColumn).toBe(10);
    expect(result.errorSnippet).toBe("<root><a></root>");
  });

  it("compresses xml", () => {
    const result = compressXml("<root>\n  <a>1</a>\n</root>");
    expect(result.ok).toBe(true);
    expect(result.data).toBe("<root><a>1</a></root>");
  });

  it("sorts xml child tags and attributes", () => {
    const result = sortXml('<root b="2" a="1"><z>2</z><a>1</a></root>', 2);
    expect(result.ok).toBe(true);
    expect(result.data).toContain('<root a="1" b="2">');
    expect(result.data?.indexOf("<a>1</a>")).toBeLessThan(result.data?.indexOf("<z>2</z>") ?? 0);
  });

  it("escapes and unescapes xml text", () => {
    expect(escapeXmlText('<tag attr="1">')).toBe("&lt;tag attr=&quot;1&quot;&gt;");
    expect(unescapeXmlText("&lt;tag&gt;&amp;&lt;/tag&gt;")).toBe("<tag>&</tag>");
  });

  it("builds xml tree and converts to formats", () => {
    const parsed = parseXml(
      '<?xml version="1.0"?><root><item id="1">A</item><item id="2">B</item></root>',
    );
    expect(parsed.ok).toBe(true);

    const tree = buildXmlTree(parsed.data!);
    expect(tree).toHaveLength(2);

    const json = xmlToJson(parsed.data!);
    const jsonWithoutAttrs = xmlToJson(parsed.data!, { includeAttributes: false });
    const yaml = xmlToYaml(parsed.data!);
    const yamlWithoutAttrs = xmlToYaml(parsed.data!, { includeAttributes: false });
    const csv = xmlToCsv(parsed.data!, { includeAttributes: false });
    const html = xmlToHtml(parsed.data!);

    expect(json.data).toContain('"@_id"');
    expect(jsonWithoutAttrs.data).not.toContain('"@_id"');
    expect(yaml.data).toContain('"@_id": "1"');
    expect(yamlWithoutAttrs.data).not.toContain("@_id");
    expect(csv.data).toContain('"root.item[0].#text","A"');
    expect(html.data).toContain("<!DOCTYPE html>");
  });

  it("persists xml history locally", () => {
    const entry = createXmlHistoryEntry("<root><a>1</a></root>");
    const entries = saveXmlHistory(entry);
    expect(entries).toHaveLength(1);
    expect(loadXmlHistory()).toHaveLength(1);
    expect(removeXmlHistory(entry.id)).toHaveLength(0);
    expect(clearXmlHistory()).toHaveLength(0);
  });
});

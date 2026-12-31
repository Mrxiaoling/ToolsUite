import YAML from "yaml";
import { buildXmlTree } from "./tree";
import type { Result, XmlConvertOptions, XmlObject, XmlTreeNode, XmlValue } from "./types";

function shouldKeepKey(key: string, includeAttributes: boolean): boolean {
  if (!includeAttributes && key.startsWith("@_")) {
    return false;
  }
  return true;
}

function normalizeXmlValue(value: XmlValue, includeAttributes: boolean): XmlValue {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeXmlValue(item, includeAttributes));
  }

  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([key]) => shouldKeepKey(key, includeAttributes))
      .map(([key, child]) => [key, normalizeXmlValue(child, includeAttributes)] as const);
    return Object.fromEntries(entries);
  }

  return value;
}

function flattenXmlValue(value: XmlValue, path: string, rows: Array<[string, string]>): void {
  if (value === null) {
    rows.push([path, "null"]);
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => flattenXmlValue(item, `${path}[${index}]`, rows));
    return;
  }

  if (typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      rows.push([path, ""]);
      return;
    }
    entries.forEach(([key, child]) =>
      flattenXmlValue(child, path ? `${path}.${key}` : key, rows),
    );
    return;
  }

  rows.push([path, value]);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderHtmlNode(node: XmlTreeNode, depth: number): string {
  const indent = "  ".repeat(depth);
  const childIndent = "  ".repeat(depth + 1);

  if (node.nodeType === "attribute") {
    return `${indent}<div class="xml-attr"><span class="xml-tag">${escapeHtml(node.label)}</span>="${escapeHtml(node.valuePreview)}"</div>`;
  }

  if (node.nodeType === "text") {
    return `${indent}<div class="xml-text">${escapeHtml(node.valuePreview)}</div>`;
  }

  const children = node.children?.map((child) => renderHtmlNode(child, depth + 1)).join("\n") ?? "";
  return `${indent}<div class="xml-element">\n${childIndent}<span class="xml-tag">&lt;${escapeHtml(node.label)}&gt;</span>\n${children ? `${children}\n` : ""}${childIndent}<span class="xml-tag">&lt;/${escapeHtml(node.label.replace(/\[\d+\]$/, ""))}&gt;</span>\n${indent}</div>`;
}

function resolveOptions(options?: XmlConvertOptions): Required<XmlConvertOptions> {
  return {
    includeAttributes: options?.includeAttributes ?? true,
  };
}

export function xmlToJson(data: XmlObject, options?: XmlConvertOptions): Result<string> {
  const normalized = normalizeXmlValue(
    data,
    resolveOptions(options).includeAttributes,
  ) as XmlObject;
  return {
    ok: true,
    data: JSON.stringify(normalized, null, 2),
  };
}

export function xmlToYaml(data: XmlObject, options?: XmlConvertOptions): Result<string> {
  const normalized = normalizeXmlValue(
    data,
    resolveOptions(options).includeAttributes,
  ) as XmlObject;
  return {
    ok: true,
    data: YAML.stringify(normalized),
  };
}

export function xmlToCsv(data: XmlObject, options?: XmlConvertOptions): Result<string> {
  const normalized = normalizeXmlValue(
    data,
    resolveOptions(options).includeAttributes,
  ) as XmlObject;
  const rows: Array<[string, string]> = [["path", "value"]];
  flattenXmlValue(normalized, "", rows);
  return {
    ok: true,
    data: rows
      .map(([path, value]) => `"${path.replace(/"/g, '""')}","${value.replace(/"/g, '""')}"`)
      .join("\n"),
  };
}

export function xmlToHtml(data: XmlObject): Result<string> {
  const tree = buildXmlTree(data);
  const body = tree.map((node) => renderHtmlNode(node, 2)).join("\n");
  return {
    ok: true,
    data: [
      "<!DOCTYPE html>",
      "<html>",
      "<head>",
      "  <title>XML Transform Result</title>",
      "  <style>",
      "    body { font-family: Arial, sans-serif; margin: 20px; }",
      "    .xml-element { margin: 8px 0 8px 18px; padding-left: 12px; border-left: 2px solid #d9e1ea; }",
      "    .xml-tag { color: #0a8f45; font-weight: 700; }",
      "    .xml-attr { color: #b26a00; }",
      "    .xml-text { color: #2f3c4f; }",
      "  </style>",
      "</head>",
      "<body>",
      body,
      "</body>",
      "</html>",
    ].join("\n"),
  };
}

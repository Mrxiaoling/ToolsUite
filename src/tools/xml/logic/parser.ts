import { XMLBuilder, XMLParser, XMLValidator } from "fast-xml-parser";
import type { Result, XmlObject, XmlParseResult, XmlValue } from "./types";

const parserOptions = {
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  ignoreDeclaration: false,
} as const;

function getSnippet(input: string, line: number): string {
  const lines = input.split(/\r?\n/);
  return lines[line - 1] ?? "";
}

function createBuilder(indent: number, format: boolean): XMLBuilder {
  return new XMLBuilder({
    ...parserOptions,
    format,
    indentBy: " ".repeat(indent),
    suppressEmptyNode: false,
  });
}

export function parseXml(input: string): XmlParseResult {
  const validation = XMLValidator.validate(input);
  if (validation !== true) {
    return {
      ok: false,
      error: validation.err.msg,
      errorLine: validation.err.line,
      errorColumn: validation.err.col,
      errorSnippet: getSnippet(input, validation.err.line),
    };
  }

  const parser = new XMLParser(parserOptions);
  return {
    ok: true,
    data: parser.parse(input) as XmlObject,
  };
}

export function formatXml(input: string, indent: number): Result<string> {
  const parsed = parseXml(input);
  if (!parsed.ok || !parsed.data) {
    return {
      ok: false,
      error: parsed.error,
    };
  }

  return {
    ok: true,
    data: createBuilder(indent, true).build(parsed.data),
  };
}

export function compressXml(input: string): Result<string> {
  const parsed = parseXml(input);
  if (!parsed.ok || !parsed.data) {
    return {
      ok: false,
      error: parsed.error,
    };
  }

  return {
    ok: true,
    data: createBuilder(0, false).build(parsed.data).replace(/>\s+</g, "><").trim(),
  };
}

function sortXmlValue(value: XmlObject | XmlValue[]): XmlObject | XmlValue[] {
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (item && typeof item === "object") {
        return sortXmlValue(item as XmlObject) as typeof item;
      }
      return item;
    });
  }

  const entries = Object.entries(value).map(([key, item]) => {
    if (item && typeof item === "object") {
      return [key, sortXmlValue(item as XmlObject | XmlValue[])] as const;
    }
    return [key, item] as const;
  });

  entries.sort(([left], [right]) => {
    if (left === "?xml") {
      return -1;
    }
    if (right === "?xml") {
      return 1;
    }
    if (left.startsWith("@_") && !right.startsWith("@_")) {
      return -1;
    }
    if (!left.startsWith("@_") && right.startsWith("@_")) {
      return 1;
    }
    if (left === "#text") {
      return 1;
    }
    if (right === "#text") {
      return -1;
    }
    return left.localeCompare(right);
  });

  return Object.fromEntries(entries);
}

export function sortXml(input: string, indent: number): Result<string> {
  const parsed = parseXml(input);
  if (!parsed.ok || !parsed.data) {
    return {
      ok: false,
      error: parsed.error,
    };
  }

  return {
    ok: true,
    data: createBuilder(indent, true).build(sortXmlValue(parsed.data) as XmlObject),
  };
}

export function escapeXmlText(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function unescapeXmlText(input: string): string {
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

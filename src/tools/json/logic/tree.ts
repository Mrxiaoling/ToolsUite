import type { JsonTreeNode, JsonValue } from "./types";

function getType(value: JsonValue): JsonTreeNode["type"] {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  if (typeof value === "object") {
    return "object";
  }
  return typeof value as JsonTreeNode["type"];
}

function previewValue(value: JsonValue): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return `Array(${value.length})`;
  }
  if (typeof value === "object") {
    return `Object(${Object.keys(value).length})`;
  }
  if (typeof value === "string") {
    return `"${value}"`;
  }
  return String(value);
}

function createNode(key: string, value: JsonValue, path: string): JsonTreeNode {
  const type = getType(value);
  const node: JsonTreeNode = {
    id: path || "$",
    key,
    label: key,
    type,
    valuePreview: previewValue(value),
    path: path || "$",
  };

  if (type === "array") {
    node.children = (value as JsonValue[]).map((item, index) =>
      createNode(`[${index}]`, item, `${path}[${index}]`),
    );
  }

  if (type === "object") {
    node.children = Object.entries(value as Record<string, JsonValue>).map(
      ([childKey, childValue]) =>
        createNode(childKey, childValue, path ? `${path}.${childKey}` : childKey),
    );
  }

  return node;
}

export function buildJsonTree(value: JsonValue): JsonTreeNode[] {
  if (Array.isArray(value)) {
    return value.map((item, index) => createNode(`[${index}]`, item, `$[${index}]`));
  }

  if (value !== null && typeof value === "object") {
    return Object.entries(value).map(([key, child]) => createNode(key, child, `$.${key}`));
  }

  return [createNode("value", value, "$")];
}

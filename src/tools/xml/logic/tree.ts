import type { XmlObject, XmlTreeNode, XmlValue } from "./types";

function previewValue(value: XmlValue): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return `Array(${value.length})`;
  }
  if (typeof value === "object") {
    return `Object(${Object.keys(value).length})`;
  }
  return value;
}

function createTextNode(id: string, value: string): XmlTreeNode {
  return {
    id,
    label: "#text",
    nodeType: "text",
    valuePreview: value,
  };
}

function createNode(name: string, value: XmlValue, path: string): XmlTreeNode {
  if (name === "?xml" && value && typeof value === "object" && !Array.isArray(value)) {
    const declarationChildren = Object.entries(value).map(([attribute, attributeValue]) => ({
      id: `${path}/${attribute}`,
      label: attribute.replace(/^@_/, ""),
      nodeType: "attribute" as const,
      valuePreview: String(attributeValue ?? ""),
    }));

    return {
      id: path,
      label: "<?xml?>",
      nodeType: "declaration",
      valuePreview: "declaration",
      children: declarationChildren,
    };
  }

  if (Array.isArray(value)) {
    return {
      id: path,
      label: name,
      nodeType: "element",
      valuePreview: `Repeated(${value.length})`,
      children: value.map((item, index) =>
        createNode(`${name}[${index}]`, item, `${path}[${index}]`),
      ),
    };
  }

  if (value && typeof value === "object") {
    const attributes = Object.entries(value)
      .filter(([key]) => key.startsWith("@_"))
      .map(([attribute, attributeValue]) => ({
        id: `${path}/@${attribute}`,
        label: `@${attribute.replace(/^@_/, "")}`,
        nodeType: "attribute" as const,
        valuePreview: String(attributeValue ?? ""),
      }));
    const textNode =
      typeof value["#text"] === "string" && value["#text"].length > 0
        ? [createTextNode(`${path}/#text`, value["#text"])]
        : [];
    const childElements = Object.entries(value)
      .filter(([key]) => !key.startsWith("@_") && key !== "#text")
      .map(([childName, childValue]) => createNode(childName, childValue, `${path}/${childName}`));

    return {
      id: path,
      label: name,
      nodeType: "element",
      valuePreview: previewValue(value),
      children: [...attributes, ...textNode, ...childElements],
    };
  }

  return {
    id: path,
    label: name,
    nodeType: "element",
    valuePreview: previewValue(value),
  };
}

export function buildXmlTree(data: XmlObject): XmlTreeNode[] {
  return Object.entries(data).map(([name, value]) => createNode(name, value, `/${name}`));
}

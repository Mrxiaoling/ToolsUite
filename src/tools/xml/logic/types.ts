export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export type XmlScalar = string | null;
export type XmlValue = XmlScalar | XmlObject | XmlValue[];

export interface XmlObject {
  [key: string]: XmlValue;
}

export interface XmlParseResult extends Result<XmlObject> {
  errorLine?: number;
  errorColumn?: number;
  errorSnippet?: string;
}

export interface XmlTreeNode {
  id: string;
  label: string;
  nodeType: "element" | "attribute" | "text" | "declaration";
  valuePreview: string;
  children?: XmlTreeNode[];
}

export interface XmlHistoryEntry {
  id: string;
  raw: string;
  preview: string;
  createdAt: number;
}

export interface XmlConvertOptions {
  includeAttributes?: boolean;
}

export type XmlOutputTarget = "tree" | "json" | "yaml" | "csv" | "html";

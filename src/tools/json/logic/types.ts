export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface ParseResult extends Result<JsonValue> {
  errorLine?: number;
  errorColumn?: number;
  errorOffset?: number;
  errorSnippet?: string;
}

export interface JsonTreeNode {
  id: string;
  key: string;
  label: string;
  type: "object" | "array" | "string" | "number" | "boolean" | "null";
  valuePreview: string;
  path: string;
  children?: JsonTreeNode[];
}

export interface HistoryEntry {
  id: string;
  raw: string;
  preview: string;
  createdAt: number;
}

export type CodeTarget = "typescript" | "java" | "cpp" | "rust";

import type { CodeTarget, JsonArray, JsonObject, JsonValue, Result } from "./types";

interface FieldDefinition {
  sourceKey: string;
  safeName: string;
  typeName: string;
  needsRename: boolean;
}

interface GeneratedType {
  name: string;
  fields: FieldDefinition[];
}

interface GenerationState {
  types: GeneratedType[];
  objectNames: Set<string>;
}

const RESERVED: Record<CodeTarget, Set<string>> = {
  typescript: new Set(["string", "number", "package", "interface", "type"]),
  java: new Set(["class", "package", "public", "private", "protected"]),
  cpp: new Set(["class", "struct", "template", "namespace"]),
  rust: new Set(["struct", "type", "crate", "mod"]),
};

function toPascalCase(value: string): string {
  const cleaned = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim();
  const tokens = cleaned ? cleaned.split(/\s+/) : ["Root"];
  return tokens.map((token) => token.charAt(0).toUpperCase() + token.slice(1)).join("");
}

function toCamelCase(value: string): string {
  const pascal = toPascalCase(value);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

function safeIdentifier(name: string, target: CodeTarget): string {
  const base = toCamelCase(name).replace(/^[^a-zA-Z_]+/, "");
  const normalized = base || "fieldValue";
  if (RESERVED[target].has(normalized)) {
    return `${normalized}Value`;
  }
  return normalized;
}

function uniqueTypeName(baseName: string, state: GenerationState): string {
  let candidate = toPascalCase(baseName) || "Root";
  let index = 2;
  while (state.objectNames.has(candidate)) {
    candidate = `${toPascalCase(baseName)}${index}`;
    index += 1;
  }
  state.objectNames.add(candidate);
  return candidate;
}

function fallbackArrayType(target: CodeTarget): string {
  switch (target) {
    case "java":
      return "Object";
    case "cpp":
      return "std::string";
    case "rust":
      return "serde_json::Value";
    default:
      return "unknown";
  }
}

function inferScalarSignature(value: JsonValue): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value;
}

function inferArrayType(
  value: JsonArray,
  nameHint: string,
  state: GenerationState,
  target: CodeTarget,
): string {
  if (value.length === 0) {
    switch (target) {
      case "java":
        return "List<Object>";
      case "cpp":
        return "std::vector<std::string>";
      case "rust":
        return "Vec<serde_json::Value>";
      default:
        return "unknown[]";
    }
  }

  const firstType = inferType(value[0], `${nameHint}Item`, state, target);
  const compatible = value.every(
    (item) => inferScalarSignature(item) === inferScalarSignature(value[0]),
  );
  const itemType = compatible ? firstType : fallbackArrayType(target);

  switch (target) {
    case "java":
      return `List<${itemType}>`;
    case "cpp":
      return `std::vector<${itemType}>`;
    case "rust":
      return `Vec<${itemType}>`;
    default:
      return `${itemType}[]`;
  }
}

function inferType(
  value: JsonValue,
  nameHint: string,
  state: GenerationState,
  target: CodeTarget,
): string {
  if (value === null) {
    switch (target) {
      case "java":
        return "Object";
      case "cpp":
        return "std::nullptr_t";
      case "rust":
        return "Option<serde_json::Value>";
      default:
        return "null";
    }
  }

  if (Array.isArray(value)) {
    return inferArrayType(value, nameHint, state, target);
  }

  if (typeof value === "object") {
    const typeName = uniqueTypeName(nameHint, state);
    const fields = Object.entries(value as JsonObject).map(([key, child]) => {
      const safeName = safeIdentifier(key, target);
      return {
        sourceKey: key,
        safeName,
        typeName: inferType(child, key, state, target),
        needsRename: safeName !== key,
      };
    });

    state.types.push({
      name: typeName,
      fields,
    });
    return typeName;
  }

  switch (typeof value) {
    case "string":
      if (target === "rust") {
        return "String";
      }
      if (target === "cpp") {
        return "std::string";
      }
      if (target === "java") {
        return "String";
      }
      return "string";
    case "number":
      return target === "java"
        ? "Double"
        : target === "cpp"
          ? "double"
          : target === "rust"
            ? "f64"
            : "number";
    case "boolean":
      return target === "rust" ? "bool" : target === "java" ? "Boolean" : "boolean";
    default:
      return "unknown";
  }
}

function renderTypeScript(types: GeneratedType[], rootType: string, aliasName: string): string {
  const hasRootObject = types.some((type) => type.name === rootType);
  const blocks = types.map((type) => {
    const body = type.fields
      .map((field) => {
        const renameNote = field.needsRename ? ` // source: ${field.sourceKey}` : "";
        return `  ${field.safeName}: ${field.typeName};${renameNote}`;
      })
      .join("\n");
    return `export interface ${type.name} {\n${body}\n}`;
  });

  const content = blocks.reverse().join("\n\n");
  return hasRootObject ? content : `${content}\n\nexport type ${aliasName} = ${rootType};`;
}

function renderJava(types: GeneratedType[], rootType: string, className: string): string {
  const rootObject = types.find((type) => type.name === rootType);
  const nestedTypes = types.filter((type) => type.name !== rootType);
  const rootFields = rootObject
    ? rootObject.fields
        .map((field) => {
          const renameNote = field.needsRename ? ` // source: ${field.sourceKey}` : "";
          return `  public ${field.typeName} ${field.safeName};${renameNote}`;
        })
        .join("\n")
    : `  public ${rootType} data;`;
  const nestedBlocks = nestedTypes
    .map((type) => {
      const body = type.fields
        .map((field) => {
          const renameNote = field.needsRename ? ` // source: ${field.sourceKey}` : "";
          return `    public ${field.typeName} ${field.safeName};${renameNote}`;
        })
        .join("\n");
      return `  public static class ${type.name} {\n${body}\n  }`;
    })
    .reverse()
    .join("\n\n");

  const resolvedClassName = className === "Root" ? "RootModel" : className;
  return [
    "import java.util.List;",
    "",
    `public class ${resolvedClassName} {`,
    rootFields,
    nestedBlocks ? `\n${nestedBlocks}` : "",
    "}",
  ].join("\n");
}

function renderCpp(types: GeneratedType[], rootType: string, aliasName: string): string {
  const hasRootObject = types.some((type) => type.name === rootType);
  const blocks = types.map((type) => {
    const body = type.fields
      .map((field) => {
        const renameNote = field.needsRename ? ` // source: ${field.sourceKey}` : "";
        return `  ${field.typeName} ${field.safeName};${renameNote}`;
      })
      .join("\n");
    return `struct ${type.name} {\n${body}\n};`;
  });

  const content = blocks.reverse().join("\n\n");
  return hasRootObject
    ? `#include <string>\n#include <vector>\n\n${content}`
    : `#include <string>\n#include <vector>\n\n${content}\n\nusing ${aliasName} = ${rootType};`;
}

function renderRust(types: GeneratedType[], rootType: string, aliasName: string): string {
  const hasRootObject = types.some((type) => type.name === rootType);
  const blocks = types.map((type) => {
    const body = type.fields
      .map((field) => {
        const renameAttr = field.needsRename ? `  #[serde(rename = "${field.sourceKey}")]\n` : "";
        return `${renameAttr}  pub ${field.safeName}: ${field.typeName},`;
      })
      .join("\n");
    return `#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${type.name} {\n${body}\n}`;
  });

  const content = blocks.reverse().join("\n\n");
  return hasRootObject
    ? `use serde::{Deserialize, Serialize};\n\n${content}`
    : `use serde::{Deserialize, Serialize};\n\n${content}\n\npub type ${aliasName} = ${rootType};`;
}

export function generateCode(
  value: JsonValue,
  target: CodeTarget,
  rootName = "Root",
): Result<string> {
  const state: GenerationState = {
    types: [],
    objectNames: new Set<string>(),
  };

  const normalizedRoot = toPascalCase(rootName.trim() || "Root") || "Root";
  const rootType = inferType(value, normalizedRoot, state, target);

  if (state.types.length === 0) {
    return {
      ok: true,
      data: `// Root primitive type\n${rootType}`,
    };
  }

  const code =
    target === "typescript"
      ? renderTypeScript(state.types, rootType, normalizedRoot)
      : target === "java"
        ? renderJava(state.types, rootType, normalizedRoot)
        : target === "cpp"
          ? renderCpp(state.types, rootType, normalizedRoot)
          : renderRust(state.types, rootType, normalizedRoot);

  return {
    ok: true,
    data: code,
  };
}

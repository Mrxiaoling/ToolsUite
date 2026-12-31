export const classRelationArrowOptions = [
  "<|--",
  "--|>",
  "*--",
  "--*",
  "o--",
  "--o",
  "..|>",
  "<|..",
  "..>",
  "<..",
  "-->",
  "<--",
  "--",
  ".."
] as const;

export type ClassRelationArrow = (typeof classRelationArrowOptions)[number];

export interface MermaidClassNode {
  id: string;
  stereotype: string;
  members: string[];
  methods: string[];
}

export interface MermaidClassRelation {
  id: string;
  from: string;
  to: string;
  arrow: ClassRelationArrow;
  label: string;
}

export interface MermaidClassDiagramModel {
  header: "classDiagram";
  classes: MermaidClassNode[];
  relations: MermaidClassRelation[];
}

export interface MermaidClassParseError {
  line?: number;
  message: string;
}

export type MermaidClassParseResult =
  | { ok: true; data: MermaidClassDiagramModel }
  | { ok: false; error: MermaidClassParseError };

const CLASS_HEADER_PATTERN = /^\s*classDiagram\b/i;
const CLASS_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const CLASS_RELATION_PATTERN = new RegExp(
  `^(?<from>[A-Za-z0-9_-]+)\\s*(?:"[^"]+"\\s*)?(?<arrow>${[...classRelationArrowOptions]
    .sort((left, right) => right.length - left.length)
    .map((item) => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|")})\\s*(?:"[^"]+"\\s*)?(?<to>[A-Za-z0-9_-]+)(?:\\s*:\\s*(?<label>.+))?$`
);
const SIMPLE_CLASS_PATTERN = /^class\s+(?<id>[A-Za-z0-9_-]+)\s*(?<open>\{)?$/i;
const STEREOTYPE_DECLARATION_PATTERN = /^<<(?<stereotype>[^>]+)>>\s+(?<id>[A-Za-z0-9_-]+)$/;
const MEMBER_PATTERN = /^(?<id>[A-Za-z0-9_-]+)\s*:\s*(?<content>.+)$/;

function cloneClassNode(node: MermaidClassNode): MermaidClassNode {
  return {
    id: node.id,
    stereotype: node.stereotype,
    members: [...node.members],
    methods: [...node.methods]
  };
}

function ensureClassNode(classes: MermaidClassNode[], id: string) {
  let current = classes.find((item) => item.id === id);
  if (!current) {
    current = {
      id,
      stereotype: "",
      members: [],
      methods: []
    };
    classes.push(current);
  }
  return current;
}

function pushUnique(values: string[], value: string) {
  const trimmed = value.trim();
  if (!trimmed || values.includes(trimmed)) {
    return;
  }
  values.push(trimmed);
}

function isMethodSignature(value: string) {
  return /\([^)]*\)/.test(value);
}

function normalizeClassId(raw: string) {
  const trimmed = raw.trim();
  return CLASS_ID_PATTERN.test(trimmed) ? trimmed : null;
}

export function createClassNodeId(nodes: MermaidClassNode[]) {
  let index = nodes.length + 1;
  while (nodes.some((node) => node.id === `Class${index}`)) {
    index += 1;
  }
  return `Class${index}`;
}

export function createClassRelationId(relations: MermaidClassRelation[]) {
  let index = relations.length + 1;
  while (relations.some((relation) => relation.id === `relation-${index}`)) {
    index += 1;
  }
  return `relation-${index}`;
}

export function parseClassDiagram(code: string): MermaidClassParseResult {
  const source = code.replace(/\r\n?/g, "\n");
  const lines = source.split("\n");

  const classes: MermaidClassNode[] = [];
  const relations: MermaidClassRelation[] = [];

  let headerLineIndex = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim() ?? "";
    if (!trimmed || trimmed.startsWith("%%")) {
      continue;
    }

    if (!CLASS_HEADER_PATTERN.test(trimmed)) {
      return {
        ok: false,
        error: {
          line: index + 1,
          message: "本地可视编辑仅支持以 classDiagram 开头的 Mermaid 类图源码。"
        }
      };
    }

    headerLineIndex = index;
    break;
  }

  if (headerLineIndex === -1) {
    return {
      ok: false,
      error: {
        message: "没有找到可编辑的 classDiagram 声明。"
      }
    };
  }

  let currentBlockClass: MermaidClassNode | null = null;

  for (let index = headerLineIndex + 1; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim() ?? "";
    if (!trimmed || trimmed.startsWith("%%")) {
      continue;
    }

    if (currentBlockClass) {
      if (trimmed === "}") {
        currentBlockClass = null;
        continue;
      }

      const stereotypeMatch = trimmed.match(/^<<(?<stereotype>[^>]+)>>$/);
      if (stereotypeMatch?.groups?.stereotype) {
        currentBlockClass.stereotype = stereotypeMatch.groups.stereotype.trim();
        continue;
      }

      if (isMethodSignature(trimmed)) {
        pushUnique(currentBlockClass.methods, trimmed);
      } else {
        pushUnique(currentBlockClass.members, trimmed);
      }
      continue;
    }

    const relationMatch = trimmed.match(CLASS_RELATION_PATTERN);
    if (relationMatch?.groups) {
      const fromId = normalizeClassId(relationMatch.groups.from ?? "");
      const toId = normalizeClassId(relationMatch.groups.to ?? "");
      const arrow = relationMatch.groups.arrow as ClassRelationArrow | undefined;
      if (!fromId || !toId || !arrow) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的类关系声明。"
          }
        };
      }

      ensureClassNode(classes, fromId);
      ensureClassNode(classes, toId);
      relations.push({
        id: createClassRelationId(relations),
        from: fromId,
        to: toId,
        arrow,
        label: (relationMatch.groups.label ?? "").trim()
      });
      continue;
    }

    const stereotypeDeclarationMatch = trimmed.match(STEREOTYPE_DECLARATION_PATTERN);
    if (stereotypeDeclarationMatch?.groups) {
      const classId = normalizeClassId(stereotypeDeclarationMatch.groups.id ?? "");
      if (!classId) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的类名。"
          }
        };
      }

      const node = ensureClassNode(classes, classId);
      node.stereotype = stereotypeDeclarationMatch.groups.stereotype?.trim() ?? "";
      continue;
    }

    const classMatch = trimmed.match(SIMPLE_CLASS_PATTERN);
    if (classMatch?.groups?.id) {
      const classId = normalizeClassId(classMatch.groups.id);
      if (!classId) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的类声明。"
          }
        };
      }

      const node = ensureClassNode(classes, classId);
      if (classMatch.groups.open === "{") {
        currentBlockClass = node;
      }
      continue;
    }

    const memberMatch = trimmed.match(MEMBER_PATTERN);
    if (memberMatch?.groups) {
      const classId = normalizeClassId(memberMatch.groups.id ?? "");
      const content = (memberMatch.groups.content ?? "").trim();
      if (!classId || !content) {
        return {
          ok: false,
          error: {
            line: index + 1,
            message: "存在无法识别的类成员声明。"
          }
        };
      }

      const node = ensureClassNode(classes, classId);
      if (isMethodSignature(content)) {
        pushUnique(node.methods, content);
      } else {
        pushUnique(node.members, content);
      }
      continue;
    }

    return {
      ok: false,
      error: {
        line: index + 1,
        message: "当前本地类图编辑暂不支持这条 Mermaid 语法。"
      }
    };
  }

  return {
    ok: true,
    data: {
      header: "classDiagram",
      classes: classes.map(cloneClassNode),
      relations
    }
  };
}

export function stringifyClassDiagram(model: MermaidClassDiagramModel) {
  const lines: string[] = [model.header];

  for (const node of model.classes) {
    if (!node.stereotype && node.members.length === 0 && node.methods.length === 0) {
      lines.push(`  class ${node.id}`);
      continue;
    }

    lines.push(`  class ${node.id} {`);
    if (node.stereotype.trim()) {
      lines.push(`    <<${node.stereotype.trim()}>>`);
    }
    for (const member of node.members) {
      lines.push(`    ${member}`);
    }
    for (const method of node.methods) {
      lines.push(`    ${method}`);
    }
    lines.push("  }");
  }

  for (const relation of model.relations) {
    const labelSegment = relation.label.trim() ? ` : ${relation.label.trim()}` : "";
    lines.push(`  ${relation.from} ${relation.arrow} ${relation.to}${labelSegment}`);
  }

  return lines.join("\n");
}

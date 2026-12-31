import { describe, expect, it } from "vitest";
import {
  createClassNodeId,
  createClassRelationId,
  parseClassDiagram,
  stringifyClassDiagram
} from "./mermaid-class";

describe("mermaid-class", () => {
  it("parses class blocks, members, methods, stereotypes, and relations", () => {
    const result = parseClassDiagram(`classDiagram
  <<Interface>> Gateway
  class Service {
    <<service>>
    +id: string
    +save()
  }
  Gateway <|-- Service : implements
  Service --> Repository : uses
  Repository : +findById(id)
`);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.data.classes).toEqual([
      {
        id: "Gateway",
        stereotype: "Interface",
        members: [],
        methods: []
      },
      {
        id: "Service",
        stereotype: "service",
        members: ["+id: string"],
        methods: ["+save()"]
      },
      {
        id: "Repository",
        stereotype: "",
        members: [],
        methods: ["+findById(id)"]
      }
    ]);
    expect(result.data.relations).toEqual([
      {
        id: "relation-1",
        from: "Gateway",
        to: "Service",
        arrow: "<|--",
        label: "implements"
      },
      {
        id: "relation-2",
        from: "Service",
        to: "Repository",
        arrow: "-->",
        label: "uses"
      }
    ]);
  });

  it("stringifies a class diagram model into Mermaid code", () => {
    const code = stringifyClassDiagram({
      header: "classDiagram",
      classes: [
        {
          id: "Service",
          stereotype: "service",
          members: ["+id: string"],
          methods: ["+save()"]
        },
        {
          id: "Repository",
          stereotype: "",
          members: [],
          methods: []
        }
      ],
      relations: [
        {
          id: "relation-1",
          from: "Service",
          to: "Repository",
          arrow: "-->",
          label: "uses"
        }
      ]
    });

    expect(code).toContain("classDiagram");
    expect(code).toContain("class Service {");
    expect(code).toContain("<<service>>");
    expect(code).toContain("Service --> Repository : uses");
  });

  it("returns an error for unsupported syntax", () => {
    const result = parseClassDiagram(`classDiagram
  note for Service "unsupported"
`);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }

    expect(result.error.line).toBe(2);
    expect(result.error.message).toContain("暂不支持");
  });

  it("creates stable ids for new classes and relations", () => {
    const parsed = parseClassDiagram(`classDiagram
  class Class1
  Class1 --> Class2
`);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    expect(createClassNodeId(parsed.data.classes)).toBe("Class3");
    expect(createClassRelationId(parsed.data.relations)).toBe("relation-2");
  });
});

import { describe, expect, it } from "vitest";
import {
  createFlowchartEdgeId,
  createFlowchartNodeId,
  parseFlowchart,
  stringifyFlowchart
} from "./mermaid-flowchart";

describe("mermaid-flowchart", () => {
  it("parses a basic flowchart into editable nodes and edges", () => {
    const result = parseFlowchart(`flowchart TD
  A[Start] -->|Yes| B{Check}
  B --> C((Done))`);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.data.direction).toBe("TD");
    expect(result.data.nodes.map((node) => [node.id, node.shape])).toEqual([
      ["A", "rect"],
      ["B", "diamond"],
      ["C", "circle"]
    ]);
    expect(result.data.edges).toEqual([
      {
        id: "edge-1",
        from: "A",
        to: "B",
        label: "Yes",
        arrow: "-->"
      },
      {
        id: "edge-2",
        from: "B",
        to: "C",
        label: "",
        arrow: "-->"
      }
    ]);
  });

  it("parses inline edge labels used by Mermaid flowcharts", () => {
    const result = parseFlowchart(`flowchart TD
  B -- 否 --> C{停天线空窗 > 500ms?}`);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.data.nodes.map((node) => [node.id, node.shape, node.label])).toEqual([
      ["B", "rect", "B"],
      ["C", "diamond", "停天线空窗 > 500ms?"]
    ]);
    expect(result.data.edges).toEqual([
      {
        id: "edge-1",
        from: "B",
        to: "C",
        label: "否",
        arrow: "-->"
      }
    ]);
  });

  it("supports standalone nodes when generating Mermaid code", () => {
    const code = stringifyFlowchart({
      header: "flowchart",
      direction: "LR",
      nodes: [
        { id: "A", label: "Start", shape: "rect" },
        { id: "B", label: "Round", shape: "round" },
        { id: "C", label: "Read Input", shape: "io" }
      ],
      edges: []
    });

    expect(code).toContain("flowchart LR");
    expect(code).toContain("A[Start]");
    expect(code).toContain("B(Round)");
    expect(code).toContain("C[/Read Input/]");
  });

  it("returns an error when unsupported flowchart syntax is used", () => {
    const result = parseFlowchart(`flowchart TD
  subgraph Demo
    A --> B
  end`);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }

    expect(result.error.line).toBe(2);
    expect(result.error.message).toContain("暂不支持");
  });

  it("creates stable ids for new nodes and edges", () => {
    const parsed = parseFlowchart(`graph TD
  N1 --> N2`);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    expect(createFlowchartNodeId(parsed.data.nodes)).toBe("N3");
    expect(createFlowchartEdgeId(parsed.data.edges)).toBe("edge-2");
  });
});

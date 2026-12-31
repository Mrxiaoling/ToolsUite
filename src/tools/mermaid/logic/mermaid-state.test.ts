import { describe, expect, it } from "vitest";
import {
  createStateNodeId,
  createStateTransitionId,
  parseStateDiagram,
  stringifyStateDiagram
} from "./mermaid-state";

describe("mermaid-state", () => {
  it("parses states, direction, and transitions", () => {
    const result = parseStateDiagram(`stateDiagram-v2
  direction LR
  [*] --> Idle
  Idle --> Running : start
  Running --> Idle : stop
  state Done
`);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.data.direction).toBe("LR");
    expect(result.data.states).toEqual([
      { id: "[*]" },
      { id: "Idle" },
      { id: "Running" },
      { id: "Done" }
    ]);
    expect(result.data.transitions).toEqual([
      {
        id: "transition-1",
        from: "[*]",
        to: "Idle",
        label: ""
      },
      {
        id: "transition-2",
        from: "Idle",
        to: "Running",
        label: "start"
      },
      {
        id: "transition-3",
        from: "Running",
        to: "Idle",
        label: "stop"
      }
    ]);
  });

  it("stringifies a state diagram model into Mermaid code", () => {
    const code = stringifyStateDiagram({
      header: "stateDiagram-v2",
      direction: "TB",
      states: [{ id: "[*]" }, { id: "Idle" }, { id: "Running" }, { id: "Done" }],
      transitions: [
        {
          id: "transition-1",
          from: "[*]",
          to: "Idle",
          label: ""
        },
        {
          id: "transition-2",
          from: "Idle",
          to: "Running",
          label: "start"
        }
      ]
    });

    expect(code).toContain("stateDiagram-v2");
    expect(code).toContain("direction TB");
    expect(code).toContain("[*] --> Idle");
    expect(code).toContain("Idle --> Running : start");
  });

  it("returns an error for unsupported syntax", () => {
    const result = parseStateDiagram(`stateDiagram-v2
  state Processing {
    [*] --> Inner
  }
`);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }

    expect(result.error.line).toBe(2);
    expect(result.error.message).toContain("暂不支持");
  });

  it("creates stable ids for new states and transitions", () => {
    const parsed = parseStateDiagram(`stateDiagram-v2
  [*] --> State1
`);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }

    expect(createStateNodeId(parsed.data.states)).toBe("State2");
    expect(createStateTransitionId(parsed.data.transitions)).toBe("transition-2");
  });
});

import { describe, expect, it } from "vitest";
import {
  buildKrokiUrl,
  buildMermaidLiveUrl,
  buildMarkdownImageLink,
  buildMermaidInkUrl,
  extractMermaidErrorMeta,
  extractGistId,
  mermaidExamples
} from "./mermaid-utils";
import { parseAndSanitizeSvg } from "./svg-sanitize";

describe("mermaid-utils", () => {
  it("provides built-in examples", () => {
    expect(mermaidExamples.length).toBeGreaterThanOrEqual(10);
    expect(mermaidExamples[0]?.code).toContain("flowchart TD");
  });

  it("builds a mermaid.ink url", () => {
    const url = buildMermaidInkUrl("graph TD\nA-->B", "default");
    expect(url.startsWith("https://mermaid.ink/img/pako:")).toBe(true);
    expect(url.includes(" ")).toBe(false);
  });

  it("builds a kroki url", () => {
    const url = buildKrokiUrl("graph TD\nA-->B");
    expect(url.startsWith("https://kroki.io/mermaid/svg/")).toBe(true);
    expect(url.includes("+")).toBe(false);
    expect(url.includes("/")).toBe(true);
  });

  it("builds a mermaid.live url", () => {
    const url = buildMermaidLiveUrl("classDiagram\nA --> B", "default");
    expect(url.startsWith("https://mermaid.live/edit#pako:")).toBe(true);
    expect(url.includes(" ")).toBe(false);
  });

  it("builds a markdown image link", () => {
    expect(buildMarkdownImageLink("https://example.com/demo.svg", "Demo")).toBe(
      "![Demo](https://example.com/demo.svg)"
    );
  });

  it("extracts gist ids from urls or raw ids", () => {
    expect(extractGistId("https://gist.github.com/ling/0123456789abcdef0123")).toBe("0123456789abcdef0123");
    expect(extractGistId("0123456789abcdef0123")).toBe("0123456789abcdef0123");
    expect(extractGistId("https://example.com/demo")).toBeUndefined();
  });

  it("extracts mermaid parse error locations from detailed errors", () => {
    const error = {
      str: "Parse error on line 2:\nA -->\n----^\nExpecting token",
      hash: {
        loc: {
          first_line: 2,
          first_column: 4
        }
      }
    };

    expect(extractMermaidErrorMeta(error, "flowchart TD\nA -->")).toEqual({
      line: 2,
      column: 5,
      message: "Parse error on line 2:",
      snippet: "A -->",
      pointer: "    ^"
    });
  });

  it("sanitizes scripts and inline handlers from parsed SVG", () => {
    const dirtySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" onload="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)"><rect width="50" height="50" onclick="alert(4)"/></a></svg>`;
    const clean = parseAndSanitizeSvg(dirtySvg);
    expect(clean).not.toBeNull();
    expect(clean?.querySelector("script")).toBeNull();
    expect(clean?.getAttribute("onload")).toBeNull();
    expect(clean?.querySelector("rect")?.getAttribute("onclick")).toBeNull();
    expect(clean?.querySelector("a")?.getAttribute("href")).toBeNull();
  });
});

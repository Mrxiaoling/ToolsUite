import { describe, expect, it } from "vitest";
import { convertDrawioXmlToMermaid } from "./drawio-to-mermaid";

const simpleDrawioXml = `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="app.diagrams.net">
  <diagram id="page-1" name="Page-1">
    <mxGraphModel>
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="2" value="开始" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="120" y="60" width="120" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="3" value="判断" style="rhombus;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="120" y="180" width="120" height="80" as="geometry"/>
        </mxCell>
        <mxCell id="4" value="结束" style="ellipse;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="120" y="320" width="80" height="80" as="geometry"/>
        </mxCell>
        <mxCell id="5" value="是" style="endArrow=classic;html=1;" edge="1" parent="1" source="2" target="3">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="6" value="" style="endArrow=classic;html=1;dashed=1;" edge="1" parent="1" source="3" target="4">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;

const edgeLabelDrawioXml = `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="app.diagrams.net">
  <diagram id="page-1" name="Page-1">
    <mxGraphModel>
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="2" value="开始" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="80" y="60" width="120" height="60" as="geometry"/>
        </mxCell>
        <mxCell id="3" value="判断" style="rhombus;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="80" y="180" width="120" height="80" as="geometry"/>
        </mxCell>
        <mxCell id="4" value="结束" style="ellipse;whiteSpace=wrap;html=1;" vertex="1" parent="1">
          <mxGeometry x="80" y="320" width="80" height="80" as="geometry"/>
        </mxCell>
        <mxCell id="5" value="" style="endArrow=classic;html=1;" edge="1" parent="1" source="2" target="3">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="6" value="" style="endArrow=classic;html=1;" edge="1" parent="1" source="3" target="4">
          <mxGeometry relative="1" as="geometry"/>
        </mxCell>
        <mxCell id="7" value="YES" style="edgeLabel;html=1;align=center;verticalAlign=middle;resizable=0;" vertex="1" connectable="0" parent="6">
          <mxGeometry x="-0.1" relative="1" as="geometry">
            <mxPoint x="4" y="2" as="offset"/>
          </mxGeometry>
        </mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;

describe("drawio-to-mermaid", () => {
  it("converts a simple draw.io flowchart to Mermaid", () => {
    const result = convertDrawioXmlToMermaid(simpleDrawioXml);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.code).toContain("flowchart TD");
    expect(result.code).toContain("|是|");
    expect(result.code).toContain("-.->");
    expect(result.model.nodes).toHaveLength(3);
  });

  it("rejects unsupported advanced shapes", () => {
    const xml = simpleDrawioXml.replace('style="rounded=1;whiteSpace=wrap;html=1;"', 'style="shape=swimlane;html=1;"');
    const result = convertDrawioXmlToMermaid(xml);
    expect(result.ok).toBe(false);
  });

  it("treats edge label child cells as edge labels instead of standalone nodes", () => {
    const result = convertDrawioXmlToMermaid(edgeLabelDrawioXml);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.model.nodes).toHaveLength(3);
    expect(result.model.edges.some((item) => item.label === "YES")).toBe(true);
    expect(result.model.nodes.some((item) => item.label === "YES")).toBe(false);
    expect(result.code).toContain("|YES|");
  });
});

import { deflate } from "pako";

export type MermaidTheme = "default" | "neutral" | "forest" | "dark";

export type RasterSizeMode = "auto" | "width" | "height";

export interface MermaidExample {
  id: string;
  title: string;
  titleEn: string;
  description: string;
  code: string;
}

export interface MermaidErrorMeta {
  line?: number;
  column?: number;
  message: string;
  snippet: string;
  pointer: string;
}

const utf8Encoder = new TextEncoder();

export const mermaidExamples: MermaidExample[] = [
  {
    id: "flowchart",
    title: "流程图",
    titleEn: "Flowchart",
    description: "适合业务流、固件启动流和状态判断路径。",
    code: `flowchart TD
  A[需求确认] --> B{进入开发}
  B -->|前端| C[实现页面]
  B -->|后端| D[补充接口]
  C --> E[联调验证]
  D --> E
  E --> F[交付测试]`
  },
  {
    id: "sequence",
    title: "时序图",
    titleEn: "Sequence",
    description: "适合描述调用链、协议帧交互与消息顺序。",
    code: `sequenceDiagram
  participant U as Host PC
  participant A as MCU Firmware
  participant S as Flash Driver
  U->>A: CMD_WRITE_FRAME (CRC16)
  A->>S: Program Sector
  S-->>A: ACK_OK
  A-->>U: RSP_WRITE_DONE`
  },
  {
    id: "class",
    title: "类图",
    titleEn: "Class",
    description: "适合表达模块结构、接口关系与继承。",
    code: `classDiagram
  class Transport {
    <<interface>>
    +open()
    +write(bytes)
    +close()
  }
  class SerialTransport {
    +baudRate: number
    +open()
    +write(bytes)
  }
  Transport <|.. SerialTransport : implements`
  },
  {
    id: "state",
    title: "状态图",
    titleEn: "State",
    description: "适合表达有限状态机与事件驱动转换。",
    code: `stateDiagram-v2
  [*] --> Idle
  Idle --> Connecting: connect()
  Connecting --> Connected: handshake_ok
  Connecting --> Error: timeout
  Connected --> Recording: start_record
  Recording --> Connected: stop_record
  Error --> Idle: reset`
  },
  {
    id: "er",
    title: "ER 图",
    titleEn: "ER Diagram",
    description: "Entity relationship structure for tables and references.",
    code: `erDiagram
  DEVICE ||--o{ SESSION : opens
  SESSION ||--|{ LOG_CHUNK : records
  DEVICE {
    string serial_no
    string mcu_model
  }
  SESSION {
    string id
    string transport
  }
  LOG_CHUNK {
    int seq
    int byte_len
  }`
  },
  {
    id: "journey",
    title: "用户旅程",
    titleEn: "User Journey",
    description: "Experience steps with sentiment scores.",
    code: `journey
  title Firmware Bring-up Flow
  section Flashing
    Build ELF & Map: 5: Engineer
    Flash via SWD: 4: Engineer, Probe
  section Debugging
    Capture RTT Logs: 5: Engineer, App
    Plot Telemetry: 5: Engineer, App`
  },
  {
    id: "gantt",
    title: "甘特图",
    titleEn: "Gantt",
    description: "Task planning, scheduling, and dependency tracking.",
    code: `gantt
  title Firmware Release Schedule
  dateFormat  YYYY-MM-DD
  section Bring-up
  Bootloader & Clock     :done, des1, 2026-04-10, 2d
  Peripheral Drivers     :active, des2, 2026-04-12, 3d
  section Validation
  Loopback Stress Test   :impl1, after des1, 3d
  Map Budget Sign-off    :impl2, after des2, 4d`
  },
  {
    id: "gitgraph",
    title: "Git 分支图",
    titleEn: "Git Graph",
    description: "Branch evolution and merge history.",
    code: `gitGraph
  commit id: "init"
  branch feature/rtt-viewer
  checkout feature/rtt-viewer
  commit id: "add probe-rs"
  commit id: "add recorder"
  checkout main
  merge feature/rtt-viewer
  commit id: "release v1.0"`
  },
  {
    id: "pie",
    title: "饼图",
    titleEn: "Pie",
    description: "Share breakdown for Flash memory usage.",
    code: `pie title Flash Usage Breakdown
  "Application (.text)" : 42
  "RTOS & Drivers" : 26
  "Read-Only Assets (.rodata)" : 20
  "Initialized Data (.data)" : 12`
  },
  {
    id: "mindmap",
    title: "思维导图",
    titleEn: "Mindmap",
    description: "Brainstorming and knowledge structure overview.",
    code: `mindmap
  root((EmbeddedUtils))
    Debug
      RTT Viewer
      Serial Monitor
      Waveform Plotter
    Firmware
      Bin Toolkit
      Map Visualizer
    Diagrams
      Mermaid
      Draw.io
      Offline Flow`
  },
  {
    id: "requirement",
    title: "需求图",
    titleEn: "Requirement",
    description: "Requirements, risk, and verification relationships.",
    code: `requirementDiagram
  requirement tool_preview {
    id: REQ-1
    text: Mermaid preview must update in real time
    risk: medium
    verifymethod: test
  }

  functionalRequirement export_png {
    id: REQ-2
    text: PNG export must be available
    risk: low
    verifymethod: demo
  }

  tool_preview - contains -> export_png`
  },
  {
    id: "timeline",
    title: "时间线",
    titleEn: "Timeline",
    description: "Milestones and version evolution.",
    code: `timeline
  title Firmware Milestone Timeline
  2026-04-10 : Board Bring-up
  2026-04-14 : HAL & DMA Integration
  2026-04-18 : RTT & Waveform Telemetry
  2026-04-22 : Production Release`
  },
  {
    id: "c4",
    title: "C4 架构图",
    titleEn: "C4 Context",
    description: "System context and external collaboration view.",
    code: `C4Context
  title EmbeddedUtils System Context
  Person(dev, "Firmware Engineer")
  System(app, "EmbeddedUtils", "Tauri + React + Rust")
  System_Ext(probe, "Debug Probe", "SWD / JTAG / UART")
  System_Ext(kroki, "Kroki / Mermaid.live", "Optional share links")
  Rel(dev, app, "Debugs & designs")
  Rel(app, probe, "Streams RTT & Serial")
  Rel(app, kroki, "Generates share links")`
  }
];

export const mermaidThemeOptions: Array<{ label: string; value: MermaidTheme }> = [
  { label: "Default", value: "default" },
  { label: "Neutral", value: "neutral" },
  { label: "Forest", value: "forest" },
  { label: "Dark", value: "dark" }
];

export const flowchartCurveOptions = ["basis", "bumpX", "cardinal", "catmullRom", "linear", "monotoneX", "step"] as const;

function encodeUrlSafeBase64(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 8192;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(index, index + chunkSize));
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function buildMermaidInkUrl(code: string, theme: MermaidTheme, format: "img" | "svg" = "img") {
  const payload = JSON.stringify({
    code,
    mermaid: {
      theme
    }
  });
  const compressed = deflate(utf8Encoder.encode(payload), { level: 9 });
  return `https://mermaid.ink/${format}/pako:${encodeUrlSafeBase64(compressed)}`;
}

export function buildKrokiUrl(code: string, format: "svg" | "png" = "svg") {
  const compressed = deflate(utf8Encoder.encode(code), { level: 9 });
  return `https://kroki.io/mermaid/${format}/${encodeUrlSafeBase64(compressed)}`;
}

export function buildMermaidLiveUrl(code: string, theme: MermaidTheme) {
  const payload = JSON.stringify({
    code,
    mermaid: {
      theme
    }
  });
  const compressed = deflate(utf8Encoder.encode(payload), { level: 9 });
  return `https://mermaid.live/edit#pako:${encodeUrlSafeBase64(compressed)}`;
}

export function buildMarkdownImageLink(url: string, altText = "Mermaid diagram") {
  return `![${altText}](${url})`;
}

export function extractGistId(input: string) {
  const normalized = input.trim();
  if (!normalized) {
    return undefined;
  }

  if (/^[0-9a-f]{20,}$/i.test(normalized)) {
    return normalized;
  }

  const match = normalized.match(/gist\.github\.com\/(?:[^/]+\/)?([0-9a-f]{20,})/i);
  return match?.[1];
}

export function extractMermaidErrorMeta(error: unknown, source: string): MermaidErrorMeta {
  const errorRecord = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : undefined;
  const text =
    typeof errorRecord?.str === "string"
      ? errorRecord.str
      : error instanceof Error
        ? error.message
        : String(error ?? "Mermaid 解析失败");
  const hash = errorRecord?.hash;
  const hashRecord = typeof hash === "object" && hash !== null ? (hash as Record<string, unknown>) : undefined;
  const loc = typeof hashRecord?.loc === "object" && hashRecord.loc !== null ? (hashRecord.loc as Record<string, unknown>) : undefined;

  const lineFromLoc = typeof loc?.first_line === "number" ? loc.first_line : undefined;
  const lineFromHash = typeof hashRecord?.line === "number" ? hashRecord.line + 1 : undefined;
  const columnFromLoc = typeof loc?.first_column === "number" ? loc.first_column + 1 : undefined;

  const firstLine = text.split(/\r?\n/)[0]?.trim() || "Mermaid 解析失败";
  const line = lineFromLoc ?? lineFromHash;
  const column = columnFromLoc;
  const sourceLines = source.replace(/\r\n?/g, "\n").split("\n");
  const snippet = line ? sourceLines[line - 1] ?? "" : "";
  const pointer = line && column ? `${" ".repeat(Math.max(column - 1, 0))}^` : "";

  return {
    line,
    column,
    message: firstLine,
    snippet,
    pointer
  };
}

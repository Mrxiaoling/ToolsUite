import {
  Activity,
  Binary,
  Braces,
  Cable,
  Calculator,
  Clock,
  Code2,
  Cpu,
  FileCode2,
  FileDigit,
  FileKey2,
  GitBranch,
  Globe,
  Hash,
  KeyRound,
  LineChart,
  Network,
  PieChart,
  QrCode,
  Repeat2,
  ShieldCheck,
  Workflow,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { I18nKey } from '@/core/i18n';

export type ToolCategoryId =
  | 'hardware'
  | 'firmware'
  | 'encoding'
  | 'checksum'
  | 'data'
  | 'network'
  | 'diagram'
  | 'qrcode';

export interface ToolCategoryDefinition {
  id: ToolCategoryId;
  nameKey: I18nKey;
  icon: LucideIcon;
}

export const TOOL_CATEGORIES: readonly ToolCategoryDefinition[] = [
  { id: 'hardware', nameKey: 'shell.categories.hardware', icon: Cpu },
  { id: 'firmware', nameKey: 'shell.categories.firmware', icon: FileCode2 },
  { id: 'encoding', nameKey: 'shell.categories.encoding', icon: KeyRound },
  { id: 'checksum', nameKey: 'shell.categories.checksum', icon: ShieldCheck },
  { id: 'data', nameKey: 'shell.categories.data', icon: Braces },
  { id: 'network', nameKey: 'shell.categories.network', icon: Network },
  { id: 'diagram', nameKey: 'shell.categories.diagram', icon: Workflow },
  { id: 'qrcode', nameKey: 'shell.categories.qrcode', icon: QrCode },
] as const;

export type ToolId =
  // Hardware
  | 'rtt-viewer'
  | 'serial-monitor'
  | 'waveform-plotter'
  | 'loopback-test'
  // Firmware
  | 'bin-toolkit'
  | 'map-file-visualizer'
  | 'bitfield-inspector'
  // Encoding
  | 'hex-converter'
  | 'base64-tool'
  // Checksum
  | 'crc-calculator'
  | 'bcc-lrc-checksum'
  | 'file-summary-tool'
  // Data
  | 'json-visualizer'
  | 'xml-formatter'
  | 'timestamp-tool'
  // Network
  | 'ip-port-tool'
  | 'websocket-tool'
  // Diagram
  | 'mermaid-tool'
  | 'drawio-tool'
  | 'offline-flow-tool'
  // QR
  | 'qrcode-tool';

export type ToolStatus = 'active' | 'comingSoon';

export interface ToolDefinition {
  id: ToolId;
  categoryId: ToolCategoryId;
  nameKey: I18nKey;
  shortNameKey: I18nKey;
  descriptionKey: I18nKey;
  icon: LucideIcon;
  status: ToolStatus;
  allowMultiple: boolean;
  accentColor: string;
  badgeText?: string;
  pinned?: boolean;
  keywords: readonly string[];
}

export const TOOL_REGISTRY: readonly ToolDefinition[] = [
  // Hardware (4 active, 3 pinned)
  {
    id: 'rtt-viewer',
    categoryId: 'hardware',
    nameKey: 'shell.tools.rttViewer.name',
    shortNameKey: 'shell.tools.rttViewer.shortName',
    descriptionKey: 'shell.tools.rttViewer.description',
    icon: Activity,
    status: 'active',
    allowMultiple: true,
    accentColor: 'var(--accent-primary)',
    badgeText: 'v1',
    pinned: true,
    keywords: ['rtt', 'segger', 'probe-rs', 'swd', 'jtag', 'log', 'debug', '日志', '调试'],
  },
  {
    id: 'serial-monitor',
    categoryId: 'hardware',
    nameKey: 'shell.tools.serialMonitor.name',
    shortNameKey: 'shell.tools.serialMonitor.shortName',
    descriptionKey: 'shell.tools.serialMonitor.description',
    icon: Cable,
    status: 'active',
    allowMultiple: true,
    accentColor: '#10b981',
    badgeText: 'v1',
    pinned: true,
    keywords: ['serial', 'uart', 'com', 'tcp', 'udp', 'modbus', 'at', '串口', '调试'],
  },
  {
    id: 'waveform-plotter',
    categoryId: 'hardware',
    nameKey: 'shell.tools.waveformPlotter.name',
    shortNameKey: 'shell.tools.waveformPlotter.shortName',
    descriptionKey: 'shell.tools.waveformPlotter.description',
    icon: LineChart,
    status: 'active',
    allowMultiple: true,
    accentColor: '#f59e0b',
    badgeText: 'v1',
    pinned: true,
    keywords: ['waveform', 'plot', 'vofa', 'firewater', 'justfloat', 'pid', 'chart', '波形', '绘图'],
  },
  {
    id: 'loopback-test',
    categoryId: 'hardware',
    nameKey: 'shell.tools.loopbackTest.name',
    shortNameKey: 'shell.tools.loopbackTest.shortName',
    descriptionKey: 'shell.tools.loopbackTest.description',
    icon: Repeat2,
    status: 'active',
    allowMultiple: true,
    accentColor: '#14b8a6',
    badgeText: 'v1',
    keywords: ['loopback', 'stress', 'serial', 'tcp', 'latency', '回环', '压测', '误码'],
  },

  // Firmware (2 active pinned + 1 comingSoon)
  {
    id: 'bin-toolkit',
    categoryId: 'firmware',
    nameKey: 'shell.tools.binToolkit.name',
    shortNameKey: 'shell.tools.binToolkit.shortName',
    descriptionKey: 'shell.tools.binToolkit.description',
    icon: FileCode2,
    status: 'active',
    allowMultiple: true,
    accentColor: '#10b981',
    badgeText: 'v1',
    pinned: true,
    keywords: ['bin', 'hex', 'ihex', 'firmware', 'merge', 'split', 'c array', '固件', '合并', '拆分'],
  },
  {
    id: 'map-file-visualizer',
    categoryId: 'firmware',
    nameKey: 'shell.tools.mapFileVisualizer.name',
    shortNameKey: 'shell.tools.mapFileVisualizer.shortName',
    descriptionKey: 'shell.tools.mapFileVisualizer.description',
    icon: PieChart,
    status: 'active',
    allowMultiple: true,
    accentColor: '#6366f1',
    badgeText: 'v1',
    pinned: true,
    keywords: ['map', 'linker', 'treemap', 'flash', 'ram', 'gcc', 'keil', 'esp-idf', 'artinchip', '链接'],
  },
  {
    id: 'bitfield-inspector',
    categoryId: 'firmware',
    nameKey: 'shell.tools.bitfieldInspector.name',
    shortNameKey: 'shell.tools.bitfieldInspector.shortName',
    descriptionKey: 'shell.tools.bitfieldInspector.description',
    icon: Binary,
    status: 'comingSoon',
    allowMultiple: false,
    accentColor: '#f59e0b',
    keywords: ['bitfield', 'register', 'mask', 'binary', '位域', '寄存器'],
  },

  // Encoding (2 active)
  {
    id: 'hex-converter',
    categoryId: 'encoding',
    nameKey: 'shell.tools.hexConverter.name',
    shortNameKey: 'shell.tools.hexConverter.shortName',
    descriptionKey: 'shell.tools.hexConverter.description',
    icon: FileDigit,
    status: 'active',
    allowMultiple: true,
    accentColor: '#3b82f6',
    badgeText: 'v1',
    keywords: ['hex', 'utf8', 'utf16', 'gbk', 'base64', 'base32', 'encoding', '转换', '编码'],
  },
  {
    id: 'base64-tool',
    categoryId: 'encoding',
    nameKey: 'shell.tools.base64Tool.name',
    shortNameKey: 'shell.tools.base64Tool.shortName',
    descriptionKey: 'shell.tools.base64Tool.description',
    icon: FileKey2,
    status: 'active',
    allowMultiple: true,
    accentColor: '#06b6d4',
    badgeText: 'v1',
    keywords: ['base64', 'dataurl', 'image', 'url-safe', 'encode', 'decode', '编码', '图片'],
  },

  // Checksum (3 active)
  {
    id: 'crc-calculator',
    categoryId: 'checksum',
    nameKey: 'shell.tools.crcCalculator.name',
    shortNameKey: 'shell.tools.crcCalculator.shortName',
    descriptionKey: 'shell.tools.crcCalculator.description',
    icon: Calculator,
    status: 'active',
    allowMultiple: true,
    accentColor: '#8b5cf6',
    badgeText: 'v1',
    keywords: ['crc', 'crc8', 'crc16', 'crc32', 'modbus', 'ccitt', 'checksum', '校验'],
  },
  {
    id: 'bcc-lrc-checksum',
    categoryId: 'checksum',
    nameKey: 'shell.tools.bccLrcChecksum.name',
    shortNameKey: 'shell.tools.bccLrcChecksum.shortName',
    descriptionKey: 'shell.tools.bccLrcChecksum.description',
    icon: ShieldCheck,
    status: 'active',
    allowMultiple: true,
    accentColor: '#a855f7',
    badgeText: 'v1',
    keywords: ['bcc', 'lrc', 'xor', 'checksum', '异或', '校验'],
  },
  {
    id: 'file-summary-tool',
    categoryId: 'checksum',
    nameKey: 'shell.tools.fileSummaryTool.name',
    shortNameKey: 'shell.tools.fileSummaryTool.shortName',
    descriptionKey: 'shell.tools.fileSummaryTool.description',
    icon: Hash,
    status: 'active',
    allowMultiple: true,
    accentColor: '#ec4899',
    badgeText: 'v1',
    keywords: ['hash', 'md5', 'sha1', 'sha256', 'crc32', 'digest', 'verify', '哈希', '摘要'],
  },

  // Data (3 active)
  {
    id: 'json-visualizer',
    categoryId: 'data',
    nameKey: 'shell.tools.jsonVisualizer.name',
    shortNameKey: 'shell.tools.jsonVisualizer.shortName',
    descriptionKey: 'shell.tools.jsonVisualizer.description',
    icon: Braces,
    status: 'active',
    allowMultiple: true,
    accentColor: '#eab308',
    badgeText: 'v1',
    keywords: ['json', 'format', 'validate', 'tree', 'graph', '格式化', '树图'],
  },
  {
    id: 'xml-formatter',
    categoryId: 'data',
    nameKey: 'shell.tools.xmlFormatter.name',
    shortNameKey: 'shell.tools.xmlFormatter.shortName',
    descriptionKey: 'shell.tools.xmlFormatter.description',
    icon: Code2,
    status: 'active',
    allowMultiple: true,
    accentColor: '#f97316',
    badgeText: 'v1',
    keywords: ['xml', 'format', 'minify', 'validate', '格式化'],
  },
  {
    id: 'timestamp-tool',
    categoryId: 'data',
    nameKey: 'shell.tools.timestampTool.name',
    shortNameKey: 'shell.tools.timestampTool.shortName',
    descriptionKey: 'shell.tools.timestampTool.description',
    icon: Clock,
    status: 'active',
    allowMultiple: true,
    accentColor: '#0ea5e9',
    badgeText: 'v1',
    keywords: ['timestamp', 'epoch', 'unix', 'date', 'timezone', '时间戳', '时区'],
  },

  // Network (2 active)
  {
    id: 'ip-port-tool',
    categoryId: 'network',
    nameKey: 'shell.tools.ipPortTool.name',
    shortNameKey: 'shell.tools.ipPortTool.shortName',
    descriptionKey: 'shell.tools.ipPortTool.description',
    icon: Globe,
    status: 'active',
    allowMultiple: true,
    accentColor: '#22c55e',
    badgeText: 'v1',
    keywords: ['ip', 'port', 'scan', 'netstat', 'ping', 'tcp', '端口', '扫描', '网络'],
  },
  {
    id: 'websocket-tool',
    categoryId: 'network',
    nameKey: 'shell.tools.websocketTool.name',
    shortNameKey: 'shell.tools.websocketTool.shortName',
    descriptionKey: 'shell.tools.websocketTool.description',
    icon: Network,
    status: 'active',
    allowMultiple: true,
    accentColor: '#0ea5e9',
    badgeText: 'v1',
    keywords: ['websocket', 'ws', 'wss', 'client', 'server', '调试'],
  },

  // Diagram (3 active)
  {
    id: 'mermaid-tool',
    categoryId: 'diagram',
    nameKey: 'shell.tools.mermaidTool.name',
    shortNameKey: 'shell.tools.mermaidTool.shortName',
    descriptionKey: 'shell.tools.mermaidTool.description',
    icon: GitBranch,
    status: 'active',
    allowMultiple: true,
    accentColor: '#ec4899',
    badgeText: 'v1',
    keywords: ['mermaid', 'diagram', 'flowchart', 'sequence', 'svg', '流程图', '时序图'],
  },
  {
    id: 'drawio-tool',
    categoryId: 'diagram',
    nameKey: 'shell.tools.drawioTool.name',
    shortNameKey: 'shell.tools.drawioTool.shortName',
    descriptionKey: 'shell.tools.drawioTool.description',
    icon: Wrench,
    status: 'active',
    allowMultiple: true,
    accentColor: '#f59e0b',
    badgeText: 'v1',
    keywords: ['drawio', 'diagram', 'architecture', '图表', '架构图'],
  },
  {
    id: 'offline-flow-tool',
    categoryId: 'diagram',
    nameKey: 'shell.tools.offlineFlowTool.name',
    shortNameKey: 'shell.tools.offlineFlowTool.shortName',
    descriptionKey: 'shell.tools.offlineFlowTool.description',
    icon: Workflow,
    status: 'active',
    allowMultiple: true,
    accentColor: '#6366f1',
    badgeText: 'v1',
    keywords: ['flow', 'reactflow', 'node', 'diagram', 'mermaid', '流程图', '离线'],
  },

  // QR Code (1 active)
  {
    id: 'qrcode-tool',
    categoryId: 'qrcode',
    nameKey: 'shell.tools.qrcodeTool.name',
    shortNameKey: 'shell.tools.qrcodeTool.shortName',
    descriptionKey: 'shell.tools.qrcodeTool.description',
    icon: QrCode,
    status: 'active',
    allowMultiple: true,
    accentColor: '#14b8a6',
    badgeText: 'v1',
    keywords: ['qr', 'qrcode', 'scan', 'decode', 'generate', '二维码', '扫码'],
  },
] as const;

export function getToolById(id: string): ToolDefinition | undefined {
  return TOOL_REGISTRY.find((tool) => tool.id === id);
}

export function getActiveTools(): ToolDefinition[] {
  return TOOL_REGISTRY.filter((tool) => tool.status === 'active');
}

export function getComingSoonTools(): ToolDefinition[] {
  return TOOL_REGISTRY.filter((tool) => tool.status === 'comingSoon');
}

export function getPinnedTools(): ToolDefinition[] {
  return TOOL_REGISTRY.filter((tool) => tool.status === 'active' && tool.pinned);
}

export function getToolsByCategory(categoryId: ToolCategoryId): ToolDefinition[] {
  return TOOL_REGISTRY.filter((tool) => tool.categoryId === categoryId);
}

import {
  Activity,
  Binary,
  Cable,
  Calculator,
  FileCode2,
  LineChart,
  type LucideIcon,
} from 'lucide-react';
import type { I18nKey } from '@/core/i18n';

export type ToolId =
  | 'rtt-viewer'
  | 'bin-toolkit'
  | 'serial-monitor'
  | 'waveform-plotter'
  | 'crc-calculator'
  | 'bitfield-inspector';

export type ToolStatus = 'active' | 'comingSoon';

export interface ToolDefinition {
  id: ToolId;
  nameKey: I18nKey;
  shortNameKey: I18nKey;
  descriptionKey: I18nKey;
  icon: LucideIcon;
  status: ToolStatus;
  allowMultiple: boolean;
  accentColor: string;
  badgeText?: string;
}

export const TOOL_REGISTRY: readonly ToolDefinition[] = [
  {
    id: 'rtt-viewer',
    nameKey: 'shell.tools.rttViewer.name',
    shortNameKey: 'shell.tools.rttViewer.shortName',
    descriptionKey: 'shell.tools.rttViewer.description',
    icon: Activity,
    status: 'active',
    allowMultiple: true,
    accentColor: 'var(--accent-primary)',
    badgeText: 'v1',
  },
  {
    id: 'bin-toolkit',
    nameKey: 'shell.tools.binToolkit.name',
    shortNameKey: 'shell.tools.binToolkit.shortName',
    descriptionKey: 'shell.tools.binToolkit.description',
    icon: FileCode2,
    status: 'active',
    allowMultiple: true,
    accentColor: '#10b981',
    badgeText: 'v1',
  },
  {
    id: 'serial-monitor',
    nameKey: 'shell.tools.serialMonitor.name',
    shortNameKey: 'shell.tools.serialMonitor.shortName',
    descriptionKey: 'shell.tools.serialMonitor.description',
    icon: Cable,
    status: 'active',
    allowMultiple: true,
    accentColor: '#10b981',
    badgeText: 'v1',
  },
  {
    id: 'waveform-plotter',
    nameKey: 'shell.tools.waveformPlotter.name',
    shortNameKey: 'shell.tools.waveformPlotter.shortName',
    descriptionKey: 'shell.tools.waveformPlotter.description',
    icon: LineChart,
    status: 'active',
    allowMultiple: true,
    accentColor: '#f59e0b',
    badgeText: 'v1',
  },
  {
    id: 'crc-calculator',
    nameKey: 'shell.tools.crcCalculator.name',
    shortNameKey: 'shell.tools.crcCalculator.shortName',
    descriptionKey: 'shell.tools.crcCalculator.description',
    icon: Calculator,
    status: 'comingSoon',
    allowMultiple: false,
    accentColor: '#8b5cf6',
  },
  {
    id: 'bitfield-inspector',
    nameKey: 'shell.tools.bitfieldInspector.name',
    shortNameKey: 'shell.tools.bitfieldInspector.shortName',
    descriptionKey: 'shell.tools.bitfieldInspector.description',
    icon: Binary,
    status: 'comingSoon',
    allowMultiple: false,
    accentColor: '#f59e0b',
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

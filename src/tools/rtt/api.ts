import { Channel, invoke } from '@tauri-apps/api/core';
import type {
  AppSettings,
  ChipInfo,
  ElfSymbolInfo,
  ExportLogLine,
  ExportResult,
  LogFileFormat,
  ProbeInfo,
  RecordingConfig,
  RecordingStatus,
  RttConnectResult,
  RttPreset,
  RttStreamEvent,
  RttTransportConfig,
} from './types';

export function formatApiError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; code?: unknown };
    if (typeof obj.message === 'string') {
      return typeof obj.code === 'string' ? `[${obj.code}] ${obj.message}` : obj.message;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

export async function rttListProbes(): Promise<ProbeInfo[]> {
  return invoke<ProbeInfo[]>('rtt_list_probes');
}

export async function rttSearchChips(query: string, limit?: number): Promise<ChipInfo[]> {
  return invoke<ChipInfo[]>('rtt_search_chips', {
    query,
    limit: limit ?? null,
  });
}

export async function rttResolveElfSymbol(
  elfPath: string,
  symbolName?: string | null
): Promise<ElfSymbolInfo> {
  return invoke<ElfSymbolInfo>('rtt_resolve_elf_symbol', {
    elfPath,
    symbolName: symbolName ?? null,
  });
}

export async function rttConnect(
  sessionId: string,
  config: RttTransportConfig,
  autoRecord: RecordingConfig | null,
  onEvent: (event: RttStreamEvent) => void
): Promise<RttConnectResult> {
  const channel = new Channel<RttStreamEvent>();
  channel.onmessage = onEvent;
  return invoke<RttConnectResult>('rtt_connect', {
    sessionId,
    config,
    autoRecord,
    onEvent: channel,
  });
}

export async function rttDisconnect(sessionId: string): Promise<void> {
  return invoke<void>('rtt_disconnect', { sessionId });
}

export async function rttSendDown(
  sessionId: string,
  channel: number,
  data: number[]
): Promise<void> {
  return invoke<void>('rtt_send_down', { sessionId, channel, data });
}

export async function rttStartRecording(
  sessionId: string,
  config: RecordingConfig
): Promise<RecordingStatus> {
  return invoke<RecordingStatus>('rtt_start_recording', { sessionId, config });
}

export async function rttStopRecording(sessionId: string): Promise<RecordingStatus> {
  return invoke<RecordingStatus>('rtt_stop_recording', { sessionId });
}

export async function rttExportLogs(
  path: string,
  lines: ExportLogLine[],
  format: LogFileFormat,
  includeTimestamp: boolean,
  stripAnsi: boolean
): Promise<ExportResult> {
  return invoke<ExportResult>('rtt_export_logs', {
    path,
    lines,
    format,
    includeTimestamp,
    stripAnsi,
  });
}

export async function rttListPresets(): Promise<RttPreset[]> {
  return invoke<RttPreset[]>('rtt_list_presets');
}

export async function rttSavePreset(preset: RttPreset): Promise<RttPreset[]> {
  return invoke<RttPreset[]>('rtt_save_preset', { preset });
}

export async function rttDeletePreset(id: string): Promise<RttPreset[]> {
  return invoke<RttPreset[]>('rtt_delete_preset', { id });
}

export async function appGetDefaultLogDir(): Promise<string> {
  return invoke<string>('app_get_default_log_dir');
}

export async function appLoadSettings(): Promise<AppSettings> {
  return invoke<AppSettings>('app_load_settings');
}

export async function appSaveSettings(settings: AppSettings): Promise<AppSettings> {
  return invoke<AppSettings>('app_save_settings', { settings });
}

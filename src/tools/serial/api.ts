import { Channel, invoke } from '@tauri-apps/api/core';
import type {
  AutomationScript,
  AutoReplyRule,
  FileSendRequest,
  FrameParserConfig,
  ModbusPreviewResult,
  ModbusRequest,
  ModbusTransactionResult,
  QuickSendGroup,
  SerialConnectResult,
  SerialExportFrame,
  SerialExportResult,
  SerialFrameTemplate,
  SerialPortInfo,
  SerialPreset,
  SerialRecordFormat,
  SerialRecordingConfig,
  SerialRecordingStatus,
  SerialStreamEvent,
  SerialTransportConfig,
} from './types';

export function formatSerialError(err: unknown): string {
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

export async function serialListPorts(): Promise<SerialPortInfo[]> {
  return invoke<SerialPortInfo[]>('serial_list_ports');
}

export async function serialConnect(
  sessionId: string,
  config: SerialTransportConfig,
  parserConfig: FrameParserConfig,
  autoRecord: SerialRecordingConfig | null,
  onEvent: (event: SerialStreamEvent) => void
): Promise<SerialConnectResult> {
  const channel = new Channel<SerialStreamEvent>();
  channel.onmessage = onEvent;
  return invoke<SerialConnectResult>('serial_connect', {
    sessionId,
    config,
    parserConfig,
    autoRecord,
    onEvent: channel,
  });
}

export async function serialDisconnect(sessionId: string): Promise<void> {
  return invoke<void>('serial_disconnect', { sessionId });
}

export async function serialSend(
  sessionId: string,
  data: number[],
  targetClientId: string | null = null
): Promise<void> {
  return invoke<void>('serial_send', {
    sessionId,
    data,
    targetClientId,
  });
}

export async function serialSetSignals(
  sessionId: string,
  dtr: boolean,
  rts: boolean
): Promise<void> {
  return invoke<void>('serial_set_signals', {
    sessionId,
    dtr,
    rts,
  });
}

export async function serialUpdateParser(
  sessionId: string,
  parserConfig: FrameParserConfig
): Promise<void> {
  return invoke<void>('serial_update_parser', {
    sessionId,
    parserConfig,
  });
}

export async function serialDisconnectTcpClient(
  sessionId: string,
  clientId: string
): Promise<void> {
  return invoke<void>('serial_disconnect_tcp_client', {
    sessionId,
    clientId,
  });
}

export async function serialStartRecording(
  sessionId: string,
  config: SerialRecordingConfig
): Promise<SerialRecordingStatus> {
  return invoke<SerialRecordingStatus>('serial_start_recording', {
    sessionId,
    config,
  });
}

export async function serialStopRecording(
  sessionId: string
): Promise<SerialRecordingStatus> {
  return invoke<SerialRecordingStatus>('serial_stop_recording', { sessionId });
}

export async function serialExportFrames(
  path: string,
  frames: SerialExportFrame[],
  format: SerialRecordFormat,
  includeTimestamp: boolean
): Promise<SerialExportResult> {
  return invoke<SerialExportResult>('serial_export_frames', {
    path,
    frames,
    format,
    includeTimestamp,
  });
}

export async function serialListPresets(): Promise<SerialPreset[]> {
  return invoke<SerialPreset[]>('serial_list_presets');
}

export async function serialSavePreset(preset: SerialPreset): Promise<SerialPreset[]> {
  return invoke<SerialPreset[]>('serial_save_preset', { preset });
}

export async function serialDeletePreset(id: string): Promise<SerialPreset[]> {
  return invoke<SerialPreset[]>('serial_delete_preset', { id });
}

export async function serialListQuickSendGroups(): Promise<QuickSendGroup[]> {
  return invoke<QuickSendGroup[]>('serial_list_quick_send_groups');
}

export async function serialSaveQuickSendGroup(
  group: QuickSendGroup
): Promise<QuickSendGroup[]> {
  return invoke<QuickSendGroup[]>('serial_save_quick_send_group', { group });
}

export async function serialDeleteQuickSendGroup(
  id: string
): Promise<QuickSendGroup[]> {
  return invoke<QuickSendGroup[]>('serial_delete_quick_send_group', { id });
}

export async function serialListAutoReplies(): Promise<AutoReplyRule[]> {
  return invoke<AutoReplyRule[]>('serial_list_auto_replies');
}

export async function serialSaveAutoReply(
  rule: AutoReplyRule
): Promise<AutoReplyRule[]> {
  return invoke<AutoReplyRule[]>('serial_save_auto_reply', { rule });
}

export async function serialDeleteAutoReply(id: string): Promise<AutoReplyRule[]> {
  return invoke<AutoReplyRule[]>('serial_delete_auto_reply', { id });
}

export async function serialListScripts(): Promise<AutomationScript[]> {
  return invoke<AutomationScript[]>('serial_list_scripts');
}

export async function serialSaveScript(
  script: AutomationScript
): Promise<AutomationScript[]> {
  return invoke<AutomationScript[]>('serial_save_script', { script });
}

export async function serialDeleteScript(id: string): Promise<AutomationScript[]> {
  return invoke<AutomationScript[]>('serial_delete_script', { id });
}

export async function serialListFrameTemplates(): Promise<SerialFrameTemplate[]> {
  return invoke<SerialFrameTemplate[]>('serial_list_frame_templates');
}

export async function serialSaveFrameTemplate(
  template: SerialFrameTemplate
): Promise<SerialFrameTemplate[]> {
  return invoke<SerialFrameTemplate[]>('serial_save_frame_template', { template });
}

export async function serialDeleteFrameTemplate(
  id: string
): Promise<SerialFrameTemplate[]> {
  return invoke<SerialFrameTemplate[]>('serial_delete_frame_template', { id });
}

export async function serialStartFileSend(
  request: FileSendRequest
): Promise<void> {
  return invoke<void>('serial_start_file_send', { request });
}

export async function serialStopFileSend(sessionId: string): Promise<void> {
  return invoke<void>('serial_stop_file_send', { sessionId });
}

export async function serialModbusPreview(
  request: ModbusRequest
): Promise<ModbusPreviewResult> {
  return invoke<ModbusPreviewResult>('serial_modbus_preview', { request });
}

export async function serialModbusTransact(
  sessionId: string,
  request: ModbusRequest,
  targetClientId: string | null = null
): Promise<ModbusTransactionResult> {
  return invoke<ModbusTransactionResult>('serial_modbus_transact', {
    sessionId,
    request,
    targetClientId,
  });
}

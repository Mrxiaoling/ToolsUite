import { invoke } from '@tauri-apps/api/core';
import type {
  IpLookupSummary,
  IpScanRecord,
  PortInspectionRecord,
  PortScanSummary,
  Result,
} from './types';

interface InspectLocalPortsRequest {
  startPort: number;
  endPort: number;
}

interface KillProcessRequest {
  pid: number;
  elevate?: boolean;
}

interface ScanIpRangeRequest {
  startIp: string;
  endIp: string;
  timeoutMs?: number;
}

interface ScanTcpPortsRequest {
  host: string;
  startPort: number;
  endPort: number;
  timeoutMs?: number;
}

interface LookupIpAddressRequest {
  query: string;
}

export function isDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function getRuntimeError<T>(message: string): Result<T> {
  return { ok: false, error: message };
}

export async function inspectLocalPorts(
  startPort: number,
  endPort: number
): Promise<Result<PortInspectionRecord[]>> {
  if (!isDesktopRuntime()) {
    return getRuntimeError('本功能仅支持桌面端 Tauri 环境');
  }

  try {
    return await invoke<Result<PortInspectionRecord[]>>('tu_inspect_local_ports', {
      request: {
        startPort,
        endPort,
      } satisfies InspectLocalPortsRequest,
    });
  } catch (error) {
    return getRuntimeError(error instanceof Error ? error.message : String(error));
  }
}

export async function killLocalProcess(pid: number, elevate = false): Promise<Result<boolean>> {
  if (!isDesktopRuntime()) {
    return getRuntimeError('本功能仅支持桌面端 Tauri 环境');
  }

  try {
    return await invoke<Result<boolean>>('tu_kill_process', {
      request: {
        pid,
        elevate,
      } satisfies KillProcessRequest,
    });
  } catch (error) {
    return getRuntimeError(error instanceof Error ? error.message : String(error));
  }
}

export async function scanIpRange(
  startIp: string,
  endIp: string,
  timeoutMs?: number
): Promise<Result<IpScanRecord[]>> {
  if (!isDesktopRuntime()) {
    return getRuntimeError('本功能仅支持桌面端 Tauri 环境');
  }

  try {
    return await invoke<Result<IpScanRecord[]>>('tu_scan_ip_range', {
      request: {
        startIp,
        endIp,
        timeoutMs,
      } satisfies ScanIpRangeRequest,
    });
  } catch (error) {
    return getRuntimeError(error instanceof Error ? error.message : String(error));
  }
}

export async function scanTcpPorts(
  host: string,
  startPort: number,
  endPort: number,
  timeoutMs?: number
): Promise<Result<PortScanSummary>> {
  if (!isDesktopRuntime()) {
    return getRuntimeError('本功能仅支持桌面端 Tauri 环境');
  }

  try {
    return await invoke<Result<PortScanSummary>>('tu_scan_tcp_ports', {
      request: {
        host,
        startPort,
        endPort,
        timeoutMs,
      } satisfies ScanTcpPortsRequest,
    });
  } catch (error) {
    return getRuntimeError(error instanceof Error ? error.message : String(error));
  }
}

export async function lookupIpAddress(query: string): Promise<Result<IpLookupSummary>> {
  if (!isDesktopRuntime()) {
    return getRuntimeError('本功能仅支持桌面端 Tauri 环境');
  }

  try {
    return await invoke<Result<IpLookupSummary>>('tu_lookup_ip_address', {
      request: {
        query,
      } satisfies LookupIpAddressRequest,
    });
  } catch (error) {
    return getRuntimeError(error instanceof Error ? error.message : String(error));
  }
}

export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface PortRange {
  start: number;
  end: number;
}

export interface IPv4Range {
  start: string;
  end: string;
}

export interface PortInspectionRecord {
  protocol: 'TCP' | 'UDP' | string;
  port: number;
  localAddress: string;
  remoteAddress: string;
  state?: string | null;
  pid: number;
  processName: string;
  processPath?: string | null;
}

export interface PortScanRecord {
  port: number;
  open: boolean;
  latencyMs?: number | null;
}

export interface PortScanSummary {
  host: string;
  resolvedIp: string;
  records: PortScanRecord[];
}

export interface IpScanRecord {
  ip: string;
  reachable: boolean;
  latencyMs?: number | null;
}

export interface IpLookupSummary {
  query: string;
  resolvedIp?: string | null;
  country?: string | null;
  region?: string | null;
  city?: string | null;
  isp?: string | null;
  org?: string | null;
  localIps: string[];
  publicIp?: string | null;
}

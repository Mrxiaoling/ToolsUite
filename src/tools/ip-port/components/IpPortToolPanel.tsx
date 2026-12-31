import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Globe,
  Loader2,
  Radar,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { useI18nStore } from '@/core/i18n';
import {
  expandIPv4Range,
  inspectLocalPorts,
  isDesktopRuntime,
  killLocalProcess,
  lookupIpAddress,
  parseIPv4Range,
  parsePortRange,
  scanIpRange,
  scanTcpPorts,
  type IpLookupSummary,
  type IpScanRecord,
  type PortInspectionRecord,
  type PortScanSummary,
} from '../logic';

export interface IpPortToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type ToolTab = 'port-inspect' | 'ip-scan' | 'port-scan' | 'ip-query';

const COMMON_PORTS: Record<number, string> = {
  21: 'FTP',
  22: 'SSH',
  23: 'Telnet',
  25: 'SMTP',
  53: 'DNS',
  80: 'HTTP',
  110: 'POP3',
  143: 'IMAP',
  443: 'HTTPS',
  445: 'SMB',
  502: 'Modbus',
  1433: 'MSSQL',
  1883: 'MQTT',
  3306: 'MySQL',
  3389: 'RDP',
  5432: 'PostgreSQL',
  6379: 'Redis',
  8080: 'HTTP-Alt',
  8443: 'HTTPS-Alt',
  8883: 'MQTTS',
  9000: 'FastCGI',
  27017: 'MongoDB',
};

interface KillConfirmState {
  record: PortInspectionRecord;
  elevate: boolean;
}

export const IpPortToolPanel: React.FC<IpPortToolPanelProps> = () => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === 'zh-CN';
  const desktopAvailable = useMemo(() => isDesktopRuntime(), []);

  const [activeTab, setActiveTab] = useState<ToolTab>('port-inspect');
  const [statusMessage, setStatusMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Tab 1: Local Port Occupancy
  const [portRangeInput, setPortRangeInput] = useState('1-10000');
  const [portFilter, setPortFilter] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<'ALL' | 'TCP' | 'UDP'>('ALL');
  const [portInspectLoading, setPortInspectLoading] = useState(false);
  const [portInspectError, setPortInspectError] = useState('');
  const [portRecords, setPortRecords] = useState<PortInspectionRecord[]>([]);
  const [killConfirm, setKillConfirm] = useState<KillConfirmState | null>(null);
  const [killingPid, setKillingPid] = useState<number | null>(null);

  // Tab 2: IP Range Scan
  const [ipRangeInput, setIpRangeInput] = useState('192.168.1.1-192.168.1.20');
  const [ipScanTimeout, setIpScanTimeout] = useState(800);
  const [ipScanLoading, setIpScanLoading] = useState(false);
  const [ipScanError, setIpScanError] = useState('');
  const [ipScanRecords, setIpScanRecords] = useState<IpScanRecord[]>([]);
  const [reachableOnly, setReachableOnly] = useState(true);

  // Tab 3: TCP Port Scan
  const [portScanHost, setPortScanHost] = useState('127.0.0.1');
  const [portScanRangeInput, setPortScanRangeInput] = useState('1-1024');
  const [portScanTimeout, setPortScanTimeout] = useState(300);
  const [portScanLoading, setPortScanLoading] = useState(false);
  const [portScanError, setPortScanError] = useState('');
  const [portScanResult, setPortScanResult] = useState<PortScanSummary | null>(null);

  // Tab 4: IP & Domain Lookup
  const [ipLookupInput, setIpLookupInput] = useState('');
  const [ipLookupLoading, setIpLookupLoading] = useState(false);
  const [ipLookupError, setIpLookupError] = useState('');
  const [ipLookupResult, setIpLookupResult] = useState<IpLookupSummary | null>(null);

  const statusTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const setStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setStatusMessage('');
      statusTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = async (key: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) setCopiedKey(null);
      }, 1500);
      setStatus(isZh ? '已复制到剪贴板' : 'Copied to clipboard');
    } catch {
      setStatus(isZh ? '复制失败' : 'Copy failed');
    }
  };

  // --- Tab 1 actions ---
  const runPortInspect = useCallback(async () => {
    const range = parsePortRange(portRangeInput);
    if (!range.ok || !range.data) {
      setPortInspectError(range.error ?? (isZh ? '端口范围不合法' : 'Invalid port range'));
      setPortRecords([]);
      return;
    }

    setPortInspectLoading(true);
    setPortInspectError('');
    try {
      const result = await inspectLocalPorts(range.data.start, range.data.end);
      if (!mountedRef.current) return;
      if (!result.ok || !result.data) {
        setPortInspectError(result.error ?? (isZh ? '端口检测失败' : 'Port inspection failed'));
        setPortRecords([]);
        return;
      }
      setPortRecords(result.data);
      setStatus(
        isZh
          ? `检测完成，共发现 ${result.data.length} 条端口占用记录`
          : `Found ${result.data.length} active port binding(s)`
      );
    } finally {
      if (mountedRef.current) setPortInspectLoading(false);
    }
  }, [isZh, portRangeInput, setStatus]);

  const confirmKillProcess = async () => {
    if (!killConfirm) return;
    const { record, elevate } = killConfirm;
    setKillingPid(record.pid);
    try {
      const res = await killLocalProcess(record.pid, elevate);
      if (!mountedRef.current) return;
      setKillConfirm(null);
      if (!res.ok) {
        setPortInspectError(res.error ?? (isZh ? '结束进程失败' : 'Failed to terminate process'));
        return;
      }
      setStatus(
        isZh
          ? `已结束进程 ${record.processName} (PID ${record.pid})，正在刷新…`
          : `Terminated ${record.processName} (PID ${record.pid}), refreshing…`
      );
      await runPortInspect();
    } finally {
      if (mountedRef.current) setKillingPid(null);
    }
  };

  const filteredPortRecords = useMemo(() => {
    const q = portFilter.trim().toLowerCase();
    return portRecords.filter((rec) => {
      if (protocolFilter !== 'ALL' && rec.protocol.toUpperCase() !== protocolFilter) {
        return false;
      }
      if (!q) return true;
      return (
        rec.processName.toLowerCase().includes(q) ||
        String(rec.pid).includes(q) ||
        String(rec.port).includes(q) ||
        rec.localAddress.toLowerCase().includes(q) ||
        (rec.state ?? '').toLowerCase().includes(q) ||
        (rec.processPath ?? '').toLowerCase().includes(q)
      );
    });
  }, [portFilter, portRecords, protocolFilter]);

  // --- Tab 2 actions ---
  const runIpScan = async () => {
    const range = parseIPv4Range(ipRangeInput);
    if (!range.ok || !range.data) {
      setIpScanError(range.error ?? (isZh ? 'IP 范围不合法' : 'Invalid IP range'));
      setIpScanRecords([]);
      return;
    }

    const expanded = expandIPv4Range(range.data, 1024);
    if (!expanded.ok) {
      setIpScanError(expanded.error ?? (isZh ? 'IP 范围过大（最多 1024 个）' : 'IP range exceeds 1024 hosts'));
      setIpScanRecords([]);
      return;
    }

    setIpScanLoading(true);
    setIpScanError('');
    try {
      const result = await scanIpRange(range.data.start, range.data.end, ipScanTimeout);
      if (!mountedRef.current) return;
      if (!result.ok || !result.data) {
        setIpScanError(result.error ?? (isZh ? 'IP 扫描失败' : 'IP scan failed'));
        setIpScanRecords([]);
        return;
      }
      setIpScanRecords(result.data);
      const reachable = result.data.filter((r) => r.reachable).length;
      setStatus(
        isZh
          ? `IP 扫描完成：${reachable} / ${result.data.length} 可达`
          : `IP scan complete: ${reachable} / ${result.data.length} reachable`
      );
    } finally {
      if (mountedRef.current) setIpScanLoading(false);
    }
  };

  const reachableCount = useMemo(
    () => ipScanRecords.filter((item) => item.reachable).length,
    [ipScanRecords]
  );

  const visibleIpRecords = useMemo(
    () => (reachableOnly ? ipScanRecords.filter((item) => item.reachable) : ipScanRecords),
    [ipScanRecords, reachableOnly]
  );

  // --- Tab 3 actions ---
  const runPortScan = async () => {
    const range = parsePortRange(portScanRangeInput);
    if (!range.ok || !range.data) {
      setPortScanError(range.error ?? (isZh ? '端口范围不合法' : 'Invalid port range'));
      setPortScanResult(null);
      return;
    }
    if (!portScanHost.trim()) {
      setPortScanError(isZh ? '请输入目标 IP 或域名' : 'Please enter target host or IP');
      setPortScanResult(null);
      return;
    }

    setPortScanLoading(true);
    setPortScanError('');
    try {
      const result = await scanTcpPorts(
        portScanHost.trim(),
        range.data.start,
        range.data.end,
        portScanTimeout
      );
      if (!mountedRef.current) return;
      if (!result.ok || !result.data) {
        setPortScanError(result.error ?? (isZh ? 'TCP 端口扫描失败' : 'TCP port scan failed'));
        setPortScanResult(null);
        return;
      }
      setPortScanResult(result.data);
      setStatus(
        isZh
          ? `端口扫描完成，发现 ${result.data.records.length} 个开放端口`
          : `Scan complete: ${result.data.records.length} open port(s)`
      );
    } finally {
      if (mountedRef.current) setPortScanLoading(false);
    }
  };

  // --- Tab 4 actions ---
  const runIpLookup = useCallback(
    async (queryText?: string) => {
      const q = (queryText ?? ipLookupInput).trim();
      setIpLookupLoading(true);
      setIpLookupError('');
      try {
        const result = await lookupIpAddress(q);
        if (!mountedRef.current) return;
        if (!result.ok || !result.data) {
          setIpLookupError(result.error ?? (isZh ? 'IP 查询失败' : 'IP lookup failed'));
          setIpLookupResult(null);
          return;
        }
        setIpLookupResult(result.data);
        setStatus(isZh ? 'IP 信息已更新' : 'IP information updated');
      } finally {
        if (mountedRef.current) setIpLookupLoading(false);
      }
    },
    [ipLookupInput, isZh, setStatus]
  );

  useEffect(() => {
    if (desktopAvailable) {
      void runIpLookup('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabs: Array<{ id: ToolTab; label: string; icon: React.ReactNode }> = [
    {
      id: 'port-inspect',
      label: isZh ? '本机端口占用' : 'Local Ports',
      icon: <Server className="h-3.5 w-3.5" />,
    },
    {
      id: 'ip-scan',
      label: isZh ? 'IP 网段扫描' : 'IP Range Scan',
      icon: <Radar className="h-3.5 w-3.5" />,
    },
    {
      id: 'port-scan',
      label: isZh ? 'TCP 端口扫描' : 'TCP Port Scan',
      icon: <Wifi className="h-3.5 w-3.5" />,
    },
    {
      id: 'ip-query',
      label: isZh ? 'IP / 域名查询' : 'IP & Domain Lookup',
      icon: <Globe className="h-3.5 w-3.5" />,
    },
  ];

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text-primary)]">
      {/* Top Tab Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium transition ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          {!desktopAvailable && (
            <span className="rounded bg-[var(--status-connecting-bg)] px-2 py-0.5 text-[var(--status-connecting)]">
              {isZh ? '仅桌面 Tauri 环境支持系统网络命令' : 'Requires Tauri desktop runtime'}
            </span>
          )}
          {statusMessage && (
            <span className="font-medium text-[var(--status-connected)]">{statusMessage}</span>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {/* TAB 1: LOCAL PORT OCCUPANCY */}
        {activeTab === 'port-inspect' && (
          <div className="flex h-full min-h-[340px] flex-col gap-3">
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-3">
              <label className="flex flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>{isZh ? '端口或范围' : 'Port / Range'}</span>
                <input
                  type="text"
                  value={portRangeInput}
                  onChange={(e) => setPortRangeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runPortInspect();
                  }}
                  placeholder="80-443"
                  spellCheck={false}
                  className="h-8 w-40 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </label>

              <div className="flex items-center gap-1">
                {['80-443', '3000-9000', '1-10000', '1-65535'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setPortRangeInput(preset)}
                    className={`h-8 rounded border px-2 font-mono-tabular text-[11px] transition ${
                      portRangeInput === preset
                        ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                        : 'border-[var(--border-default)] bg-[var(--bg-panel)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={portInspectLoading}
                onClick={() => void runPortInspect()}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3.5 text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-55"
              >
                {portInspectLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>
                  {portInspectLoading
                    ? isZh
                      ? '检测中…'
                      : 'Scanning…'
                    : isZh
                      ? '检测占用'
                      : 'Inspect'}
                </span>
              </button>

              <div className="ml-auto flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={portFilter}
                    onChange={(e) => setPortFilter(e.target.value)}
                    placeholder={isZh ? '筛选进程 / PID / 端口…' : 'Filter process / PID / port…'}
                    className="h-8 w-52 rounded border border-[var(--border-default)] bg-[var(--bg-input)] pr-2.5 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                  />
                </div>

                <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
                  {(['ALL', 'TCP', 'UDP'] as const).map((proto) => (
                    <button
                      key={proto}
                      type="button"
                      onClick={() => setProtocolFilter(proto)}
                      className={`rounded px-2 py-0.5 ${
                        protocolFilter === proto
                          ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {proto}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {portInspectError && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{portInspectError}</span>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)]">
              {filteredPortRecords.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                  <Server className="h-6 w-6 opacity-40" />
                  <span>
                    {portRecords.length === 0
                      ? isZh
                        ? '点击「检测占用」查看本机监听与活动端口'
                        : 'Click Inspect to query local TCP/UDP bindings'
                      : isZh
                        ? '没有匹配的端口记录'
                        : 'No matching port bindings'}
                  </span>
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-[12px]">
                  <thead className="sticky top-0 bg-[var(--bg-surface)] text-[11px] text-[var(--text-muted)]">
                    <tr className="border-b border-[var(--border-subtle)]">
                      <th className="px-3 py-2 font-medium">{isZh ? '协议' : 'Proto'}</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '端口' : 'Port'}</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '进程名 / 路径' : 'Process'}</th>
                      <th className="px-3 py-2 font-medium">PID</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '本地地址' : 'Local Addr'}</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '远端地址' : 'Remote Addr'}</th>
                      <th className="px-3 py-2 font-medium">{isZh ? '状态' : 'State'}</th>
                      <th className="px-3 py-2 text-right font-medium">{isZh ? '操作' : 'Action'}</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono-tabular">
                    {filteredPortRecords.map((rec, idx) => (
                      <tr
                        key={`${rec.protocol}-${rec.pid}-${rec.localAddress}-${rec.remoteAddress}-${idx}`}
                        className="border-b border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                      >
                        <td className="px-3 py-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              rec.protocol === 'TCP'
                                ? 'bg-[var(--accent-primary-soft)] text-[var(--accent-primary)]'
                                : 'bg-[var(--accent-cyan-soft)] text-[var(--accent-cyan)]'
                            }`}
                          >
                            {rec.protocol}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-semibold text-[var(--text-primary)]">
                          {rec.port}
                        </td>
                        <td className="max-w-[240px] px-3 py-2 font-sans">
                          <div className="truncate font-medium text-[var(--text-primary)]">
                            {rec.processName}
                          </div>
                          {rec.processPath && (
                            <div
                              title={rec.processPath}
                              className="truncate text-[10px] text-[var(--text-muted)]"
                            >
                              {rec.processPath}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-[var(--text-secondary)]">{rec.pid}</td>
                        <td className="px-3 py-2 text-[var(--text-secondary)]">{rec.localAddress}</td>
                        <td className="px-3 py-2 text-[var(--text-muted)]">{rec.remoteAddress}</td>
                        <td className="px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                          {rec.state || '—'}
                        </td>
                        <td className="px-3 py-2 text-right font-sans">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={killingPid === rec.pid}
                              onClick={() => setKillConfirm({ record: rec, elevate: false })}
                              className="rounded border border-[var(--status-error)] bg-[var(--status-error-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--status-error)] hover:opacity-90 disabled:opacity-45"
                            >
                              {isZh ? '结束' : 'Kill'}
                            </button>
                            <button
                              type="button"
                              disabled={killingPid === rec.pid}
                              onClick={() => setKillConfirm({ record: rec, elevate: true })}
                              title={isZh ? '使用管理员/提权权限强制结束' : 'Terminate with elevated privileges'}
                              className="rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)] disabled:opacity-45"
                            >
                              {isZh ? '管理员结束' : 'Admin Kill'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: IP RANGE PING SCAN */}
        {activeTab === 'ip-scan' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-3">
              <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>{isZh ? 'IP 范围 (CIDR 或 起止 IP)' : 'IP Range (CIDR or start-end)'}</span>
                <input
                  type="text"
                  value={ipRangeInput}
                  onChange={(e) => setIpRangeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runIpScan();
                  }}
                  placeholder="192.168.1.0/24 or 192.168.1.1-192.168.1.50"
                  spellCheck={false}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </label>

              <label className="flex w-28 flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>{isZh ? '超时 (ms)' : 'Timeout (ms)'}</span>
                <input
                  type="number"
                  min={100}
                  max={5000}
                  value={ipScanTimeout}
                  onChange={(e) => setIpScanTimeout(Math.max(100, Number(e.target.value) || 800))}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 font-mono-tabular text-[12px] text-[var(--text-primary)]"
                />
              </label>

              <button
                type="button"
                disabled={ipScanLoading}
                onClick={() => void runIpScan()}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3.5 text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-55"
              >
                {ipScanLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Radar className="h-3.5 w-3.5" />
                )}
                <span>
                  {ipScanLoading
                    ? isZh
                      ? '扫描中…'
                      : 'Scanning…'
                    : isZh
                      ? '开始扫描'
                      : 'Scan Range'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIpScanRecords([]);
                  setIpScanError('');
                }}
                className="inline-flex h-8 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{isZh ? '清空' : 'Clear'}</span>
              </button>
            </div>

            {ipScanError && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{ipScanError}</span>
              </div>
            )}

            {/* Summary KPIs */}
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh ? '已扫描主机' : 'Total Scanned'}
                </div>
                <div className="mt-1 font-mono-tabular text-[20px] font-bold text-[var(--text-primary)]">
                  {ipScanRecords.length}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--status-connected)] bg-[var(--status-connected-bg)] p-3">
                <div className="text-[11px] text-[var(--status-connected)]">
                  {isZh ? '可连通 (Online)' : 'Reachable'}
                </div>
                <div className="mt-1 font-mono-tabular text-[20px] font-bold text-[var(--status-connected)]">
                  {reachableCount}
                </div>
              </div>
              <div className="rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-3">
                <div className="text-[11px] text-[var(--text-muted)]">
                  {isZh ? '不可达 (Offline)' : 'Unreachable'}
                </div>
                <div className="mt-1 font-mono-tabular text-[20px] font-bold text-[var(--text-secondary)]">
                  {Math.max(0, ipScanRecords.length - reachableCount)}
                </div>
              </div>
            </div>

            {/* Filter toggle */}
            {ipScanRecords.length > 0 && (
              <div className="flex items-center justify-between text-[12px]">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={reachableOnly}
                    onChange={(e) => setReachableOnly(e.target.checked)}
                    className="accent-[var(--accent-primary)]"
                  />
                  <span>{isZh ? '仅显示可连通主机' : 'Show reachable hosts only'}</span>
                </label>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {isZh ? '点击 IP 卡片可复制' : 'Click any host card to copy IP'}
                </span>
              </div>
            )}

            {visibleIpRecords.length === 0 ? (
              <div className="flex h-40 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border-default)] text-[12px] text-[var(--text-muted)]">
                <Radar className="h-6 w-6 opacity-40" />
                <span>
                  {isZh ? '输入网段并点击开始扫描（最多 1024 个 IP）' : 'Enter CIDR or IP range and click Scan (up to 1024 IPs)'}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {visibleIpRecords.map((item) => (
                  <button
                    key={item.ip}
                    type="button"
                    onClick={() => void handleCopy(`ip-${item.ip}`, item.ip)}
                    className={`flex items-center justify-between rounded-md border px-3 py-2 text-left font-mono-tabular text-[12px] transition ${
                      item.reachable
                        ? 'border-[var(--status-connected)] bg-[var(--status-connected-bg)] text-[var(--text-primary)] hover:opacity-90'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <span className="font-semibold">{item.ip}</span>
                    <span className="flex items-center gap-1 text-[11px]">
                      {item.reachable ? (
                        <span className="text-[var(--status-connected)]">
                          {item.latencyMs !== null && item.latencyMs !== undefined
                            ? `${item.latencyMs} ms`
                            : 'OK'}
                        </span>
                      ) : (
                        <span>{isZh ? '超时' : 'Down'}</span>
                      )}
                      {copiedKey === `ip-${item.ip}` && (
                        <Check className="h-3 w-3 text-[var(--status-connected)]" />
                      )}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: TCP PORT SCAN */}
        {activeTab === 'port-scan' && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-3">
              <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>{isZh ? '目标主机 (IP 或域名)' : 'Target Host (IP or Domain)'}</span>
                <input
                  type="text"
                  value={portScanHost}
                  onChange={(e) => setPortScanHost(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runPortScan();
                  }}
                  placeholder="127.0.0.1"
                  spellCheck={false}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </label>

              <label className="flex w-36 flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>{isZh ? '端口范围 (≤2048)' : 'Port Range (≤2048)'}</span>
                <input
                  type="text"
                  value={portScanRangeInput}
                  onChange={(e) => setPortScanRangeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runPortScan();
                  }}
                  placeholder="1-1024"
                  spellCheck={false}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </label>

              <label className="flex w-28 flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>{isZh ? '超时 (ms)' : 'Timeout (ms)'}</span>
                <input
                  type="number"
                  min={50}
                  max={3000}
                  value={portScanTimeout}
                  onChange={(e) => setPortScanTimeout(Math.max(50, Number(e.target.value) || 300))}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 font-mono-tabular text-[12px] text-[var(--text-primary)]"
                />
              </label>

              <button
                type="button"
                disabled={portScanLoading}
                onClick={() => void runPortScan()}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3.5 text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-55"
              >
                {portScanLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wifi className="h-3.5 w-3.5" />
                )}
                <span>
                  {portScanLoading
                    ? isZh
                      ? '扫描中…'
                      : 'Scanning…'
                    : isZh
                      ? '开始扫描'
                      : 'Scan Ports'}
                </span>
              </button>
            </div>

            {portScanError && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{portScanError}</span>
              </div>
            )}

            {portScanResult && (
              <div className="flex flex-wrap items-center gap-4 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-2 font-mono-tabular text-[12px]">
                <span>
                  <span className="text-[var(--text-muted)]">{isZh ? '目标: ' : 'Host: '}</span>
                  <strong>{portScanResult.host}</strong>
                </span>
                <span>
                  <span className="text-[var(--text-muted)]">
                    {isZh ? '解析 IP: ' : 'Resolved: '}
                  </span>
                  <strong className="text-[var(--accent-cyan)]">{portScanResult.resolvedIp}</strong>
                </span>
                <span>
                  <span className="text-[var(--text-muted)]">
                    {isZh ? '开放端口: ' : 'Open: '}
                  </span>
                  <strong className="text-[var(--status-connected)]">
                    {portScanResult.records.length}
                  </strong>
                </span>
              </div>
            )}

            {!portScanResult || portScanResult.records.length === 0 ? (
              <div className="flex h-44 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--border-default)] text-[12px] text-[var(--text-muted)]">
                <Wifi className="h-6 w-6 opacity-40" />
                <span>
                  {portScanResult
                    ? isZh
                      ? '指定范围内未发现开放 TCP 端口'
                      : 'No open TCP ports detected in range'
                    : isZh
                      ? '输入目标主机和端口范围，点击开始扫描'
                      : 'Enter a target host and port range to scan'}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {portScanResult.records.map((rec) => (
                  <button
                    key={rec.port}
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        `tcp-${rec.port}`,
                        `${portScanResult.resolvedIp}:${rec.port}`
                      )
                    }
                    className="flex flex-col gap-1 rounded-md border border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] px-3 py-2 text-left font-mono-tabular transition hover:opacity-90"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[13px] font-bold text-[var(--accent-primary)]">
                        TCP {rec.port}
                      </span>
                      {COMMON_PORTS[rec.port] && (
                        <span className="rounded bg-[var(--bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                          {COMMON_PORTS[rec.port]}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>{rec.latencyMs !== null && rec.latencyMs !== undefined ? `${rec.latencyMs} ms` : 'OPEN'}</span>
                      {copiedKey === `tcp-${rec.port}` && (
                        <Check className="h-3 w-3 text-[var(--status-connected)]" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: IP & DOMAIN LOOKUP */}
        {activeTab === 'ip-query' && (
          <div className="mx-auto flex max-w-4xl flex-col gap-4">
            <div className="flex flex-wrap items-end gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] p-3">
              <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                <span>
                  {isZh
                    ? 'IP 地址或域名（留空仅查询本机网卡与公网 IP）'
                    : 'IP Address or Domain (leave blank for local & public IP)'}
                </span>
                <input
                  type="text"
                  value={ipLookupInput}
                  onChange={(e) => setIpLookupInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void runIpLookup();
                  }}
                  placeholder="8.8.8.8 / github.com"
                  spellCheck={false}
                  className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 font-mono-tabular text-[12px] text-[var(--text-primary)] focus:border-[var(--border-focus)] focus:outline-none"
                />
              </label>

              <button
                type="button"
                disabled={ipLookupLoading}
                onClick={() => void runIpLookup()}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-3.5 text-[12px] font-medium text-[var(--text-inverse)] hover:bg-[var(--accent-primary-hover)] disabled:opacity-55"
              >
                {ipLookupLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="h-3.5 w-3.5" />
                )}
                <span>
                  {ipLookupLoading ? (isZh ? '查询中…' : 'Looking up…') : isZh ? '查询' : 'Lookup'}
                </span>
              </button>
            </div>

            {ipLookupError && (
              <div className="flex items-center gap-2 rounded-md border border-[var(--status-error)] bg-[var(--status-error-bg)] px-3 py-2 text-[12px] text-[var(--status-error)]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{ipLookupError}</span>
              </div>
            )}

            {ipLookupResult && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  {
                    key: 'localIps',
                    label: isZh ? '本机网卡 IP' : 'Local NIC IPs',
                    value: ipLookupResult.localIps.join(', ') || '—',
                    copyVal: ipLookupResult.localIps.join(', '),
                  },
                  {
                    key: 'publicIp',
                    label: isZh ? '出口公网 IP' : 'Public IP',
                    value: ipLookupResult.publicIp || '—',
                    copyVal: ipLookupResult.publicIp || '',
                  },
                  {
                    key: 'resolvedIp',
                    label: isZh ? '目标解析 IP' : 'Resolved IP',
                    value: ipLookupResult.resolvedIp || '—',
                    copyVal: ipLookupResult.resolvedIp || '',
                  },
                  {
                    key: 'region',
                    label: isZh ? '国家 / 地区' : 'Country / Region',
                    value:
                      [ipLookupResult.country, ipLookupResult.region].filter(Boolean).join(' / ') ||
                      '—',
                    copyVal: [ipLookupResult.country, ipLookupResult.region]
                      .filter(Boolean)
                      .join(' / '),
                  },
                  {
                    key: 'city',
                    label: isZh ? '城市' : 'City',
                    value: ipLookupResult.city || '—',
                    copyVal: ipLookupResult.city || '',
                  },
                  {
                    key: 'isp',
                    label: isZh ? '运营商 / 组织' : 'ISP / Organization',
                    value:
                      [ipLookupResult.isp, ipLookupResult.org].filter(Boolean).join(' · ') || '—',
                    copyVal: [ipLookupResult.isp, ipLookupResult.org].filter(Boolean).join(' · '),
                  },
                ].map((card) => (
                  <div
                    key={card.key}
                    className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--text-muted)]">{card.label}</span>
                      {card.copyVal && (
                        <button
                          type="button"
                          onClick={() => void handleCopy(card.key, card.copyVal)}
                          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {copiedKey === card.key ? (
                            <Check className="h-3 w-3 text-[var(--status-connected)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                    <div className="break-all font-mono-tabular text-[13px] font-semibold text-[var(--text-primary)]">
                      {card.value}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Kill Process Confirmation Modal */}
      {killConfirm && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-[var(--bg-modal-backdrop)] p-4">
          <div className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 shadow-lg">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-[var(--status-error)]">
                <ShieldAlert className="h-5 w-5 shrink-0" />
                <h4 className="m-0 text-[14px] font-semibold">
                  {killConfirm.elevate
                    ? isZh
                      ? '确认管理员强制结束进程'
                      : 'Confirm Elevated Termination'
                    : isZh
                      ? '确认结束进程'
                      : 'Confirm Process Termination'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setKillConfirm(null)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 font-mono-tabular text-[12px] text-[var(--text-secondary)]">
              <div>
                {isZh ? '进程名: ' : 'Process: '}
                <strong className="text-[var(--text-primary)]">
                  {killConfirm.record.processName}
                </strong>
              </div>
              <div>
                PID: <strong className="text-[var(--text-primary)]">{killConfirm.record.pid}</strong>{' '}
                · {killConfirm.record.protocol} :{killConfirm.record.port}
              </div>
              {killConfirm.record.processPath && (
                <div className="mt-1 break-all text-[11px] text-[var(--text-muted)]">
                  {killConfirm.record.processPath}
                </div>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setKillConfirm(null)}
                className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {isZh ? '取消' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={killingPid !== null}
                onClick={() => void confirmKillProcess()}
                className="inline-flex h-8 items-center gap-1.5 rounded bg-[var(--status-error)] px-3 text-[12px] font-medium text-[var(--text-inverse)] hover:opacity-90 disabled:opacity-55"
              >
                {killingPid !== null && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>
                  {killConfirm.elevate
                    ? isZh
                      ? '管理员结束'
                      : 'Admin Kill'
                    : isZh
                      ? '确认结束'
                      : 'Terminate'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

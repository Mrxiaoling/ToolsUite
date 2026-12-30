import React, { useEffect, useState } from 'react';
import {
  Cpu,
  FileSearch,
  FolderOpen,
  Network,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { open } from '@tauri-apps/plugin-dialog';
import { useT } from '@/core/i18n';
import type {
  ChipInfo,
  ElfSymbolInfo,
  ProbeInfo,
  RecordingConfig,
  RttPreset,
  RttScanMode,
  RttTransportConfig,
  WireProtocol,
} from '../types';
import {
  formatApiError,
  rttDeletePreset,
  rttListProbes,
  rttResolveElfSymbol,
  rttSavePreset,
  rttSearchChips,
} from '../api';
import { formatHexAddress, parseHexAddressInput } from '../utils/format';

export interface ConnectionConfigModalProps {
  open: boolean;
  initialConfig: RttTransportConfig;
  recordingConfig: RecordingConfig;
  presets: RttPreset[];
  onClose: () => void;
  onApply: (config: RttTransportConfig, connectNow: boolean) => void;
  onPresetsChange: (presets: RttPreset[]) => void;
}

type TransportTab = 'probe_rs' | 'tcp' | 'mock';
type ScanModeType = RttScanMode['mode'];

export const ConnectionConfigModal: React.FC<ConnectionConfigModalProps> = ({
  open: isOpen,
  initialConfig,
  recordingConfig,
  presets,
  onClose,
  onApply,
  onPresetsChange,
}) => {
  const t = useT();
  const [tab, setTab] = useState<TransportTab>(initialConfig.kind);

  // probe-rs fields
  const [probes, setProbes] = useState<ProbeInfo[]>([]);
  const [loadingProbes, setLoadingProbes] = useState(false);
  const [probeSelector, setProbeSelector] = useState('');
  const [chipQuery, setChipQuery] = useState('STM32F407VGTx');
  const [chipResults, setChipResults] = useState<ChipInfo[]>([]);
  const [showChipDropdown, setShowChipDropdown] = useState(false);
  const [protocol, setProtocol] = useState<WireProtocol>('swd');
  const [speedKhz, setSpeedKhz] = useState('4000');
  const [attachUnderReset, setAttachUnderReset] = useState(false);
  const [scanModeType, setScanModeType] = useState<ScanModeType>('auto_ram');
  const [exactAddrText, setExactAddrText] = useState('0x20000000');
  const [rangeStartText, setRangeStartText] = useState('0x20000000');
  const [rangeEndText, setRangeEndText] = useState('0x20020000');
  const [elfPath, setElfPath] = useState('');
  const [elfSymbol, setElfSymbol] = useState('_SEGGER_RTT');
  const [elfResult, setElfResult] = useState<ElfSymbolInfo | null>(null);
  const [elfResolving, setElfResolving] = useState(false);

  // TCP fields
  const [tcpHost, setTcpHost] = useState('127.0.0.1');
  const [tcpPort, setTcpPort] = useState('19021');
  const [tcpAutoReconnect, setTcpAutoReconnect] = useState(true);

  // Mock fields
  const [mockIntervalMs, setMockIntervalMs] = useState('250');
  const [mockBurstLines, setMockBurstLines] = useState('1');
  const [mockWithAnsi, setMockWithAnsi] = useState(true);

  // Preset management
  const [presetName, setPresetName] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(
    null
  );

  // Hydrate form from initialConfig when opened
  useEffect(() => {
    if (!isOpen) return;
    setTab(initialConfig.kind);
    setFeedback(null);
    setElfResult(null);

    if (initialConfig.kind === 'probe_rs') {
      setProbeSelector(initialConfig.probe_selector ?? '');
      setChipQuery(initialConfig.chip);
      setProtocol(initialConfig.protocol);
      setSpeedKhz(String(initialConfig.speed_khz));
      setAttachUnderReset(initialConfig.attach_under_reset);
      setScanModeType(initialConfig.scan_mode.mode);
      if (initialConfig.scan_mode.mode === 'exact_address') {
        setExactAddrText(formatHexAddress(initialConfig.scan_mode.address));
      } else if (initialConfig.scan_mode.mode === 'address_range') {
        setRangeStartText(formatHexAddress(initialConfig.scan_mode.start));
        setRangeEndText(formatHexAddress(initialConfig.scan_mode.end));
      } else if (initialConfig.scan_mode.mode === 'elf_symbol') {
        setElfPath(initialConfig.scan_mode.elf_path);
        setElfSymbol(initialConfig.scan_mode.symbol_name || '_SEGGER_RTT');
      }
    } else if (initialConfig.kind === 'tcp') {
      setTcpHost(initialConfig.host);
      setTcpPort(String(initialConfig.port));
      setTcpAutoReconnect(initialConfig.auto_reconnect);
    } else if (initialConfig.kind === 'mock') {
      setMockIntervalMs(String(initialConfig.interval_ms));
      setMockBurstLines(String(initialConfig.burst_lines));
      setMockWithAnsi(initialConfig.with_ansi);
    }
  }, [isOpen, initialConfig]);

  const refreshProbes = async () => {
    setLoadingProbes(true);
    try {
      const list = await rttListProbes();
      setProbes(list);
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatApiError(err) });
    } finally {
      setLoadingProbes(false);
    }
  };

  useEffect(() => {
    if (isOpen && tab === 'probe_rs') {
      void refreshProbes();
    }
  }, [isOpen, tab]);

  // Debounced chip search
  useEffect(() => {
    if (!isOpen || tab !== 'probe_rs' || !showChipDropdown) return;
    const handle = window.setTimeout(async () => {
      try {
        const res = await rttSearchChips(chipQuery.trim(), 50);
        setChipResults(res);
      } catch {
        setChipResults([]);
      }
    }, 150);
    return () => window.clearTimeout(handle);
  }, [chipQuery, isOpen, tab, showChipDropdown]);

  if (!isOpen) return null;

  const buildConfig = (): RttTransportConfig | null => {
    if (tab === 'probe_rs') {
      const chip = chipQuery.trim();
      if (!chip) {
        setFeedback({ kind: 'err', msg: t('rtt.config.invalidChip') });
        return null;
      }
      const speed = Math.max(100, Number.parseInt(speedKhz, 10) || 4000);
      let scanMode: RttScanMode;
      if (scanModeType === 'auto_ram') {
        scanMode = { mode: 'auto_ram' };
      } else if (scanModeType === 'exact_address') {
        const addr = parseHexAddressInput(exactAddrText);
        if (addr === null) {
          setFeedback({ kind: 'err', msg: t('rtt.config.invalidHex') });
          return null;
        }
        scanMode = { mode: 'exact_address', address: addr };
      } else if (scanModeType === 'address_range') {
        const start = parseHexAddressInput(rangeStartText);
        const end = parseHexAddressInput(rangeEndText);
        if (start === null || end === null) {
          setFeedback({ kind: 'err', msg: t('rtt.config.invalidHex') });
          return null;
        }
        if (end <= start) {
          setFeedback({ kind: 'err', msg: t('rtt.config.invalidRange') });
          return null;
        }
        scanMode = { mode: 'address_range', start, end };
      } else {
        scanMode = {
          mode: 'elf_symbol',
          elf_path: elfPath.trim(),
          symbol_name: elfSymbol.trim() || '_SEGGER_RTT',
        };
      }

      return {
        kind: 'probe_rs',
        probe_selector: probeSelector || null,
        chip,
        protocol,
        speed_khz: speed,
        attach_under_reset: attachUnderReset,
        scan_mode: scanMode,
      };
    }

    if (tab === 'tcp') {
      const host = tcpHost.trim();
      const port = Number.parseInt(tcpPort, 10);
      if (!host || !Number.isFinite(port) || port < 1 || port > 65535) {
        setFeedback({ kind: 'err', msg: t('rtt.config.invalidHost') });
        return null;
      }
      return {
        kind: 'tcp',
        host,
        port,
        auto_reconnect: tcpAutoReconnect,
      };
    }

    return {
      kind: 'mock',
      interval_ms: Math.max(20, Number.parseInt(mockIntervalMs, 10) || 250),
      burst_lines: Math.max(1, Math.min(500, Number.parseInt(mockBurstLines, 10) || 1)),
      with_ansi: mockWithAnsi,
    };
  };

  const handlePickElf = async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [
          { name: 'ELF / AXF Firmware', extensions: ['elf', 'axf', 'out'] },
          { name: 'All Files', extensions: ['*'] },
        ],
      });
      if (typeof selected === 'string') {
        setElfPath(selected);
        setElfResult(null);
      }
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatApiError(err) });
    }
  };

  const handleResolveElf = async () => {
    if (!elfPath.trim()) return;
    setElfResolving(true);
    setFeedback(null);
    try {
      const info = await rttResolveElfSymbol(
        elfPath.trim(),
        elfSymbol.trim() || '_SEGGER_RTT'
      );
      setElfResult(info);
    } catch (err) {
      setElfResult(null);
      setFeedback({ kind: 'err', msg: formatApiError(err) });
    } finally {
      setElfResolving(false);
    }
  };

  const handleSavePreset = async () => {
    const cfg = buildConfig();
    if (!cfg) return;
    const name = presetName.trim();
    if (!name) return;
    try {
      const preset: RttPreset = {
        id: selectedPresetId || crypto.randomUUID(),
        name,
        config: cfg,
        default_recording: recordingConfig,
        updated_at: new Date().toISOString(),
      };
      const updated = await rttSavePreset(preset);
      onPresetsChange(updated);
      setSelectedPresetId(preset.id);
      setFeedback({ kind: 'ok', msg: t('rtt.config.presetSaved') });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatApiError(err) });
    }
  };

  const handleDeletePreset = async () => {
    if (!selectedPresetId) return;
    try {
      const updated = await rttDeletePreset(selectedPresetId);
      onPresetsChange(updated);
      setSelectedPresetId('');
      setPresetName('');
      setFeedback({ kind: 'ok', msg: t('rtt.config.presetDeleted') });
    } catch (err) {
      setFeedback({ kind: 'err', msg: formatApiError(err) });
    }
  };

  const handleLoadPreset = (id: string) => {
    setSelectedPresetId(id);
    const p = presets.find((item) => item.id === id);
    if (!p) return;
    setPresetName(p.name);
    setTab(p.config.kind);
    if (p.config.kind === 'probe_rs') {
      setProbeSelector(p.config.probe_selector ?? '');
      setChipQuery(p.config.chip);
      setProtocol(p.config.protocol);
      setSpeedKhz(String(p.config.speed_khz));
      setAttachUnderReset(p.config.attach_under_reset);
      setScanModeType(p.config.scan_mode.mode);
      if (p.config.scan_mode.mode === 'exact_address') {
        setExactAddrText(formatHexAddress(p.config.scan_mode.address));
      } else if (p.config.scan_mode.mode === 'address_range') {
        setRangeStartText(formatHexAddress(p.config.scan_mode.start));
        setRangeEndText(formatHexAddress(p.config.scan_mode.end));
      } else if (p.config.scan_mode.mode === 'elf_symbol') {
        setElfPath(p.config.scan_mode.elf_path);
        setElfSymbol(p.config.scan_mode.symbol_name || '_SEGGER_RTT');
      }
    } else if (p.config.kind === 'tcp') {
      setTcpHost(p.config.host);
      setTcpPort(String(p.config.port));
      setTcpAutoReconnect(p.config.auto_reconnect);
    } else {
      setMockIntervalMs(String(p.config.interval_ms));
      setMockBurstLines(String(p.config.burst_lines));
      setMockWithAnsi(p.config.with_ansi);
    }
  };

  const handleApply = (connectNow: boolean) => {
    const cfg = buildConfig();
    if (!cfg) return;
    onApply(cfg, connectNow);
    onClose();
  };

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-input)',
    borderColor: 'var(--border-default)',
    color: 'var(--text-primary)',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--bg-modal-backdrop)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
        }}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            {t('rtt.config.title')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:opacity-80"
            style={{ color: 'var(--text-muted)' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Transport Tabs */}
        <div
          className="flex border-b px-4 pt-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {(
            [
              { id: 'probe_rs', label: t('rtt.config.tabProbeRs'), icon: Cpu },
              { id: 'tcp', label: t('rtt.config.tabTcp'), icon: Network },
              { id: 'mock', label: t('rtt.config.tabMock'), icon: Sparkles },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setFeedback(null);
                }}
                className="flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
                style={{
                  borderColor: active ? 'var(--accent-primary)' : 'transparent',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
              >
                <Icon size={13} />
                {label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
          {tab === 'probe_rs' && (
            <div className="space-y-3">
              {/* Probe selector */}
              <div className="space-y-1">
                <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {t('rtt.config.probe')}
                </label>
                <div className="flex gap-2">
                  <select
                    value={probeSelector}
                    onChange={(e) => setProbeSelector(e.target.value)}
                    className="h-8 flex-1 rounded border px-2 text-xs"
                    style={inputStyle}
                  >
                    <option value="">{t('rtt.config.probeAuto')}</option>
                    {probes.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.probe_type}
                        {p.serial_number ? ` · ${p.serial_number}` : ''})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => void refreshProbes()}
                    disabled={loadingProbes}
                    title={t('rtt.config.refreshProbes')}
                    className="flex h-8 items-center gap-1 rounded border px-2.5 text-xs transition-colors hover:brightness-110 disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-default)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <RefreshCw size={12} className={loadingProbes ? 'animate-spin' : ''} />
                    {t('common.refresh')}
                  </button>
                </div>
                {probes.length === 0 && !loadingProbes && (
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {t('rtt.config.noProbes')}
                  </p>
                )}
              </div>

              {/* Searchable chip picker */}
              <div className="relative space-y-1">
                <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {t('rtt.config.chip')}
                </label>
                <input
                  type="text"
                  value={chipQuery}
                  onChange={(e) => {
                    setChipQuery(e.target.value);
                    setShowChipDropdown(true);
                  }}
                  onFocus={() => setShowChipDropdown(true)}
                  onBlur={() => window.setTimeout(() => setShowChipDropdown(false), 180)}
                  placeholder={t('rtt.config.chipPlaceholder')}
                  className="h-8 w-full rounded border px-2.5 font-mono text-xs outline-none"
                  style={inputStyle}
                />
                {showChipDropdown && (
                  <div
                    className="absolute right-0 left-0 z-20 mt-1 max-h-48 overflow-y-auto rounded border py-1 shadow-lg"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    {chipResults.length === 0 ? (
                      <div className="px-3 py-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {t('rtt.config.chipNoMatch')}
                      </div>
                    ) : (
                      chipResults.map((c) => (
                        <button
                          key={`${c.family}-${c.name}`}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setChipQuery(c.name);
                            setShowChipDropdown(false);
                          }}
                          className="flex w-full items-center justify-between px-3 py-1.5 text-left text-xs hover:bg-white/[0.06]"
                        >
                          <span className="font-mono" style={{ color: 'var(--text-primary)' }}>
                            {c.name}
                          </span>
                          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            {c.family}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Protocol / Speed / Attach under reset */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {t('rtt.config.protocol')}
                  </label>
                  <select
                    value={protocol}
                    onChange={(e) => setProtocol(e.target.value as WireProtocol)}
                    className="h-8 w-full rounded border px-2 text-xs"
                    style={inputStyle}
                  >
                    <option value="swd">SWD</option>
                    <option value="jtag">JTAG</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {t('rtt.config.speedKhz')}
                  </label>
                  <input
                    type="number"
                    min={100}
                    step={500}
                    value={speedKhz}
                    onChange={(e) => setSpeedKhz(e.target.value)}
                    className="h-8 w-full rounded border px-2 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>

                <label className="flex cursor-pointer items-end gap-2 pb-1.5">
                  <input
                    type="checkbox"
                    checked={attachUnderReset}
                    onChange={(e) => setAttachUnderReset(e.target.checked)}
                    className="accent-blue-500"
                  />
                  <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                    {t('rtt.config.attachUnderReset')}
                  </span>
                </label>
              </div>

              {/* RTT Scan Mode */}
              <div
                className="space-y-2.5 rounded border p-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                  {t('rtt.config.scanMode')}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(
                    [
                      { id: 'auto_ram', label: t('rtt.config.scanAutoRam') },
                      { id: 'exact_address', label: t('rtt.config.scanExact') },
                      { id: 'address_range', label: t('rtt.config.scanRange') },
                      { id: 'elf_symbol', label: t('rtt.config.scanElf') },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setScanModeType(m.id)}
                      className="rounded border px-2 py-1.5 text-[11px] font-medium transition-colors"
                      style={
                        scanModeType === m.id
                          ? {
                              backgroundColor: 'var(--accent-primary-soft)',
                              borderColor: 'var(--accent-primary-border)',
                              color: 'var(--accent-primary)',
                            }
                          : {
                              backgroundColor: 'var(--bg-panel)',
                              borderColor: 'var(--border-default)',
                              color: 'var(--text-secondary)',
                            }
                      }
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                {scanModeType === 'exact_address' && (
                  <div className="space-y-1">
                    <label className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {t('rtt.config.exactAddress')}
                    </label>
                    <input
                      type="text"
                      value={exactAddrText}
                      onChange={(e) => setExactAddrText(e.target.value)}
                      placeholder="0x20000000"
                      className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                      style={inputStyle}
                    />
                  </div>
                )}

                {scanModeType === 'address_range' && (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {t('rtt.config.rangeStart')}
                      </label>
                      <input
                        type="text"
                        value={rangeStartText}
                        onChange={(e) => setRangeStartText(e.target.value)}
                        placeholder="0x20000000"
                        className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                        style={inputStyle}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {t('rtt.config.rangeEnd')}
                      </label>
                      <input
                        type="text"
                        value={rangeEndText}
                        onChange={(e) => setRangeEndText(e.target.value)}
                        placeholder="0x20020000"
                        className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                        style={inputStyle}
                      />
                    </div>
                  </div>
                )}

                {scanModeType === 'elf_symbol' && (
                  <div className="space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={elfPath}
                        onChange={(e) => setElfPath(e.target.value)}
                        placeholder={t('rtt.config.elfPath')}
                        className="h-8 flex-1 rounded border px-2.5 font-mono text-xs"
                        style={inputStyle}
                      />
                      <button
                        type="button"
                        onClick={() => void handlePickElf()}
                        className="flex h-8 items-center gap-1 rounded border px-2.5 text-xs hover:brightness-110"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--border-default)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        <FolderOpen size={13} />
                        {t('common.browse')}
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={elfSymbol}
                        onChange={(e) => setElfSymbol(e.target.value)}
                        placeholder="_SEGGER_RTT"
                        className="h-8 flex-1 rounded border px-2.5 font-mono text-xs"
                        style={inputStyle}
                      />
                      <button
                        type="button"
                        onClick={() => void handleResolveElf()}
                        disabled={elfResolving || !elfPath.trim()}
                        className="flex h-8 items-center gap-1 rounded border px-2.5 text-xs hover:brightness-110 disabled:opacity-50"
                        style={{
                          backgroundColor: 'var(--bg-panel)',
                          borderColor: 'var(--accent-primary-border)',
                          color: 'var(--accent-primary)',
                        }}
                      >
                        <FileSearch size={13} />
                        {t('rtt.config.elfResolve')}
                      </button>
                    </div>
                    {elfResult && (
                      <div
                        className="rounded px-2.5 py-1.5 font-mono text-[11px]"
                        style={{
                          backgroundColor: 'var(--status-connected-bg)',
                          color: 'var(--status-connected)',
                        }}
                      >
                        {t('rtt.config.elfResolved', {
                          address: formatHexAddress(elfResult.address),
                          size: elfResult.size,
                          section: elfResult.section_name ?? '-',
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'tcp' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1 sm:col-span-2">
                  <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {t('rtt.config.host')}
                  </label>
                  <input
                    type="text"
                    value={tcpHost}
                    onChange={(e) => setTcpHost(e.target.value)}
                    placeholder="127.0.0.1"
                    className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {t('rtt.config.port')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={65535}
                    value={tcpPort}
                    onChange={(e) => setTcpPort(e.target.value)}
                    placeholder="19021"
                    className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={tcpAutoReconnect}
                  onChange={(e) => setTcpAutoReconnect(e.target.checked)}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-secondary)' }}>
                  {t('rtt.config.autoReconnect')}
                </span>
              </label>
            </div>
          )}

          {tab === 'mock' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {t('rtt.config.mockInterval')}
                  </label>
                  <input
                    type="number"
                    min={20}
                    step={50}
                    value={mockIntervalMs}
                    onChange={(e) => setMockIntervalMs(e.target.value)}
                    className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-medium" style={{ color: 'var(--text-secondary)' }}>
                    {t('rtt.config.mockBurst')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={mockBurstLines}
                    onChange={(e) => setMockBurstLines(e.target.value)}
                    className="h-8 w-full rounded border px-2.5 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={mockWithAnsi}
                  onChange={(e) => setMockWithAnsi(e.target.checked)}
                  className="accent-blue-500"
                />
                <span style={{ color: 'var(--text-secondary)' }}>
                  {t('rtt.config.mockAnsi')}
                </span>
              </label>
            </div>
          )}

          {/* Presets bar */}
          <div
            className="space-y-2 rounded border p-3"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-2">
              <select
                value={selectedPresetId}
                onChange={(e) => handleLoadPreset(e.target.value)}
                className="h-7 max-w-[180px] rounded border px-2 text-xs"
                style={inputStyle}
              >
                <option value="">{t('rtt.action.selectPreset')}</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder={t('rtt.config.presetNamePlaceholder')}
                className="h-7 min-w-0 flex-1 rounded border px-2 text-xs"
                style={inputStyle}
              />
              <button
                type="button"
                onClick={() => void handleSavePreset()}
                disabled={!presetName.trim()}
                className="flex h-7 items-center gap-1 rounded border px-2 text-xs hover:brightness-110 disabled:opacity-45"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <Save size={12} />
                {t('common.save')}
              </button>
              {selectedPresetId && (
                <button
                  type="button"
                  onClick={() => void handleDeletePreset()}
                  title={t('rtt.action.deletePreset')}
                  className="flex h-7 w-7 items-center justify-center rounded border hover:brightness-110"
                  style={{
                    backgroundColor: 'var(--bg-panel)',
                    borderColor: 'var(--border-default)',
                    color: 'var(--status-error)',
                  }}
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          </div>

          {feedback && (
            <div
              className="rounded px-3 py-1.5 text-xs"
              style={{
                backgroundColor:
                  feedback.kind === 'ok'
                    ? 'var(--status-connected-bg)'
                    : 'var(--status-error-bg)',
                color:
                  feedback.kind === 'ok'
                    ? 'var(--status-connected)'
                    : 'var(--status-error)',
              }}
            >
              {feedback.msg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 border-t px-4 py-3"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded border px-3 text-xs hover:brightness-110"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--border-default)',
              color: 'var(--text-secondary)',
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => handleApply(false)}
            className="h-8 rounded border px-3 text-xs font-medium hover:brightness-110"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--accent-primary-border)',
              color: 'var(--accent-primary)',
            }}
          >
            {t('rtt.config.apply')}
          </button>
          <button
            type="button"
            onClick={() => handleApply(true)}
            className="h-8 rounded px-4 text-xs font-medium hover:brightness-110"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
            }}
          >
            {t('rtt.config.applyAndConnect')}
          </button>
        </div>
      </div>
    </div>
  );
};

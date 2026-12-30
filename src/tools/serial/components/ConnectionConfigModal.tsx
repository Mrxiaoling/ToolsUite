import React, { useEffect, useState } from 'react';
import { RefreshCw, Save, Trash2, X } from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  formatSerialError,
  serialDeletePreset,
  serialSavePreset,
} from '../api';
import type {
  FrameParserConfig,
  MockSerialProfile,
  SerialDataBits,
  SerialFlowControl,
  SerialParity,
  SerialPortInfo,
  SerialPreset,
  SerialRecordingConfig,
  SerialStopBits,
  SerialTransportConfig,
} from '../types';
import { BAUD_PRESETS } from './ConnectionBar';

export interface ConnectionConfigModalProps {
  open: boolean;
  initialConfig: SerialTransportConfig;
  parserConfig: FrameParserConfig;
  recordingConfig: SerialRecordingConfig;
  ports: SerialPortInfo[];
  portsLoading: boolean;
  presets: SerialPreset[];
  onClose: () => void;
  onRefreshPorts: () => void;
  onApply: (config: SerialTransportConfig, connectNow: boolean) => void;
  onPresetsChange: (presets: SerialPreset[]) => void;
}

type TabKind = SerialTransportConfig['kind'];

export const ConnectionConfigModal: React.FC<ConnectionConfigModalProps> = ({
  open,
  initialConfig,
  parserConfig,
  recordingConfig,
  ports,
  portsLoading,
  presets,
  onClose,
  onRefreshPorts,
  onApply,
  onPresetsChange,
}) => {
  const t = useT();
  const [tab, setTab] = useState<TabKind>(initialConfig.kind);

  // UART fields
  const [portName, setPortName] = useState('');
  const [baudRate, setBaudRate] = useState('115200');
  const [dataBits, setDataBits] = useState<SerialDataBits>('eight');
  const [parity, setParity] = useState<SerialParity>('none');
  const [stopBits, setStopBits] = useState<SerialStopBits>('one');
  const [flowControl, setFlowControl] = useState<SerialFlowControl>('none');
  const [dtr, setDtr] = useState(false);
  const [rts, setRts] = useState(false);

  // TCP Client fields
  const [tcpHost, setTcpHost] = useState('127.0.0.1');
  const [tcpPort, setTcpPort] = useState('9000');
  const [autoReconnect, setAutoReconnect] = useState(true);

  // TCP Server fields
  const [bindHost, setBindHost] = useState('0.0.0.0');
  const [serverPort, setServerPort] = useState('9000');

  // UDP fields
  const [udpBindHost, setUdpBindHost] = useState('0.0.0.0');
  const [udpBindPort, setUdpBindPort] = useState('9001');
  const [udpRemoteHost, setUdpRemoteHost] = useState('');
  const [udpRemotePort, setUdpRemotePort] = useState('');

  // Mock fields
  const [mockProfile, setMockProfile] = useState<MockSerialProfile>('modbus_slave');
  const [mockInterval, setMockInterval] = useState('1500');

  // Preset state
  const [presetName, setPresetName] = useState('');
  const [activePresetId, setActivePresetId] = useState('');
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'ok'; text: string } | null>(
    null
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(initialConfig.kind);
    setFeedback(null);
    if (initialConfig.kind === 'uart') {
      setPortName(initialConfig.port_name);
      setBaudRate(String(initialConfig.baud_rate));
      setDataBits(initialConfig.data_bits);
      setParity(initialConfig.parity);
      setStopBits(initialConfig.stop_bits);
      setFlowControl(initialConfig.flow_control);
      setDtr(initialConfig.dtr);
      setRts(initialConfig.rts);
    } else if (initialConfig.kind === 'tcp_client') {
      setTcpHost(initialConfig.host);
      setTcpPort(String(initialConfig.port));
      setAutoReconnect(initialConfig.auto_reconnect);
    } else if (initialConfig.kind === 'tcp_server') {
      setBindHost(initialConfig.bind_host);
      setServerPort(String(initialConfig.port));
    } else if (initialConfig.kind === 'udp') {
      setUdpBindHost(initialConfig.bind_host);
      setUdpBindPort(String(initialConfig.bind_port));
      setUdpRemoteHost(initialConfig.remote_host ?? '');
      setUdpRemotePort(initialConfig.remote_port ? String(initialConfig.remote_port) : '');
    } else {
      setMockProfile(initialConfig.profile);
      setMockInterval(String(initialConfig.interval_ms));
    }
  }, [open, initialConfig]);

  if (!open) return null;

  const buildConfig = (): { config: SerialTransportConfig | null; error: string | null } => {
    switch (tab) {
      case 'uart': {
        const cleanedPort = portName.trim();
        if (!cleanedPort) {
          return { config: null, error: t('serial.config.invalidPort') };
        }
        const baud = Number.parseInt(baudRate.trim(), 10);
        if (!Number.isFinite(baud) || baud <= 0 || baud > 12_000_000) {
          return { config: null, error: t('serial.config.invalidBaud') };
        }
        return {
          config: {
            kind: 'uart',
            port_name: cleanedPort,
            baud_rate: baud,
            data_bits: dataBits,
            parity,
            stop_bits: stopBits,
            flow_control: flowControl,
            dtr,
            rts,
          },
          error: null,
        };
      }
      case 'tcp_client': {
        const h = tcpHost.trim();
        const p = Number.parseInt(tcpPort.trim(), 10);
        if (!h || !Number.isFinite(p) || p <= 0 || p > 65535) {
          return { config: null, error: t('serial.config.invalidHost') };
        }
        return {
          config: {
            kind: 'tcp_client',
            host: h,
            port: p,
            auto_reconnect: autoReconnect,
          },
          error: null,
        };
      }
      case 'tcp_server': {
        const h = bindHost.trim();
        const p = Number.parseInt(serverPort.trim(), 10);
        if (!h || !Number.isFinite(p) || p <= 0 || p > 65535) {
          return { config: null, error: t('serial.config.invalidHost') };
        }
        return {
          config: {
            kind: 'tcp_server',
            bind_host: h,
            port: p,
          },
          error: null,
        };
      }
      case 'udp': {
        const bh = udpBindHost.trim();
        const bp = Number.parseInt(udpBindPort.trim(), 10);
        if (!bh || !Number.isFinite(bp) || bp < 0 || bp > 65535) {
          return { config: null, error: t('serial.config.invalidHost') };
        }
        const rh = udpRemoteHost.trim();
        const rpText = udpRemotePort.trim();
        let rp: number | null = null;
        if (rh || rpText) {
          const parsedRp = Number.parseInt(rpText, 10);
          if (!rh || !Number.isFinite(parsedRp) || parsedRp <= 0 || parsedRp > 65535) {
            return { config: null, error: t('serial.config.invalidHost') };
          }
          rp = parsedRp;
        }
        return {
          config: {
            kind: 'udp',
            bind_host: bh,
            bind_port: bp,
            remote_host: rh || null,
            remote_port: rp,
          },
          error: null,
        };
      }
      case 'mock': {
        const interval = Math.max(100, Number.parseInt(mockInterval.trim(), 10) || 1500);
        return {
          config: {
            kind: 'mock',
            profile: mockProfile,
            interval_ms: interval,
          },
          error: null,
        };
      }
    }
  };

  const handleApply = (connectNow: boolean) => {
    const { config, error } = buildConfig();
    if (!config || error) {
      setFeedback({ kind: 'error', text: error ?? 'Invalid configuration' });
      return;
    }
    onApply(config, connectNow);
    onClose();
  };

  const handleSavePreset = async () => {
    const name = presetName.trim();
    if (!name) return;
    const { config, error } = buildConfig();
    if (!config || error) {
      setFeedback({ kind: 'error', text: error ?? 'Invalid configuration' });
      return;
    }
    setSaving(true);
    try {
      const id =
        activePresetId && presets.some((p) => p.id === activePresetId && p.name === name)
          ? activePresetId
          : `sp-${Date.now()}`;
      const preset: SerialPreset = {
        id,
        name,
        config,
        parser_config: parserConfig,
        default_recording: recordingConfig.output_dir ? recordingConfig : null,
        updated_at: new Date().toISOString(),
      };
      const updated = await serialSavePreset(preset);
      onPresetsChange(updated);
      setActivePresetId(id);
      setFeedback({ kind: 'ok', text: t('serial.config.presetSaved') });
    } catch (err) {
      setFeedback({ kind: 'error', text: formatSerialError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePreset = async () => {
    if (!activePresetId) return;
    setSaving(true);
    try {
      const updated = await serialDeletePreset(activePresetId);
      onPresetsChange(updated);
      setActivePresetId('');
      setPresetName('');
      setFeedback({ kind: 'ok', text: t('serial.config.presetDeleted') });
    } catch (err) {
      setFeedback({ kind: 'error', text: formatSerialError(err) });
    } finally {
      setSaving(false);
    }
  };

  const loadPreset = (presetId: string) => {
    setActivePresetId(presetId);
    const p = presets.find((item) => item.id === presetId);
    if (!p) return;
    setPresetName(p.name);
    setTab(p.config.kind);
    if (p.config.kind === 'uart') {
      setPortName(p.config.port_name);
      setBaudRate(String(p.config.baud_rate));
      setDataBits(p.config.data_bits);
      setParity(p.config.parity);
      setStopBits(p.config.stop_bits);
      setFlowControl(p.config.flow_control);
      setDtr(p.config.dtr);
      setRts(p.config.rts);
    } else if (p.config.kind === 'tcp_client') {
      setTcpHost(p.config.host);
      setTcpPort(String(p.config.port));
      setAutoReconnect(p.config.auto_reconnect);
    } else if (p.config.kind === 'tcp_server') {
      setBindHost(p.config.bind_host);
      setServerPort(String(p.config.port));
    } else if (p.config.kind === 'udp') {
      setUdpBindHost(p.config.bind_host);
      setUdpBindPort(String(p.config.bind_port));
      setUdpRemoteHost(p.config.remote_host ?? '');
      setUdpRemotePort(p.config.remote_port ? String(p.config.remote_port) : '');
    } else {
      setMockProfile(p.config.profile);
      setMockInterval(String(p.config.interval_ms));
    }
  };

  const tabs: Array<{ id: TabKind; label: string }> = [
    { id: 'uart', label: t('serial.config.tabUart') },
    { id: 'tcp_client', label: t('serial.config.tabTcpClient') },
    { id: 'tcp_server', label: t('serial.config.tabTcpServer') },
    { id: 'udp', label: t('serial.udp.tab') },
    { id: 'mock', label: t('serial.config.tabMock') },
  ];

  const inputStyle: React.CSSProperties = {
    backgroundColor: 'var(--bg-input)',
    borderColor: 'var(--border-default)',
    color: 'var(--text-primary)',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--bg-modal-backdrop)' }}
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-lg flex-col rounded-lg border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-lg)',
          color: 'var(--text-primary)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex items-center justify-between border-b px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold">{t('serial.config.title')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 hover:opacity-75"
            style={{ color: 'var(--text-muted)' }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          className="flex border-b px-4 pt-2"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setFeedback(null);
                }}
                className="border-b-2 px-3 pb-2 text-xs font-medium transition-colors"
                style={{
                  borderColor: active ? 'var(--accent-primary)' : 'transparent',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex flex-col gap-3 px-4 py-4 text-xs">
          {tab === 'uart' && (
            <>
              <div className="flex flex-col gap-1">
                <label style={{ color: 'var(--text-secondary)' }}>
                  {t('serial.config.port')}
                </label>
                <div className="flex gap-1.5">
                  <select
                    value={portName}
                    onChange={(e) => setPortName(e.target.value)}
                    className="h-8 flex-1 rounded border px-2 font-mono text-xs"
                    style={inputStyle}
                  >
                    <option value="">{t('serial.config.selectPort')}</option>
                    {portName && !ports.some((p) => p.port_name === portName) && (
                      <option value={portName}>{portName}</option>
                    )}
                    {ports.map((p) => (
                      <option key={p.port_name} value={p.port_name}>
                        {p.port_name}
                        {p.description ? ` — ${p.description}` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={onRefreshPorts}
                    disabled={portsLoading}
                    title={t('serial.action.refreshPorts')}
                    className="flex h-8 w-8 items-center justify-center rounded border hover:brightness-110"
                    style={{
                      backgroundColor: 'var(--bg-panel)',
                      borderColor: 'var(--border-default)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <RefreshCw size={13} className={portsLoading ? 'animate-spin' : ''} />
                  </button>
                </div>
                {ports.length === 0 && (
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {t('serial.config.noPorts')}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.config.baudRate')}
                  </label>
                  <input
                    list="serial-baud-presets"
                    value={baudRate}
                    onChange={(e) => setBaudRate(e.target.value)}
                    className="font-mono-tabular h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  />
                  <datalist id="serial-baud-presets">
                    {BAUD_PRESETS.map((b) => (
                      <option key={b} value={String(b)} />
                    ))}
                  </datalist>
                </div>
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.config.dataBits')}
                  </label>
                  <select
                    value={dataBits}
                    onChange={(e) => setDataBits(e.target.value as SerialDataBits)}
                    className="h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  >
                    <option value="eight">8</option>
                    <option value="seven">7</option>
                    <option value="six">6</option>
                    <option value="five">5</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.config.parity')}
                  </label>
                  <select
                    value={parity}
                    onChange={(e) => setParity(e.target.value as SerialParity)}
                    className="h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  >
                    <option value="none">{t('serial.config.parityNone')}</option>
                    <option value="odd">{t('serial.config.parityOdd')}</option>
                    <option value="even">{t('serial.config.parityEven')}</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.config.stopBits')}
                  </label>
                  <select
                    value={stopBits}
                    onChange={(e) => setStopBits(e.target.value as SerialStopBits)}
                    className="h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  >
                    <option value="one">1</option>
                    <option value="two">2</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 items-end gap-3">
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.config.flowControl')}
                  </label>
                  <select
                    value={flowControl}
                    onChange={(e) => setFlowControl(e.target.value as SerialFlowControl)}
                    className="h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  >
                    <option value="none">{t('serial.config.flowNone')}</option>
                    <option value="software">{t('serial.config.flowSoftware')}</option>
                    <option value="hardware">{t('serial.config.flowHardware')}</option>
                  </select>
                </div>
                <div className="flex h-8 items-center gap-4">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={dtr}
                      onChange={(e) => setDtr(e.target.checked)}
                    />
                    <span>{t('serial.config.dtr')}</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={rts}
                      onChange={(e) => setRts(e.target.checked)}
                    />
                    <span>{t('serial.config.rts')}</span>
                  </label>
                </div>
              </div>
            </>
          )}

          {tab === 'tcp_client' && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.config.host')}
                  </label>
                  <input
                    value={tcpHost}
                    onChange={(e) => setTcpHost(e.target.value)}
                    placeholder="127.0.0.1"
                    className="h-8 rounded border px-2 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.config.tcpPort')}
                  </label>
                  <input
                    value={tcpPort}
                    onChange={(e) => setTcpPort(e.target.value)}
                    placeholder="9000"
                    className="font-mono-tabular h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  />
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={autoReconnect}
                  onChange={(e) => setAutoReconnect(e.target.checked)}
                />
                <span>{t('serial.config.autoReconnect')}</span>
              </label>
            </div>
          )}

          {tab === 'tcp_server' && (
            <div className="grid grid-cols-3 gap-3">
              <div className="col-span-2 flex flex-col gap-1">
                <label style={{ color: 'var(--text-secondary)' }}>
                  {t('serial.config.bindHost')}
                </label>
                <input
                  value={bindHost}
                  onChange={(e) => setBindHost(e.target.value)}
                  placeholder="0.0.0.0"
                  className="h-8 rounded border px-2 font-mono text-xs"
                  style={inputStyle}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label style={{ color: 'var(--text-secondary)' }}>
                  {t('serial.config.tcpPort')}
                </label>
                <input
                  value={serverPort}
                  onChange={(e) => setServerPort(e.target.value)}
                  placeholder="9000"
                  className="font-mono-tabular h-8 rounded border px-2 text-xs"
                  style={inputStyle}
                />
              </div>
            </div>
          )}

          {tab === 'udp' && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.udp.bindHost')}
                  </label>
                  <input
                    value={udpBindHost}
                    onChange={(e) => setUdpBindHost(e.target.value)}
                    placeholder="0.0.0.0"
                    className="h-8 rounded border px-2 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.udp.bindPort')}
                  </label>
                  <input
                    value={udpBindPort}
                    onChange={(e) => setUdpBindPort(e.target.value)}
                    placeholder="9001"
                    className="font-mono-tabular h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2 flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.udp.remoteHost')}
                  </label>
                  <input
                    value={udpRemoteHost}
                    onChange={(e) => setUdpRemoteHost(e.target.value)}
                    placeholder="127.0.0.1"
                    className="h-8 rounded border px-2 font-mono text-xs"
                    style={inputStyle}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label style={{ color: 'var(--text-secondary)' }}>
                    {t('serial.udp.remotePort')}
                  </label>
                  <input
                    value={udpRemotePort}
                    onChange={(e) => setUdpRemotePort(e.target.value)}
                    placeholder="9002"
                    className="font-mono-tabular h-8 rounded border px-2 text-xs"
                    style={inputStyle}
                  />
                </div>
              </div>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {t('serial.udp.optionalHint')}
              </span>
            </div>
          )}

          {tab === 'mock' && (
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label style={{ color: 'var(--text-secondary)' }}>
                  {t('serial.config.mockProfile')}
                </label>
                <select
                  value={mockProfile}
                  onChange={(e) => setMockProfile(e.target.value as MockSerialProfile)}
                  className="h-8 rounded border px-2 text-xs"
                  style={inputStyle}
                >
                  <option value="modbus_slave">{t('serial.config.mockModbus')}</option>
                  <option value="at_device">{t('serial.config.mockAt')}</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label style={{ color: 'var(--text-secondary)' }}>
                  {t('serial.config.mockInterval')}
                </label>
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={mockInterval}
                  onChange={(e) => setMockInterval(e.target.value)}
                  className="font-mono-tabular h-8 rounded border px-2 text-xs"
                  style={inputStyle}
                />
              </div>
            </div>
          )}

          {/* Presets CRUD bar */}
          <div
            className="mt-1 flex flex-col gap-2 rounded border p-2.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <div className="flex items-center gap-2">
              <select
                value={activePresetId}
                onChange={(e) => loadPreset(e.target.value)}
                className="h-7 flex-1 rounded border px-2 text-xs"
                style={inputStyle}
              >
                <option value="">{t('serial.action.selectPreset')}</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleDeletePreset}
                disabled={!activePresetId || saving}
                title={t('serial.action.deletePreset')}
                className="flex h-7 w-7 items-center justify-center rounded border disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--status-error)',
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder={t('serial.config.presetNamePlaceholder')}
                className="h-7 flex-1 rounded border px-2 text-xs"
                style={inputStyle}
              />
              <button
                type="button"
                onClick={handleSavePreset}
                disabled={!presetName.trim() || saving}
                className="flex h-7 items-center gap-1 rounded border px-2.5 text-xs font-medium disabled:opacity-40"
                style={{
                  backgroundColor: 'var(--bg-panel)',
                  borderColor: 'var(--border-default)',
                  color: 'var(--text-primary)',
                }}
              >
                <Save size={12} />
                <span>{t('serial.action.savePreset')}</span>
              </button>
            </div>
          </div>

          {feedback && (
            <div
              className="rounded px-2.5 py-1.5 text-[11px]"
              style={{
                backgroundColor:
                  feedback.kind === 'error'
                    ? 'var(--status-error-bg)'
                    : 'var(--status-connected-bg)',
                color:
                  feedback.kind === 'error'
                    ? 'var(--status-error)'
                    : 'var(--status-connected)',
              }}
            >
              {feedback.text}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex items-center justify-end gap-2 border-t px-4 py-3"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded border px-3 text-xs"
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
            className="h-8 rounded border px-3 text-xs font-medium"
            style={{
              backgroundColor: 'var(--bg-panel)',
              borderColor: 'var(--accent-primary-border)',
              color: 'var(--accent-primary)',
            }}
          >
            {t('serial.action.apply')}
          </button>
          <button
            type="button"
            onClick={() => handleApply(true)}
            className="h-8 rounded px-3 text-xs font-medium"
            style={{
              backgroundColor: 'var(--accent-primary)',
              color: 'var(--text-inverse)',
            }}
          >
            {t('serial.config.applyAndConnect')}
          </button>
        </div>
      </div>
    </div>
  );
};

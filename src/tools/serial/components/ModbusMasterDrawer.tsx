import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  Loader2,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useT } from '@/core/i18n';
import {
  formatSerialError,
  serialModbusPreview,
  serialModbusTransact,
} from '../api';
import type {
  ModbusPreviewResult,
  ModbusProtocol,
  ModbusRequest,
  ModbusTransactionResult,
  ModbusTxnStatus,
  SerialTransportConfig,
  SerialTxTaskKind,
} from '../types';

export interface ModbusMasterDrawerProps {
  sessionId: string;
  connected: boolean;
  transportKind: SerialTransportConfig['kind'];
  targetClientId: string | null;
  activeTxTask: SerialTxTaskKind;
  onAcquireTxTask: (kind: Exclude<SerialTxTaskKind, null>) => boolean;
  onReleaseTxTask: (kind?: SerialTxTaskKind) => void;
}

const FC_OPTIONS: { code: number; labelKey: Parameters<ReturnType<typeof useT>>[0] }[] = [
  { code: 0x01, labelKey: 'serial.modbus.fc01' },
  { code: 0x02, labelKey: 'serial.modbus.fc02' },
  { code: 0x03, labelKey: 'serial.modbus.fc03' },
  { code: 0x04, labelKey: 'serial.modbus.fc04' },
  { code: 0x05, labelKey: 'serial.modbus.fc05' },
  { code: 0x06, labelKey: 'serial.modbus.fc06' },
  { code: 0x0f, labelKey: 'serial.modbus.fc0f' },
  { code: 0x10, labelKey: 'serial.modbus.fc10' },
];

const WRITE_FCS = new Set([0x05, 0x06, 0x0f, 0x10]);
const MAX_HISTORY = 20;

function parseAddress(input: string): number {
  const s = input.trim();
  if (!s) return 0;
  const val = s.toLowerCase().startsWith('0x')
    ? Number.parseInt(s.slice(2), 16)
    : Number.parseInt(s, 10);
  if (!Number.isFinite(val)) return 0;
  return Math.min(0xffff, Math.max(0, val));
}

function parseValuesList(input: string): number[] {
  return input
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const n = s.toLowerCase().startsWith('0x')
        ? Number.parseInt(s.slice(2), 16)
        : Number.parseInt(s, 10);
      return Number.isFinite(n) ? n & 0xffff : 0;
    });
}

function parseCoilsList(input: string): boolean[] {
  return input
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .map((s) => s === '1' || s === 'true' || s === 'on');
}

function toSigned16(v: number): number {
  const u = v & 0xffff;
  return u >= 0x8000 ? u - 0x10000 : u;
}

function pairFloat32Be(hi: number, lo: number): string {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint16(0, hi & 0xffff, false);
  view.setUint16(2, lo & 0xffff, false);
  const f = view.getFloat32(0, false);
  if (!Number.isFinite(f)) return '—';
  return f.toPrecision(6);
}

function statusMeta(status: ModbusTxnStatus): {
  labelKey: Parameters<ReturnType<typeof useT>>[0];
  color: string;
  bg: string;
} {
  switch (status) {
    case 'ok':
      return {
        labelKey: 'serial.modbus.statusOk',
        color: 'var(--status-connected)',
        bg: 'var(--status-connected-bg)',
      };
    case 'exception':
      return {
        labelKey: 'serial.modbus.statusException',
        color: 'var(--status-connecting)',
        bg: 'var(--status-connecting-bg)',
      };
    case 'timeout':
      return {
        labelKey: 'serial.modbus.statusTimeout',
        color: 'var(--status-connecting)',
        bg: 'var(--status-connecting-bg)',
      };
    case 'crc_error':
      return {
        labelKey: 'serial.modbus.statusCrcError',
        color: 'var(--status-error)',
        bg: 'var(--status-error-bg)',
      };
    case 'mbap_error':
      return {
        labelKey: 'serial.modbus.statusMbapError',
        color: 'var(--status-error)',
        bg: 'var(--status-error-bg)',
      };
    case 'mismatch':
      return {
        labelKey: 'serial.modbus.statusMismatch',
        color: 'var(--status-error)',
        bg: 'var(--status-error-bg)',
      };
    case 'error':
    default:
      return {
        labelKey: 'serial.modbus.statusError',
        color: 'var(--status-error)',
        bg: 'var(--status-error-bg)',
      };
  }
}

function mutexLabelKey(
  task: Exclude<SerialTxTaskKind, null>
): Parameters<ReturnType<typeof useT>>[0] {
  switch (task) {
    case 'cyclic':
      return 'serial.mutex.cyclic';
    case 'sequence':
      return 'serial.mutex.sequence';
    case 'file_send':
      return 'serial.mutex.fileSend';
    case 'script':
      return 'serial.mutex.script';
    case 'modbus':
      return 'serial.mutex.modbus';
  }
}

export const ModbusMasterDrawer: React.FC<ModbusMasterDrawerProps> = ({
  sessionId,
  connected,
  transportKind,
  targetClientId,
  activeTxTask,
  onAcquireTxTask,
  onReleaseTxTask,
}) => {
  const t = useT();
  const [protocol, setProtocol] = useState<ModbusProtocol>(() =>
    transportKind === 'tcp_client' || transportKind === 'tcp_server' ? 'tcp' : 'rtu'
  );
  const [unitId, setUnitId] = useState<number>(1);
  const [functionCode, setFunctionCode] = useState<number>(0x03);
  const [addressInput, setAddressInput] = useState<string>('0x0000');
  const [quantity, setQuantity] = useState<number>(4);
  const [valuesInput, setValuesInput] = useState<string>('1234');
  const [coilsInput, setCoilsInput] = useState<string>('1, 0, 1');
  const [timeoutMs, setTimeoutMs] = useState<number>(1000);

  const [preview, setPreview] = useState<ModbusPreviewResult | null>(null);
  const [result, setResult] = useState<ModbusTransactionResult | null>(null);
  const [history, setHistory] = useState<ModbusTransactionResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Explicit write confirmation modal state
  const [pendingWrite, setPendingWrite] = useState<{
    req: ModbusRequest;
    preview: ModbusPreviewResult;
  } | null>(null);

  useEffect(() => {
    setProtocol(
      transportKind === 'tcp_client' || transportKind === 'tcp_server' ? 'tcp' : 'rtu'
    );
  }, [transportKind]);

  const isWrite = WRITE_FCS.has(functionCode);
  const needsValues = functionCode === 0x06 || functionCode === 0x10;
  const needsCoils = functionCode === 0x05 || functionCode === 0x0f;
  const needsQty = !needsValues && !needsCoils;
  const blockedByOther = activeTxTask !== null && activeTxTask !== 'modbus';

  const buildRequest = useMemo(() => {
    return (): ModbusRequest => {
      const address = parseAddress(addressInput);
      const values = needsValues ? parseValuesList(valuesInput) : [];
      const coils = needsCoils ? parseCoilsList(coilsInput) : [];
      const effectiveQty =
        functionCode === 0x10
          ? Math.max(1, values.length)
          : functionCode === 0x0f
            ? Math.max(1, coils.length)
            : functionCode === 0x05 || functionCode === 0x06
              ? 1
              : Math.min(2000, Math.max(1, quantity || 1));

      return {
        protocol,
        unit_id: Math.min(247, Math.max(0, unitId || 0)),
        function_code: functionCode,
        address,
        quantity: effectiveQty,
        values,
        coils,
        timeout_ms: Math.min(30000, Math.max(100, timeoutMs || 1000)),
        transaction_id: null,
      };
    };
  }, [
    addressInput,
    coilsInput,
    functionCode,
    needsCoils,
    needsValues,
    protocol,
    quantity,
    timeoutMs,
    unitId,
    valuesInput,
  ]);

  const handlePreview = async () => {
    setError(null);
    try {
      const res = await serialModbusPreview(buildRequest());
      setPreview(res);
    } catch (err) {
      setError(formatSerialError(err));
    }
  };

  const executeTransaction = async (req: ModbusRequest) => {
    if (!onAcquireTxTask('modbus')) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await serialModbusTransact(sessionId, req, targetClientId);
      setResult(res);
      setHistory((prev) => [res, ...prev].slice(0, MAX_HISTORY));
    } catch (err) {
      setError(formatSerialError(err));
    } finally {
      setBusy(false);
      onReleaseTxTask('modbus');
    }
  };

  const handleSendClick = async () => {
    if (!connected || busy || blockedByOther) return;
    setError(null);
    const req = buildRequest();
    try {
      const prev = await serialModbusPreview(req);
      setPreview(prev);
      if (WRITE_FCS.has(req.function_code)) {
        setPendingWrite({ req, preview: prev });
        return;
      }
      await executeTransaction(req);
    } catch (err) {
      setError(formatSerialError(err));
    }
  };

  const startAddr = parseAddress(addressInput);
  const resMeta = result ? statusMeta(result.status) : null;

  return (
    <div className="flex h-full flex-col gap-2 overflow-auto p-2.5 text-xs">
      {/* Request builder */}
      <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.modbus.protocol')}</span>
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as ModbusProtocol)}
              className="h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            >
              <option value="rtu">{t('serial.modbus.protocolRtu')}</option>
              <option value="tcp">{t('serial.modbus.protocolTcp')}</option>
            </select>
          </label>
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.modbus.unitId')}</span>
            <input
              type="number"
              min={0}
              max={247}
              value={unitId}
              onChange={(e) => setUnitId(Number.parseInt(e.target.value, 10) || 0)}
              className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            />
          </label>
        </div>

        <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
          <span>{t('serial.modbus.functionCode')}</span>
          <select
            value={functionCode}
            onChange={(e) => setFunctionCode(Number.parseInt(e.target.value, 10))}
            className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
          >
            {FC_OPTIONS.map((fc) => (
              <option key={fc.code} value={fc.code}>
                {t(fc.labelKey)}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.modbus.address')}</span>
            <input
              type="text"
              value={addressInput}
              onChange={(e) => setAddressInput(e.target.value)}
              placeholder="0x0000"
              className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            />
          </label>
          {needsQty ? (
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.modbus.quantity')}</span>
              <input
                type="number"
                min={1}
                max={2000}
                value={quantity}
                onChange={(e) => setQuantity(Number.parseInt(e.target.value, 10) || 1)}
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
          ) : (
            <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
              <span>{t('serial.modbus.timeoutMs')}</span>
              <input
                type="number"
                min={100}
                max={30000}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number.parseInt(e.target.value, 10) || 1000)}
                className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
              />
            </label>
          )}
        </div>

        {needsValues && (
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.modbus.values')}</span>
            <input
              type="text"
              value={valuesInput}
              onChange={(e) => setValuesInput(e.target.value)}
              placeholder={functionCode === 0x06 ? '1234' : '100, 0x0200, 300'}
              className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            />
          </label>
        )}

        {needsCoils && (
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.modbus.coils')}</span>
            <input
              type="text"
              value={coilsInput}
              onChange={(e) => setCoilsInput(e.target.value)}
              placeholder={functionCode === 0x05 ? '1' : '1, 0, 1, 1'}
              className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            />
          </label>
        )}

        {needsQty && (
          <label className="flex flex-col gap-0.5 text-[10px] text-[var(--text-muted)]">
            <span>{t('serial.modbus.timeoutMs')}</span>
            <input
              type="number"
              min={100}
              max={30000}
              value={timeoutMs}
              onChange={(e) => setTimeoutMs(Number.parseInt(e.target.value, 10) || 1000)}
              className="font-mono-tabular h-6 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-1.5 text-[11px] text-[var(--text-primary)]"
            />
          </label>
        )}

        <div className="flex items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => void handlePreview()}
            className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            <Eye className="h-3.5 w-3.5" />
            <span>{t('serial.modbus.preview')}</span>
          </button>
          <button
            type="button"
            disabled={!connected || busy || blockedByOther}
            onClick={() => void handleSendClick()}
            className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded px-2.5 text-xs font-medium text-[var(--text-inverse)] hover:brightness-110 disabled:opacity-40"
            style={{
              backgroundColor: isWrite ? 'var(--status-connecting)' : 'var(--accent-primary)',
            }}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>{t('serial.modbus.send')}</span>
          </button>
        </div>

        {!connected && (
          <div className="text-[10px] text-[var(--text-muted)]">
            {t('serial.modbus.unsupportedTransport')}
          </div>
        )}

        {blockedByOther && activeTxTask && (
          <div
            className="rounded px-2 py-1 text-[10px]"
            style={{
              backgroundColor: 'var(--status-connecting-bg)',
              color: 'var(--status-connecting)',
            }}
          >
            {t('serial.mutex.busyBy', { task: t(mutexLabelKey(activeTxTask)) })}
          </div>
        )}
      </div>

      {/* Preview box */}
      {preview && (
        <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)] p-2 text-[10px]">
          <div className="text-[var(--text-secondary)]">{preview.summary}</div>
          <div className="font-mono-tabular mt-0.5 break-all text-[var(--accent-cyan)]">
            TX: {preview.tx_hex}
          </div>
        </div>
      )}

      {error && (
        <div
          className="rounded px-2 py-1 text-[11px]"
          style={{
            backgroundColor: 'var(--status-error-bg)',
            color: 'var(--status-error)',
          }}
        >
          {error}
        </div>
      )}

      {/* Latest result */}
      {result && resMeta && (
        <div className="flex flex-col gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
          <div className="flex items-center justify-between gap-2">
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
              style={{ color: resMeta.color, backgroundColor: resMeta.bg }}
            >
              {t(resMeta.labelKey)}
            </span>
            <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
              {t('serial.modbus.latency', { ms: result.latency_ms })}
            </span>
          </div>

          <div className="text-[11px] text-[var(--text-primary)]">{result.detail}</div>

          {result.exception_code !== null && (
            <div className="font-mono text-[10px] text-[var(--status-connecting)]">
              EXC 0x{result.exception_code.toString(16).toUpperCase().padStart(2, '0')}
              {result.exception_name ? ` — ${result.exception_name}` : ''}
            </div>
          )}

          <div className="font-mono-tabular space-y-0.5 rounded bg-[var(--bg-terminal)] p-1.5 text-[10px] break-all">
            <div className="text-[var(--text-link)]">TX: {result.tx_hex || '—'}</div>
            <div className="text-[var(--status-connected)]">RX: {result.rx_hex || '—'}</div>
          </div>

          {result.coils && result.coils.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {result.coils.map((val, idx) => (
                <span
                  key={idx}
                  className="font-mono-tabular rounded px-1.5 py-0.5 text-[10px]"
                  style={{
                    backgroundColor: val
                      ? 'var(--status-connected-bg)'
                      : 'var(--bg-hover)',
                    color: val ? 'var(--status-connected)' : 'var(--text-muted)',
                  }}
                >
                  #{startAddr + idx}: {val ? '1' : '0'}
                </span>
              ))}
            </div>
          )}

          {result.registers && result.registers.length > 0 && (
            <div className="space-y-0.5 pt-0.5">
              <div className="text-[10px] font-medium text-[var(--text-secondary)]">
                {t('serial.modbus.registers')}
              </div>
              <div className="overflow-x-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-terminal)]">
                <table className="font-mono-tabular w-full border-collapse text-left text-[10px]">
                  <thead className="border-b border-[var(--border-default)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                    <tr>
                      <th className="px-1.5 py-1">Addr</th>
                      <th className="px-1.5 py-1">Hex</th>
                      <th className="px-1.5 py-1">U16</th>
                      <th className="px-1.5 py-1">I16</th>
                      <th className="px-1.5 py-1">F32(BE)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.registers.map((reg, idx) => {
                      const next = result.registers?.[idx + 1];
                      const f32 =
                        idx % 2 === 0 && next !== undefined
                          ? pairFloat32Be(reg, next)
                          : '';
                      return (
                        <tr
                          key={idx}
                          className="border-b border-[var(--border-subtle)] last:border-b-0"
                        >
                          <td className="px-1.5 py-0.5 text-[var(--text-muted)]">
                            0x{(startAddr + idx).toString(16).toUpperCase().padStart(4, '0')}
                          </td>
                          <td className="px-1.5 py-0.5 text-[var(--accent-cyan)]">
                            0x{reg.toString(16).toUpperCase().padStart(4, '0')}
                          </td>
                          <td className="px-1.5 py-0.5 text-[var(--text-primary)]">
                            {reg}
                          </td>
                          <td className="px-1.5 py-0.5 text-[var(--text-secondary)]">
                            {toSigned16(reg)}
                          </td>
                          <td className="px-1.5 py-0.5 text-[var(--text-muted)]">
                            {f32}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* History list */}
      <div className="flex flex-col gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
            {t('serial.modbus.history')} ({history.length})
          </span>
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => setHistory([])}
              className="inline-flex items-center gap-0.5 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-2.5 w-2.5" />
              <span>{t('serial.modbus.clearHistory')}</span>
            </button>
          )}
        </div>
        {history.length === 0 ? (
          <div className="py-2 text-center text-[10px] text-[var(--text-muted)]">—</div>
        ) : (
          <div className="max-h-36 space-y-1 overflow-auto">
            {history.map((h, i) => {
              const m = statusMeta(h.status);
              return (
                <button
                  key={`${h.tx_hex}-${i}`}
                  type="button"
                  onClick={() => setResult(h)}
                  className="flex w-full items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--card-bg)] px-1.5 py-1 text-left text-[10px] hover:bg-[var(--bg-hover)]"
                >
                  <span
                    className="shrink-0 rounded px-1 py-0.5 font-semibold"
                    style={{ color: m.color, backgroundColor: m.bg }}
                  >
                    {t(m.labelKey)}
                  </span>
                  <span className="font-mono-tabular shrink-0 text-[var(--text-secondary)]">
                    FC{h.function_code.toString(16).toUpperCase().padStart(2, '0')}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[var(--text-muted)]">
                    {h.detail}
                  </span>
                  <span className="font-mono-tabular shrink-0 text-[var(--text-muted)]">
                    {h.latency_ms}ms
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Explicit Write Confirmation Modal */}
      {pendingWrite && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'var(--bg-modal-backdrop)' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingWrite(null);
          }}
        >
          <div
            className="flex w-full max-w-md flex-col overflow-hidden rounded-lg border"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--status-connecting)',
              boxShadow: 'var(--shadow-lg)',
            }}
          >
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[var(--status-connecting)]">
                <AlertTriangle className="h-4 w-4" />
                <span>{t('serial.modbus.writeConfirmTitle')}</span>
              </div>
              <button
                type="button"
                onClick={() => setPendingWrite(null)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 p-4 text-xs">
              <p className="text-[var(--text-primary)]">
                {t('serial.modbus.writeConfirmDesc', {
                  unitId: pendingWrite.req.unit_id,
                  address: `0x${pendingWrite.req.address.toString(16).toUpperCase().padStart(4, '0')}`,
                  fc: `0x${pendingWrite.req.function_code.toString(16).toUpperCase().padStart(2, '0')}`,
                  summary: pendingWrite.preview.summary,
                })}
              </p>
              <div className="font-mono-tabular break-all rounded border border-[var(--border-default)] bg-[var(--bg-terminal)] p-2 text-[11px] text-[var(--accent-cyan)]">
                {pendingWrite.preview.tx_hex}
              </div>
            </div>
            <div
              className="flex items-center justify-end gap-2 border-t px-4 py-3"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <button
                type="button"
                onClick={() => setPendingWrite(null)}
                className="h-8 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-3 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const req = pendingWrite.req;
                  setPendingWrite(null);
                  void executeTransaction(req);
                }}
                className="h-8 rounded bg-[var(--status-connecting)] px-4 text-xs font-medium text-[var(--text-inverse)] hover:brightness-110"
              >
                {t('common.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

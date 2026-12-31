import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  List,
  Pause,
  Play,
  RefreshCw,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import { useI18nStore } from '@/core/i18n';
import {
  convertDateTimeToTimestamp,
  convertTimestampBatch,
  convertTimestampToDateTime,
  formatDateTimeInTimeZone,
  getCurrentTimestampValue,
  listTimeZones,
  type BatchConversionDirection,
  type BatchConversionResult,
  type TimestampUnit,
} from '../logic';

export interface TimestampToolPanelProps {
  sessionId: string;
  isActive: boolean;
  onTitleChange?: (title: string) => void;
}

type ActiveTab = 'single' | 'batch';
type BatchViewMode = 'table' | 'raw';

export const TimestampToolPanel: React.FC<TimestampToolPanelProps> = () => {
  const locale = useI18nStore((s) => s.locale);
  const isZh = locale === 'zh-CN';

  const timeZones = useMemo(() => listTimeZones(), []);
  const defaultTimeZone = useMemo(() => {
    if (timeZones.includes('Asia/Shanghai')) return 'Asia/Shanghai';
    return Intl.DateTimeFormat().resolvedOptions().timeZone || timeZones[0] || 'UTC';
  }, [timeZones]);

  // Live ticker
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tickerUnit, setTickerUnit] = useState<TimestampUnit>('seconds');
  const [tickerRunning, setTickerRunning] = useState(true);

  // Tabs
  const [activeTab, setActiveTab] = useState<ActiveTab>('single');

  // Single: Timestamp -> DateTime
  const [tsInput, setTsInput] = useState(() => getCurrentTimestampValue('seconds'));
  const [tsUnit, setTsUnit] = useState<TimestampUnit>('seconds');
  const [tsTimeZone, setTsTimeZone] = useState(defaultTimeZone);

  // Single: DateTime -> Timestamp
  const [dtInput, setDtInput] = useState(() => {
    const res = formatDateTimeInTimeZone(Date.now(), defaultTimeZone);
    return res.ok && res.data ? res.data : '';
  });
  const [dtTimeZone, setDtTimeZone] = useState(defaultTimeZone);
  const [dtOutputUnit, setDtOutputUnit] = useState<TimestampUnit>('seconds');

  // Batch
  const [batchDirection, setBatchDirection] =
    useState<BatchConversionDirection>('timestamp-to-datetime');
  const [batchUnit, setBatchUnit] = useState<TimestampUnit>('seconds');
  const [batchTimeZone, setBatchTimeZone] = useState(defaultTimeZone);
  const [batchInput, setBatchInput] = useState('1773892667\n1700000000\n0');
  const [batchViewMode, setBatchViewMode] = useState<BatchViewMode>('table');

  // Feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const copyTimerRef = useRef<number | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const setStatus = useCallback((msg: string) => {
    setStatusMessage(msg);
    if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage('');
      statusTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    if (!tickerRunning) return;
    const intervalMs = tickerUnit === 'milliseconds' ? 75 : 250;
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [tickerRunning, tickerUnit]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
    };
  }, []);

  const currentSec = getCurrentTimestampValue('seconds', nowMs);
  const currentMs = getCurrentTimestampValue('milliseconds', nowMs);
  const currentFormattedLocal = useMemo(() => {
    const res = formatDateTimeInTimeZone(nowMs, defaultTimeZone, tickerUnit === 'milliseconds');
    return res.data ?? '';
  }, [defaultTimeZone, nowMs, tickerUnit]);
  const currentFormattedUtc = useMemo(() => {
    const res = formatDateTimeInTimeZone(nowMs, 'UTC', tickerUnit === 'milliseconds');
    return res.data ?? '';
  }, [nowMs, tickerUnit]);

  // Live single conversions
  const tsResult = useMemo(
    () => convertTimestampToDateTime(tsInput, tsUnit, tsTimeZone),
    [tsInput, tsUnit, tsTimeZone]
  );

  const dtResult = useMemo(
    () => convertDateTimeToTimestamp(dtInput, dtOutputUnit, dtTimeZone),
    [dtInput, dtOutputUnit, dtTimeZone]
  );

  // Live batch conversion
  const batchResult = useMemo<BatchConversionResult | null>(() => {
    const res = convertTimestampBatch(batchInput, batchDirection, batchUnit, batchTimeZone);
    return res.ok && res.data ? res.data : null;
  }, [batchDirection, batchInput, batchTimeZone, batchUnit]);

  const handleCopy = async (key: string, value: string, label: string) => {
    if (!value) {
      setStatus(isZh ? `没有可复制的${label}` : `Nothing to copy for ${label}`);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1500);
      setStatus(isZh ? `${label}已复制` : `${label} copied`);
    } catch {
      setStatus(isZh ? '复制失败' : 'Copy failed');
    }
  };

  const handleUseNowForTs = () => {
    const now = Date.now();
    setTsInput(getCurrentTimestampValue(tsUnit, now));
  };

  const handleUseNowForDt = () => {
    const res = formatDateTimeInTimeZone(Date.now(), dtTimeZone, dtOutputUnit === 'milliseconds');
    if (res.ok && res.data) {
      setDtInput(res.data);
    }
  };

  const nonEmptyBatchRows = useMemo(
    () => (batchResult?.rows ?? []).filter((r) => r.input.trim().length > 0),
    [batchResult]
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg-panel)] text-[var(--text-primary)]">
      {/* Top Hero: Current Live Epoch */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-4">
            <div className="flex items-center gap-2">
              <Clock
                className={`h-4 w-4 ${
                  tickerRunning
                    ? 'text-[var(--status-connected)]'
                    : 'text-[var(--status-connecting)]'
                }`}
              />
              <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                {isZh ? '当前 Unix 时间戳' : 'Current Unix Epoch'}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  tickerRunning
                    ? 'bg-[var(--status-connected-bg)] text-[var(--status-connected)]'
                    : 'bg-[var(--status-connecting-bg)] text-[var(--status-connecting)]'
                }`}
              >
                {tickerRunning ? (isZh ? '实时运行' : 'LIVE') : isZh ? '已暂停' : 'PAUSED'}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="font-mono-tabular text-[26px] font-bold tracking-wider text-[var(--text-primary)]">
                {tickerUnit === 'seconds' ? currentSec : currentMs}
              </span>
              <span className="rounded bg-[var(--accent-primary-soft)] px-1.5 py-0.5 font-mono-tabular text-[11px] font-semibold text-[var(--accent-primary)]">
                {tickerUnit === 'seconds' ? 's' : 'ms'}
              </span>
            </div>
          </div>

          {/* Ticker controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setTickerUnit('seconds')}
                className={`rounded px-2 py-0.5 transition ${
                  tickerUnit === 'seconds'
                    ? 'bg-[var(--accent-primary)] font-semibold text-[var(--text-inverse)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isZh ? '秒 (s)' : 'Sec (s)'}
              </button>
              <button
                type="button"
                onClick={() => setTickerUnit('milliseconds')}
                className={`rounded px-2 py-0.5 transition ${
                  tickerUnit === 'milliseconds'
                    ? 'bg-[var(--accent-primary)] font-semibold text-[var(--text-inverse)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isZh ? '毫秒 (ms)' : 'Ms (ms)'}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleCopy('sec', currentSec, isZh ? '秒级时间戳' : 'Seconds')}
              className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {copiedKey === 'sec' ? (
                <Check className="h-3 w-3 text-[var(--status-connected)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{isZh ? '复制秒' : 'Copy s'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleCopy('ms', currentMs, isZh ? '毫秒级时间戳' : 'Milliseconds')
              }
              className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {copiedKey === 'ms' ? (
                <Check className="h-3 w-3 text-[var(--status-connected)]" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              <span>{isZh ? '复制毫秒' : 'Copy ms'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setTickerRunning((prev) => {
                  const next = !prev;
                  if (next) setNowMs(Date.now());
                  return next;
                });
              }}
              className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px] font-medium transition ${
                tickerRunning
                  ? 'border-[var(--status-error)] bg-[var(--status-error-bg)] text-[var(--status-error)]'
                  : 'border-[var(--status-connected)] bg-[var(--status-connected-bg)] text-[var(--status-connected)]'
              }`}
            >
              {tickerRunning ? (
                <>
                  <Pause className="h-3 w-3" />
                  <span>{isZh ? '暂停' : 'Pause'}</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" />
                  <span>{isZh ? '继续' : 'Resume'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Sub-readout: Local + UTC + Secondary unit */}
        <div className="mt-2 flex flex-wrap items-center gap-4 font-mono-tabular text-[11px] text-[var(--text-muted)]">
          <span>
            {defaultTimeZone}:{' '}
            <strong className="text-[var(--text-secondary)]">{currentFormattedLocal}</strong>
          </span>
          <span>
            UTC: <strong className="text-[var(--text-secondary)]">{currentFormattedUtc}</strong>
          </span>
          <span>
            {tickerUnit === 'seconds' ? 'ms' : 's'}:{' '}
            <strong className="text-[var(--text-secondary)]">
              {tickerUnit === 'seconds' ? currentMs : currentSec}
            </strong>
          </span>
        </div>
      </div>

      {/* Mode Switcher Bar */}
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-app)] px-4 py-2">
        <div className="flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] p-0.5">
          <button
            type="button"
            onClick={() => setActiveTab('single')}
            className={`inline-flex h-7 items-center gap-1.5 rounded px-3 text-[12px] font-medium transition ${
              activeTab === 'single'
                ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{isZh ? '单个双向转换' : 'Single Converter'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('batch')}
            className={`inline-flex h-7 items-center gap-1.5 rounded px-3 text-[12px] font-medium transition ${
              activeTab === 'batch'
                ? 'bg-[var(--accent-primary)] text-[var(--text-inverse)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <TableIcon className="h-3.5 w-3.5" />
            <span>{isZh ? '批量多行转换' : 'Batch Table Converter'}</span>
          </button>
        </div>

        {statusMessage && (
          <span className="text-[11px] font-medium text-[var(--status-connected)]">
            {statusMessage}
          </span>
        )}
      </div>

      {/* Workspace Body */}
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {activeTab === 'single' ? (
          <div className="mx-auto flex max-w-5xl flex-col gap-4">
            {/* Card 1: Timestamp -> DateTime */}
            <section className="rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-[13px] font-semibold text-[var(--text-primary)]">
                    {isZh ? '时间戳 → 日期时间' : 'Timestamp → Date & Time'}
                  </h3>
                  <p className="m-0 mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {isZh
                      ? '输入秒或毫秒 Unix 时间戳，按选定时区即时转换为可读时间'
                      : 'Convert seconds or milliseconds epoch into formatted date/time in any timezone'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleUseNowForTs}
                    className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Clock className="h-3 w-3" />
                    <span>{isZh ? '填入当前' : 'Use Now'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!tsResult.ok || !tsResult.data}
                    onClick={() =>
                      void handleCopy(
                        'ts-out',
                        tsResult.data ?? '',
                        isZh ? '日期时间结果' : 'DateTime'
                      )
                    }
                    className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
                  >
                    {copiedKey === 'ts-out' ? (
                      <Check className="h-3 w-3 text-[var(--status-connected)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{isZh ? '复制结果' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,1.2fr)_110px_200px_minmax(0,1.3fr)]">
                <input
                  type="text"
                  value={tsInput}
                  onChange={(e) => setTsInput(e.target.value)}
                  spellCheck={false}
                  placeholder={isZh ? '输入时间戳，例如 1773892667' : 'Enter epoch, e.g. 1773892667'}
                  className="h-9 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-3 font-mono-tabular text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                />

                <select
                  value={tsUnit}
                  onChange={(e) => setTsUnit(e.target.value as TimestampUnit)}
                  className="h-9 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 text-[12px] text-[var(--text-primary)]"
                >
                  <option value="seconds">{isZh ? '秒 (s)' : 'Sec (s)'}</option>
                  <option value="milliseconds">{isZh ? '毫秒 (ms)' : 'Ms (ms)'}</option>
                </select>

                <select
                  value={tsTimeZone}
                  onChange={(e) => setTsTimeZone(e.target.value)}
                  className="h-9 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 text-[12px] text-[var(--text-primary)]"
                >
                  {timeZones.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>

                <div
                  className={`flex h-9 items-center rounded-md border px-3 font-mono-tabular text-[13px] font-semibold ${
                    tsResult.ok
                      ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--status-error)] bg-[var(--status-error-bg)] text-[var(--status-error)]'
                  }`}
                >
                  {tsResult.ok ? (
                    <span>{tsResult.data}</span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-[12px] font-normal">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {tsResult.error}
                    </span>
                  )}
                </div>
              </div>
            </section>

            {/* Card 2: DateTime -> Timestamp */}
            <section className="rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="m-0 text-[13px] font-semibold text-[var(--text-primary)]">
                    {isZh ? '日期时间 → 时间戳' : 'Date & Time → Timestamp'}
                  </h3>
                  <p className="m-0 mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {isZh
                      ? '支持 YYYY-MM-DD HH:mm:ss(.SSS) 或 YYYY/MM/DD 格式，按所选时区换算为 Unix 时间戳'
                      : 'Parse YYYY-MM-DD HH:mm:ss(.SSS) in selected timezone into Unix seconds or milliseconds'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleUseNowForDt}
                    className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Clock className="h-3 w-3" />
                    <span>{isZh ? '填入当前' : 'Use Now'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!dtResult.ok || !dtResult.data}
                    onClick={() =>
                      void handleCopy(
                        'dt-out',
                        dtResult.data ?? '',
                        isZh ? '时间戳结果' : 'Timestamp'
                      )
                    }
                    className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45"
                  >
                    {copiedKey === 'dt-out' ? (
                      <Check className="h-3 w-3 text-[var(--status-connected)]" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    <span>{isZh ? '复制结果' : 'Copy'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-[minmax(0,1.3fr)_200px_110px_minmax(0,1.2fr)]">
                <input
                  type="text"
                  value={dtInput}
                  onChange={(e) => setDtInput(e.target.value)}
                  spellCheck={false}
                  placeholder="YYYY-MM-DD HH:mm:ss"
                  className="h-9 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-3 font-mono-tabular text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
                />

                <select
                  value={dtTimeZone}
                  onChange={(e) => setDtTimeZone(e.target.value)}
                  className="h-9 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 text-[12px] text-[var(--text-primary)]"
                >
                  {timeZones.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>

                <select
                  value={dtOutputUnit}
                  onChange={(e) => setDtOutputUnit(e.target.value as TimestampUnit)}
                  className="h-9 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 text-[12px] text-[var(--text-primary)]"
                >
                  <option value="seconds">{isZh ? '秒 (s)' : 'Sec (s)'}</option>
                  <option value="milliseconds">{isZh ? '毫秒 (ms)' : 'Ms (ms)'}</option>
                </select>

                <div
                  className={`flex h-9 items-center rounded-md border px-3 font-mono-tabular text-[13px] font-semibold ${
                    dtResult.ok
                      ? 'border-[var(--accent-primary-border)] bg-[var(--accent-primary-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--status-error)] bg-[var(--status-error-bg)] text-[var(--status-error)]'
                  }`}
                >
                  {dtResult.ok ? (
                    <span>{dtResult.data}</span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-[12px] font-normal">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {dtResult.error}
                    </span>
                  )}
                </div>
              </div>
            </section>
          </div>
        ) : (
          /* Batch Conversion View */
          <div className="flex h-full min-h-[360px] flex-col gap-3">
            {/* Batch Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={batchDirection}
                  onChange={(e) => setBatchDirection(e.target.value as BatchConversionDirection)}
                  className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]"
                >
                  <option value="timestamp-to-datetime">
                    {isZh ? '时间戳 → 日期时间' : 'Timestamp → DateTime'}
                  </option>
                  <option value="datetime-to-timestamp">
                    {isZh ? '日期时间 → 时间戳' : 'DateTime → Timestamp'}
                  </option>
                </select>

                <select
                  value={batchUnit}
                  onChange={(e) => setBatchUnit(e.target.value as TimestampUnit)}
                  className="h-7 rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]"
                >
                  <option value="seconds">{isZh ? '秒 (s)' : 'Sec (s)'}</option>
                  <option value="milliseconds">{isZh ? '毫秒 (ms)' : 'Ms (ms)'}</option>
                </select>

                <select
                  value={batchTimeZone}
                  onChange={(e) => setBatchTimeZone(e.target.value)}
                  className="h-7 max-w-[220px] rounded border border-[var(--border-default)] bg-[var(--bg-input)] px-2 text-[12px] text-[var(--text-primary)]"
                >
                  {timeZones.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {batchResult && (
                  <span className="flex items-center gap-2 font-mono-tabular text-[11px]">
                    <span className="rounded bg-[var(--status-connected-bg)] px-1.5 py-0.5 text-[var(--status-connected)]">
                      {isZh ? `成功 ${batchResult.successCount}` : `OK ${batchResult.successCount}`}
                    </span>
                    {batchResult.failureCount > 0 && (
                      <span className="rounded bg-[var(--status-error-bg)] px-1.5 py-0.5 text-[var(--status-error)]">
                        {isZh ? `失败 ${batchResult.failureCount}` : `ERR ${batchResult.failureCount}`}
                      </span>
                    )}
                  </span>
                )}

                <div className="flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-app)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setBatchViewMode('table')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                      batchViewMode === 'table'
                        ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <TableIcon className="h-3 w-3" />
                    <span>{isZh ? '表格' : 'Table'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBatchViewMode('raw')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 ${
                      batchViewMode === 'raw'
                        ? 'bg-[var(--accent-primary-soft)] font-semibold text-[var(--accent-primary)]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <List className="h-3 w-3" />
                    <span>{isZh ? '纯文本' : 'Raw'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!batchResult?.outputText}
                  onClick={() =>
                    void handleCopy(
                      'batch-all',
                      batchResult?.outputText ?? '',
                      isZh ? '批量结果' : 'Batch output'
                    )
                  }
                  className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-45"
                >
                  {copiedKey === 'batch-all' ? (
                    <Check className="h-3 w-3 text-[var(--status-connected)]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>{isZh ? '复制全部' : 'Copy All'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setBatchInput('')}
                  className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{isZh ? '清空' : 'Clear'}</span>
                </button>
              </div>
            </div>

            {/* Batch Split Grid */}
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
              {/* Left Input */}
              <div className="flex min-h-[220px] flex-col overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)]">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
                  <span className="font-medium">
                    {isZh ? '多行输入（每行一条）' : 'Multi-line Input (one per line)'}
                  </span>
                  <span className="font-mono-tabular text-[var(--text-muted)]">
                    {nonEmptyBatchRows.length} {isZh ? '行' : 'rows'}
                  </span>
                </div>
                <textarea
                  value={batchInput}
                  onChange={(e) => setBatchInput(e.target.value)}
                  spellCheck={false}
                  placeholder={
                    batchDirection === 'timestamp-to-datetime'
                      ? isZh
                        ? '每行输入一个时间戳，例如：\n1773892667\n1700000000'
                        : 'One timestamp per line, e.g.:\n1773892667\n1700000000'
                      : isZh
                        ? '每行输入一个日期时间，例如：\n2026-03-19 11:57:47\n2026-03-19 12:00:00'
                        : 'One datetime per line, e.g.:\n2026-03-19 11:57:47\n2026-03-19 12:00:00'
                  }
                  className="min-h-0 flex-1 resize-none border-0 bg-[var(--bg-input)] p-3 font-mono-tabular text-[12px] leading-6 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
              </div>

              {/* Right Result Table / Raw */}
              <div className="flex min-h-[220px] flex-col overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--card-bg)]">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
                  <span className="font-medium">
                    {isZh ? '转换结果' : 'Converted Results'} ({batchTimeZone})
                  </span>
                  <span className="font-mono-tabular text-[var(--text-muted)]">
                    {batchUnit === 'seconds' ? 's' : 'ms'}
                  </span>
                </div>

                {batchViewMode === 'raw' ? (
                  <textarea
                    readOnly
                    value={batchResult?.outputText ?? ''}
                    spellCheck={false}
                    className="min-h-0 flex-1 resize-none border-0 bg-[var(--bg-surface)] p-3 font-mono-tabular text-[12px] leading-6 text-[var(--text-primary)] focus:outline-none"
                  />
                ) : (
                  <div className="min-h-0 flex-1 overflow-auto">
                    {nonEmptyBatchRows.length === 0 ? (
                      <div className="flex h-full items-center justify-center p-6 text-[12px] text-[var(--text-muted)]">
                        {isZh ? '在左侧输入时间戳或日期时间即可实时生成转换表' : 'Enter lines on the left to see converted rows'}
                      </div>
                    ) : (
                      <table className="w-full border-collapse text-left font-mono-tabular text-[12px]">
                        <thead className="sticky top-0 bg-[var(--bg-surface)] text-[11px] text-[var(--text-muted)]">
                          <tr className="border-b border-[var(--border-subtle)]">
                            <th className="w-12 px-3 py-1.5 font-medium">#</th>
                            <th className="px-3 py-1.5 font-medium">{isZh ? '输入' : 'Input'}</th>
                            <th className="px-3 py-1.5 font-medium">{isZh ? '结果' : 'Result'}</th>
                            <th className="w-16 px-2 py-1.5 text-right font-medium">
                              {isZh ? '操作' : 'Act'}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {nonEmptyBatchRows.map((row) => (
                            <tr
                              key={row.lineNumber}
                              className="border-b border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]"
                            >
                              <td className="px-3 py-1.5 text-[var(--text-muted)]">
                                {row.lineNumber}
                              </td>
                              <td className="px-3 py-1.5 text-[var(--text-secondary)]">
                                {row.input.trim()}
                              </td>
                              <td
                                className={`px-3 py-1.5 ${
                                  row.ok
                                    ? 'font-medium text-[var(--text-primary)]'
                                    : 'text-[var(--status-error)]'
                                }`}
                              >
                                {row.ok ? row.output : row.error || row.output}
                              </td>
                              <td className="px-2 py-1.5 text-right">
                                {row.ok && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopy(
                                        `row-${row.lineNumber}`,
                                        row.output,
                                        `#${row.lineNumber}`
                                      )
                                    }
                                    className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-active)] hover:text-[var(--text-primary)]"
                                    title={isZh ? '复制此行' : 'Copy row'}
                                  >
                                    {copiedKey === `row-${row.lineNumber}` ? (
                                      <Check className="h-3 w-3 text-[var(--status-connected)]" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

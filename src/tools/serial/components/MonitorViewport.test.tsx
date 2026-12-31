import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MonitorViewport } from './MonitorViewport';
import { useI18nStore } from '@/core/i18n';
import type { SerialFrame, SerialStats } from '../types';

const stats: SerialStats = {
  rx_bytes_per_sec: 0,
  tx_bytes_per_sec: 0,
  total_rx_bytes: 0,
  total_tx_bytes: 0,
  rx_frames: 0,
  tx_frames: 0,
};

const gbkFrame: SerialFrame = {
  seq: 1,
  timestamp_ms: 1000,
  direction: 'rx',
  bytes: [0xd6, 0xd0, 0xce, 0xc4], // "中文" in GBK
  text: '����',
  client_id: null,
  checksum_valid: null,
  checksum_detail: null,
  protocol_summary: null,
  decoded_fields: null,
};

const txFrame: SerialFrame = {
  ...gbkFrame,
  seq: 2,
  direction: 'tx',
  bytes: [0x4f, 0x4b], // "OK"
  text: 'OK',
  timestamp_ms: 2000,
};

function renderViewport(overrides: Partial<React.ComponentProps<typeof MonitorViewport>> = {}) {
  const props: React.ComponentProps<typeof MonitorViewport> = {
    status: 'connected',
    frames: [gbkFrame],
    totalFramesCount: 1,
    evictedFrames: 0,
    selectedFrameSeq: null,
    viewMode: 'plain',
    encoding: 'gbk',
    directionFilter: 'ALL',
    searchQuery: '',
    stats,
    onChangeViewMode: vi.fn(),
    onChangeEncoding: vi.fn(),
    onChangeDirectionFilter: vi.fn(),
    onChangeSearch: vi.fn(),
    onSelectFrame: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<MonitorViewport {...props} />) };
}

function mockClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });
  return writeText;
}

describe('MonitorViewport plain terminal view', () => {
  it('copies decoded text and keeps timestamps out of the copied data', async () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const writeText = mockClipboard();
    renderViewport({ frames: [gbkFrame, txFrame] });

    fireEvent.change(screen.getByLabelText('收发时间戳'), { target: { value: 'all' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('中文OK');
  });

  it('switches to HEX output and copies what is shown', async () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const writeText = mockClipboard();
    renderViewport({ frames: [gbkFrame, txFrame] });

    fireEvent.click(screen.getByRole('button', { name: 'HEX' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '复制' }));
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith('D6 D0 CE C4 4F 4B');
  });

  it('lets the user change encoding from the plain view toolbar', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    const { props } = renderViewport();
    fireEvent.change(screen.getByLabelText('显示编码'), { target: { value: 'gb18030' } });
    expect(props.onChangeEncoding).toHaveBeenCalledWith('gb18030');
  });

  it('renders the timestamp column controls only when enabled', () => {
    useI18nStore.setState({ locale: 'zh-CN' });
    renderViewport({ frames: [gbkFrame, txFrame] });
    const select = screen.getByLabelText('收发时间戳');
    expect((select as HTMLSelectElement).value).toBe('off');

    fireEvent.change(select, { target: { value: 'rx' } });
    expect((select as HTMLSelectElement).value).toBe('rx');
    // Direction column is rendered once timestamps are enabled.
    expect(screen.getByText('RX')).toBeTruthy();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn().mockRejectedValue(new Error('no tauri backend in test')),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openPath: vi.fn(), revealItemInDir: vi.fn() }));

import { SerialToolPanel } from './SerialToolPanel';
import { useSerialSessionStore } from '../store/serialSessionStore';

describe('SerialToolPanel', () => {
  it('renders when the session is created lazily on mount (no hook order violation)', async () => {
    useSerialSessionStore.setState({ sessions: {} });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { container } = render(<SerialToolPanel sessionId="s1" isActive />);
      await new Promise((r) => setTimeout(r, 50));
      expect(useSerialSessionStore.getState().sessions.s1).toBeDefined();
      expect(container.innerHTML.length).toBeGreaterThan(1000);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

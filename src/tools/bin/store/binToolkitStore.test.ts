import { beforeEach, describe, expect, it } from 'vitest';
import type { BinFileSummary } from '../types';
import {
  MAX_CACHED_PAGES,
  PAGE_SIZE,
  useBinToolkitStore,
} from './binToolkitStore';

const makeSummary = (path: string, size = 1024): BinFileSummary => ({
  path,
  file_name: path.split('/').pop() ?? path,
  size,
  source_format: 'bin',
  ihex_base_address: null,
  checksums: {
    crc32: 0,
    crc16_modbus: 0,
    crc16_ccitt_false: 0,
    checksum8: 0,
    checksum16: 0,
    checksum32: 0,
    md5: '0'.repeat(32),
    sha256: '0'.repeat(64),
  },
  stats: {
    ff_count: 0,
    zero_count: 0,
    entropy: 0,
    density_buckets: new Array(64).fill(0),
  },
  detected_headers: [],
});

describe('binToolkitStore', () => {
  beforeEach(() => {
    useBinToolkitStore.setState({ sessions: {} });
  });

  it('isolates state per sessionId', () => {
    const store = useBinToolkitStore.getState();
    store.ensureSession('s1');
    store.ensureSession('s2');

    store.setActiveTab('s1', 'merge');
    store.setSummary('s1', makeSummary('/a.bin', 2048));
    store.setSelection('s1', 4, 11);

    const s1 = useBinToolkitStore.getState().sessions.s1;
    const s2 = useBinToolkitStore.getState().sessions.s2;

    expect(s1.activeTab).toBe('merge');
    expect(s1.filePath).toBe('/a.bin');
    expect(s1.selectionStart).toBe(4);
    expect(s1.selectionEnd).toBe(11);

    expect(s2.activeTab).toBe('inspect');
    expect(s2.filePath).toBeNull();
    expect(s2.selectionStart).toBeNull();
  });

  it('enforces LRU cache cap of MAX_CACHED_PAGES pages', () => {
    const store = useBinToolkitStore.getState();
    store.ensureSession('s1');

    for (let i = 0; i < MAX_CACHED_PAGES + 5; i++) {
      store.setPage('s1', i, [i & 0xff]);
    }

    const s1 = useBinToolkitStore.getState().sessions.s1;
    expect(s1.pageOrder).toHaveLength(MAX_CACHED_PAGES);
    expect(Object.keys(s1.pages)).toHaveLength(MAX_CACHED_PAGES);
    // Pages 0..4 should have been evicted
    expect(s1.pages[0]).toBeUndefined();
    expect(s1.pages[4]).toBeUndefined();
    expect(s1.pages[5]).toEqual([5]);
    expect(s1.pages[MAX_CACHED_PAGES + 4]).toEqual([(MAX_CACHED_PAGES + 4) & 0xff]);

    // Re-touching page 5 moves it to MRU so next insert evicts page 6
    store.setPage('s1', 5, [55]);
    store.setPage('s1', 999, [99]);
    const after = useBinToolkitStore.getState().sessions.s1;
    expect(after.pages[5]).toEqual([55]);
    expect(after.pages[6]).toBeUndefined();
    expect(after.pages[999]).toEqual([99]);
  });

  it('getByte reads across pages and returns undefined for uncached offsets', () => {
    const store = useBinToolkitStore.getState();
    store.ensureSession('s1');
    const page0 = new Array<number>(PAGE_SIZE).fill(0xaa);
    page0[10] = 0x42;
    const page1 = new Array<number>(PAGE_SIZE).fill(0xbb);
    page1[3] = 0x7f;

    store.setPage('s1', 0, page0);
    store.setPage('s1', 1, page1);

    expect(store.getByte('s1', 10)).toBe(0x42);
    expect(store.getByte('s1', PAGE_SIZE + 3)).toBe(0x7f);
    expect(store.getByte('s1', PAGE_SIZE * 2)).toBeUndefined();
    expect(store.getByte('s1', -1)).toBeUndefined();
  });

  it('increments jumpTarget seq and clamps to file size', () => {
    const store = useBinToolkitStore.getState();
    store.ensureSession('s1');
    store.setSummary('s1', makeSummary('/fw.bin', 256));

    const seq0 = useBinToolkitStore.getState().sessions.s1.jumpTarget?.seq ?? 0;
    store.requestJump('s1', 100);
    const j1 = useBinToolkitStore.getState().sessions.s1.jumpTarget;
    expect(j1?.offset).toBe(100);
    expect(j1?.seq).toBe(seq0 + 1);

    store.requestJump('s1', 9999);
    const j2 = useBinToolkitStore.getState().sessions.s1.jumpTarget;
    expect(j2?.offset).toBe(255);
    expect(j2?.seq).toBe(seq0 + 2);
  });

  it('clearFile and removeSession clean up cleanly', () => {
    const store = useBinToolkitStore.getState();
    store.ensureSession('s1');
    store.setSummary('s1', makeSummary('/fw.bin', 128));
    store.setPage('s1', 0, [1, 2, 3]);
    store.setStrings('s1', [{ offset: 0, length: 4, value: 'test' }]);

    store.clearFile('s1');
    const cleared = useBinToolkitStore.getState().sessions.s1;
    expect(cleared.filePath).toBeNull();
    expect(cleared.summary).toBeNull();
    expect(cleared.pages).toEqual({});
    expect(cleared.strings).toEqual([]);

    store.removeSession('s1');
    expect(useBinToolkitStore.getState().sessions.s1).toBeUndefined();
  });

  it('updates mergePlan and splitPlan immutably', () => {
    const store = useBinToolkitStore.getState();
    store.ensureSession('s1');
    store.updateMergePlan('s1', { fill_byte: 0x00, alignment: 256 });
    store.updateSplitPlan('s1', (prev) => ({
      ...prev,
      mode: 'fixed_size',
      chunk_size: 4096,
    }));

    const s1 = useBinToolkitStore.getState().sessions.s1;
    expect(s1.mergePlan.fill_byte).toBe(0x00);
    expect(s1.mergePlan.alignment).toBe(256);
    expect(s1.splitPlan.mode).toBe('fixed_size');
    expect(s1.splitPlan.chunk_size).toBe(4096);
  });
});

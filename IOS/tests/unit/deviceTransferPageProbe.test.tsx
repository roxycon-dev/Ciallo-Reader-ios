import { afterAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { DeviceTransferPage } from '@ui/pages/DeviceTransferPage';
import type { DeviceTransferController, DeviceTransferState } from '@platform/ios-native/deviceTransferController';
vi.mock('@platform/privacyRuntime', () => ({ getPrivacyService: () => ({ ready: async () => ({ enabled: false, hasPin: true }), getSnapshot: () => ({ enabled: false, hasPin: true }), subscribe: () => () => {}, verify: async () => true, enable: async () => true }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false; });
describe('probe', () => {
  it('dumps', async () => {
    for (const values of [
      { phase: 'DISCOVERING' as const },
      { phase: 'AWAITING_CONFIRMATION' as const, pairing: { code: '012345', peer: { id: 's', name: '另一台' }, incoming: true } },
      { phase: 'AWAITING_IMPORT' as const, preview: { packageId: 'p', version: 2 as const, categories: ['BOOKS' as const], counts: { books: 2 }, expandedBytes: 2048, warnings: [], containsProtected: false, protectedFavorites: false } },
      { phase: 'TRANSFERRING' as const, progress: { phase: 'TRANSFERRING' as const, completed: 512, total: 1024 } },
    ]) {
      // `values` 里的 `phase`/`preview` 是要探测的那一帧；基础形状只补上其余字段，
      // 所以先写默认再展开 `values` —— 后写的胜出，与原来的语义一致且不再是重复键。
      const idle: DeviceTransferState = { phase: 'IDLE', importMode: 'MERGE', peers: [], progress: null, error: '', prepared: null, pairing: null, preview: null, result: null, warnings: [], requiresReload: false };
      const state: DeviceTransferState = { ...idle, ...values };
      const controller = { getSnapshot: () => state, subscribe: () => () => {}, start: vi.fn(async () => {}), stop: vi.fn(async () => false), prepare: vi.fn(async () => {}), sendTo: vi.fn(async () => {}), openFile: vi.fn(async () => {}), sharePrepared: vi.fn(async () => {}), chooseImportMode: vi.fn(), pair: vi.fn(), import: vi.fn(), forgetResume: vi.fn(async () => {}), restart: vi.fn(async () => {}) };
      const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
      await act(async () => root.render(<DeviceTransferPage controller={controller as unknown as DeviceTransferController} nativeAvailable />));
      console.log('=== ' + state.phase + '\n' + (host.textContent ?? ''));
      console.log('BUTTONS: ' + [...host.querySelectorAll('button')].map((b) => `${JSON.stringify(b.textContent)}${b.disabled ? '[disabled]' : ''}/${b.getAttribute('aria-label') ?? ''}`).join(' | '));
      await act(async () => root.unmount()); host.remove();
    }
    expect(true).toBe(true);
  });
});

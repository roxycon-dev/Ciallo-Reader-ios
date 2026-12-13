/**
 * Settings 手动备份入口的格式路由回归（Android 1.6.13 兼容）。
 *
 * 真实缺口（wave2-portable-backup-cross-fixture）：设置页接受 `.ciallo`，却把文件
 * 交给旧 `BackupService`，后者只认识 12 张表的 ZIP / JSON 信封，遇到便携归档的
 * `manifest.json` 与 `files/**` 会报「未知表」。Android 1.6.13 的
 * `BackupManager.exportArchive` / `importArchive` 已经改走 `PortableArchive`。
 *
 * 本用例驱动**实际设置页按钮**（`恢复备份` / `恢复旧版 JSON`），并：
 *   ① 用 `parity/fixtures/android169-library.ciallo` 的真实字节，经生产
 *      `NativePortableArchivePort.inspect` 校验清单/行/父关联后进入预览对话框；
 *   ② 断言确认后交给原生导入的是 `REPLACE`（对齐
 *      `BackupManager.restoreBackupArchive`），并清理暂存与复制副本；
 *   ③ 断言旧 iOS JSON 信封入口仍然存在（不会因便携路由被删掉）。
 * 不联网、不碰真实插件：原生归档端是假的，只有生产 TS 校验与 UI 是真代码。
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strFromU8, unzipSync } from 'fflate';

import { getPlatform } from '@platform/index';
import { getPrivacyService } from '@platform/privacyRuntime';
import { NativePortableArchivePort, type PortableArchiveNative } from '@platform/ios-native/portableArchivePort';
import { SETTINGS_STAGE_RECEIPT_PATH } from '@platform/ios-native/settingsStageReceipt';
import type { PickedTransferArchive } from '@platform/ios-native/archiveFilePort';
import type { SettingsBackupAdapter } from '@platform/ios-native/settingsBackupAdapter';
import { settingsBackupFormat } from '@platform/ios-native/settingsBackupAdapter';
import type { SettingsUpdateIo } from '@ui/pages/SettingsPage';
import { SettingsPage, portableRestoreSummary } from '@ui/pages/SettingsPage';
import { hideToast, Toast } from '@ui/toast';

const FIXTURE = resolve('parity/fixtures/android169-library.ciallo');
const STAGE_ID = 'b216ddf5-8b4b-40b0-8326-ffe6c104ae24';
const SESSION_ID = '98e063a4-604c-4ac3-868c-bad81134e985';
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const entriesOf = (files: Record<string, Uint8Array>) =>
  Object.entries(files).map(([path, bytes]) => ({ path, size: bytes.length, sha256: sha256(bytes) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mediaQueryStub = (query: string): MediaQueryList =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;

const realFetch = globalThis.fetch;

beforeAll(() => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number =>
    window.setTimeout(() => {
      callback(performance.now());
    }, 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (handle: number): void => {
    window.clearTimeout(handle);
  });
});

afterAll(() => {
  vi.stubGlobal('fetch', realFetch);
  vi.unstubAllGlobals();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}
const mounted: Mounted[] = [];

async function mount(node: ReactNode): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(node);
  });
  mounted.push({ root, host });
  return host;
}

async function settle(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((resolvePromise) => window.setTimeout(resolvePromise, ms));
  });
}

/** 显式卸载（模拟离开设置页路由），并避免 afterEach 二次 unmount。 */
async function unmount(host: HTMLElement): Promise<void> {
  const index = mounted.findIndex((entry) => entry.host === host);
  const entry = index < 0 ? undefined : mounted.splice(index, 1)[0];
  if (entry === undefined) return;
  await act(async () => {
    entry.root.unmount();
  });
  entry.host.remove();
}

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    act(() => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  await getPlatform().fs.delete(SETTINGS_STAGE_RECEIPT_PATH).catch(() => {});
  vi.restoreAllMocks();
});

function buttonByText(host: HTMLElement, text: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find(
    (button) => (button.textContent ?? '').trim() === text,
  );
  if (found === undefined) throw new Error(`未找到按钮：${text}`);
  return found as HTMLButtonElement;
}

/** 生产 `NativePortableArchivePort` 的假原生端，读到的是检查入库的真实夹具字节。 */
function fixtureNative(files: Record<string, Uint8Array>): PortableArchiveNative {
  return {
    async prepare() {
      return { stageId: STAGE_ID };
    },
    async write() {},
    async pack() {
      throw new Error('export is not part of this regression');
    },
    async extract(options?: { path: string; stageId?: string }) {
      // The pre-pick lease reserves the stage id; native must honor it exactly.
      return {
        stageId: options?.stageId ?? STAGE_ID,
        manifest: strFromU8(files['manifest.json']!),
        settings: strFromU8(files['settings.json']!),
        entries: entriesOf(files),
      };
    },
    async rows() {
      const incoming = files['database.rows']!;
      return {
        lines: strFromU8(incoming).trimEnd().split(/\r?\n/),
        cursor: incoming.byteLength,
        done: true,
      };
    },
    async discard() {},
    async cancel() {},
    async resource() {
      return { kind: 'missing', files: [] };
    },
    async promote(options?: { stageId: string }) {
      return { filesRoot: `restored_transfer_${options?.stageId ?? STAGE_ID}/files` };
    },
  };
}

interface Recorded {
  picks: number;
  imports: Array<{ mode: string; packageId: string }>;
  discarded: string[];
  removed: string[];
  exports: number;
  shares: string[];
  /** IDs the page reserved and passed to the adapter (derived from those args). */
  pickedSessionId: string | null;
  stageId: string | null;
  /** Did the durable receipt already exist when the fake native call ran? */
  receiptBeforePick: boolean | null;
  receiptBeforeInspect: boolean | null;
}
function emptyRecorded(): Recorded {
  return {
    picks: 0,
    imports: [],
    discarded: [],
    removed: [],
    exports: 0,
    shares: [],
    pickedSessionId: null,
    stageId: null,
    receiptBeforePick: null,
    receiptBeforeInspect: null,
  };
}

function fixtureAdapter(recorded: Recorded): SettingsBackupAdapter {
  const files = unzipSync(readFileSync(FIXTURE));
  const port = new NativePortableArchivePort(fixtureNative(files));
  return {
    async pick(sessionId?: string) {
      recorded.receiptBeforePick = await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH);
      recorded.picks += 1;
      // Derive the picked copy from the caller's reserved session id.
      const id = sessionId ?? SESSION_ID;
      recorded.pickedSessionId = id;
      const picked: PickedTransferArchive = {
        sessionId: id,
        path: `transfer/${id}.incoming`,
        name: 'android169-library.ciallo',
        size: readFileSync(FIXTURE).byteLength,
        sha256: sha256(readFileSync(FIXTURE)),
      };
      return picked;
    },
    async inspect(path, hash, stageId) {
      recorded.receiptBeforeInspect = await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH);
      if (stageId !== undefined) recorded.stageId = stageId;
      return port.inspect(path, hash, stageId);
    },
    async importArchive(archive, mode) {
      recorded.imports.push({ mode, packageId: archive.preview.packageId });
      return {
        result: { added: 2, merged: 0, skipped: 0, warnings: [], duplicate: false, recordedSeconds: 40 },
        finalizationPending: false,
        requiresReload: true,
      };
    },
    async discard(stageId) {
      recorded.discarded.push(stageId);
    },
    async exportArchive() {
      recorded.exports += 1;
      throw new Error('export is not part of this regression');
    },
    async share(path) {
      recorded.shares.push(path);
    },
    async removePicked(pickedFile) {
      recorded.removed.push(pickedFile.path);
    },
    async removeExported(prepared) {
      recorded.removed.push(prepared.path);
    },
  };
}

function updateIo(relaunched: () => void): SettingsUpdateIo {
  return {
    check: async () => ({ message: '', release: null, releaseUrl: null }),
    offer: async () => {},
    appUpdateState: async () => ({ release: null, transferring: false, hasPackage: false }),
    onAppUpdateState: () => () => {},
    showAppUpdateSheet: () => {},
    openUri: async () => {},
    relaunchApp: relaunched,
  };
}

describe('Settings 手动备份格式路由（Android 1.6.13 PortableArchive）', () => {
  it('does not report a durable backup when the native share sheet merely closes', async () => {
    const recorded = emptyRecorded();
    const adapter = fixtureAdapter(recorded);
    const path = 'transfer/' + SESSION_ID + '.outgoing';
    adapter.exportArchive = async () => ({
      sessionId: SESSION_ID, path, size: 1, sha256: '0'.repeat(64),
      manifest: {
        format: 'ciallo-transfer', version: 2, schema: 13, packageId: SESSION_ID, createdAt: 0,
        categories: [], counts: {}, expandedBytes: 0, entries: [], warnings: [],
        containsProtected: false, protectedFavorites: false,
      },
    });
    const host = await mount(<><SettingsPage backupAdapter={adapter} updateIo={updateIo(() => {})} /><Toast /></>);
    await settle();
    expect(host.textContent).toContain('受保护的分类和收藏也不导出');
    await act(async () => { buttonByText(host, '导出备份').click(); });
    await settle();
    expect(recorded.shares).toEqual([path]);
    expect(recorded.removed).toEqual([path]);
    expect(host.textContent).not.toContain('备份已保存');
    expect(host.textContent).toContain('请确认已将备份文件保存到应用外');
    act(() => hideToast());
  });

  it('原生 .ciallo/.zip 走便携归档；浏览器保留旧 ZIP；未知格式明确拒绝', () => {
    expect(settingsBackupFormat('Ciallo-backup-2026-01-01.ciallo', true)).toBe('portable');
    expect(settingsBackupFormat('android169-library.ZIP', true)).toBe('portable');
    // 旧 iOS JSON 信封仍走 BackupService（轻量恢复 + 神回）。
    expect(settingsBackupFormat('novel_reader_backup.json', true)).toBe('legacy');
    expect(settingsBackupFormat('novel_reader_backup.json', false)).toBe('legacy');
    // 浏览器预览没有 ReaderTransferArchive：.ciallo 不再静默交给 legacy 解析。
    expect(settingsBackupFormat('android169-library.ciallo', false)).toBe('unsupported');
    // 浏览器没有原生插件，历史 ZIP 仍由 BackupService 兜底。
    expect(settingsBackupFormat('backup.zip', false)).toBe('legacy');
    expect(settingsBackupFormat('backup.tar.gz', true)).toBe('unsupported');
  });

  it('真实 Android 1.6.9 夹具经设置页「恢复备份」预览，确认后以 REPLACE 导入并清理暂存', async () => {
    const recorded = emptyRecorded();
    let relaunched = 0;
    const host = await mount(
      <SettingsPage backupAdapter={fixtureAdapter(recorded)} updateIo={updateIo(() => { relaunched += 1; })} />,
    );
    await settle();

    await act(async () => {
      buttonByText(host, '恢复备份').click();
    });
    await settle(60);

    expect(recorded.picks).toBe(1);
    const dialog = host.querySelector('[role="dialog"][aria-label="恢复备份"]');
    expect(dialog).not.toBeNull();
    const summary = dialog?.querySelector('[data-testid="restore_summary"]')?.textContent ?? '';
    // 计数来自真实夹具的 manifest/rows：2 本书、8 张清单表共 10 条数据。
    expect(summary).toBe(portableRestoreSummary({
      counts: { books: 2, chapters: 2, bookmarks: 1, highlights: 1, categories: 1, reading_records: 1, reading_sessions: 1, god_moments: 1 },
      expandedBytes: 2817,
    }));
    expect(summary).toContain('2 本书');
    expect(summary).toContain('10 条数据');
    expect(dialog?.textContent).toContain('恢复并重新打开');
    expect(dialog?.textContent).not.toContain('先设置本机隐私保护');

    await act(async () => {
      ([...host.querySelectorAll('[role="dialog"] button')] as HTMLButtonElement[])
        .find((button) => (button.textContent ?? '').trim() === '恢复并重新打开')
        ?.click();
    });
    await settle(60);

    expect(recorded.imports).toEqual([
      { mode: 'REPLACE', packageId: 'fd746c05-6c48-4ad4-9888-bb8d8f239205' },
    ]);
    expect(recorded.discarded).toEqual([recorded.stageId]);
    expect(recorded.removed).toEqual([`transfer/${recorded.pickedSessionId}.incoming`]);
    // Reserved ids are canonical lowercase UUIDs generated before any native work.
    expect(recorded.stageId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(recorded.pickedSessionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
    expect(host.querySelector('[role="dialog"][aria-label="恢复备份"]')).toBeNull();
    // 导入结果要求重载：调用注入的 relaunch 端口（iOS 原生再叠一次 WebView 重载）。
    expect(relaunched).toBe(1);
  });

  it('inspect 成功但隐私状态读取失败：副本与解包 stage 都必须释放，且不进入确认框', async () => {
    const recorded = emptyRecorded();
    const host = await mount(
      <SettingsPage backupAdapter={fixtureAdapter(recorded)} updateIo={updateIo(() => {})} />,
    );
    await settle();
    // 真实的 reachable 错误：隐私记录损坏时 `ready()` 会 reject。
    const ready = vi.spyOn(getPrivacyService(), 'ready').mockRejectedValue(new Error('隐私密码记录损坏'));

    await act(async () => {
      buttonByText(host, '恢复备份').click();
    });
    await settle(60);

    expect(recorded.picks).toBe(1);
    // 副本在 inspect 成功时已释放，stage 由 PIN 失败路径兜底丢弃；各一次。
    expect(recorded.removed).toEqual([`transfer/${recorded.pickedSessionId}.incoming`]);
    expect(recorded.discarded).toEqual([recorded.stageId]);
    expect(host.querySelector('[role="dialog"][aria-label="恢复备份"]')).toBeNull();
    expect(ready).toHaveBeenCalled();
  });

  it('预览后放弃（取消对话框）：stage 释放，副本已在 inspect 成功时释放', async () => {
    const recorded = emptyRecorded();
    const host = await mount(
      <SettingsPage backupAdapter={fixtureAdapter(recorded)} updateIo={updateIo(() => {})} />,
    );
    await settle();

    await act(async () => {
      buttonByText(host, '恢复备份').click();
    });
    await settle(60);
    expect(recorded.removed).toEqual([`transfer/${recorded.pickedSessionId}.incoming`]);
    expect(recorded.discarded).toEqual([]);
    // The confirmation is open: the exact stage UUID is durably recorded before
    // it appeared, so a process death here is recoverable on the next cold start.
    expect(await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(true);

    await act(async () => {
      ([...host.querySelectorAll('[role="dialog"] button')] as HTMLButtonElement[])
        .find((button) => (button.textContent ?? '').trim() === '取消')
        ?.click();
    });
    await settle(60);

    expect(recorded.discarded).toEqual([recorded.stageId]);
    expect(recorded.removed).toEqual([`transfer/${recorded.pickedSessionId}.incoming`]);
    expect(recorded.imports).toEqual([]);
    // Release succeeded, so the crash-recovery pointer must be gone as well.
    expect(await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
    expect(host.querySelector('[role="dialog"][aria-label="恢复备份"]')).toBeNull();
  });

  it('系统选择器正常取消：不创建 inspect stage，也不残留回执', async () => {
    const recorded = emptyRecorded();
    const base = fixtureAdapter(recorded);
    let inspected = 0;
    const adapter: SettingsBackupAdapter = {
      ...base,
      async pick() {
        recorded.receiptBeforePick = await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH);
        recorded.picks += 1;
        return null; // user canceled the system picker
      },
      async inspect(path, hash, stageId) {
        inspected += 1;
        return base.inspect(path, hash, stageId);
      },
    };
    const host = await mount(<SettingsPage backupAdapter={adapter} updateIo={updateIo(() => {})} />);
    await settle();

    await act(async () => {
      buttonByText(host, '恢复备份').click();
    });
    await settle(60);

    // The reservation was durable before the picker ran, but a normal cancel
    // must neither create a stage nor leave the receipt behind.
    expect(recorded.receiptBeforePick).toBe(true);
    expect(recorded.picks).toBe(1);
    expect(inspected).toBe(0);
    expect(recorded.removed).toEqual([]);
    expect(await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
    expect(host.querySelector('[role="dialog"][aria-label="恢复备份"]')).toBeNull();
  });

  it('inspect 晚到且页面已卸载：late stage 与副本仍由本轮释放，不写回 UI', async () => {
    const recorded = emptyRecorded();
    let releaseInspect: () => void = () => {};
    let markInspecting: () => void = () => {};
    const inspecting = new Promise<void>((resolvePromise) => {
      markInspecting = resolvePromise;
    });
    const gate = new Promise<void>((resolvePromise) => {
      releaseInspect = resolvePromise;
    });
    const base = fixtureAdapter(recorded);
    const adapter: SettingsBackupAdapter = {
      ...base,
      async inspect(path, hash, stageId) {
        recorded.receiptBeforeInspect = await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH);
        markInspecting();
        await gate;
        return base.inspect(path, hash, stageId);
      },
    };
    const host = await mount(<SettingsPage backupAdapter={adapter} updateIo={updateIo(() => {})} />);
    await settle();

    await act(async () => {
      buttonByText(host, '恢复备份').click();
    });
    await inspecting;
    // The durable pre-pick lease existed before either native call ran, and
    // survives the page unmount until picker+inspect have settled.
    expect(recorded.receiptBeforePick).toBe(true);
    expect(recorded.receiptBeforeInspect).toBe(true);
    // 页面卸载时原生 inspect 仍在读取副本：此刻绝不能 unlink 副本或 stage。
    await unmount(host);
    expect(recorded.removed).toEqual([]);
    expect(recorded.discarded).toEqual([]);
    expect(await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(true);
    releaseInspect();
    await settle(80);

    // inspect 落定后由本轮晚到路径精确释放各一次。
    expect(recorded.discarded).toEqual([recorded.stageId]);
    expect(recorded.removed).toEqual([`transfer/${recorded.pickedSessionId}.incoming`]);
    expect(await getPlatform().fs.exists(SETTINGS_STAGE_RECEIPT_PATH)).toBe(false);
    expect(host.querySelector('[role="dialog"][aria-label="恢复备份"]')).toBeNull();
  });

  it('旧 iOS JSON 信封入口仍在：选中 .json 后进入同一个恢复确认框', async () => {
    const recorded = emptyRecorded();
    vi.spyOn(getPlatform().documents, 'pickFile').mockResolvedValue([
      {
        name: 'novel_reader_backup.json',
        mime: 'application/json',
        bytes: new TextEncoder().encode('{"preferences":{}}'),
      },
    ]);
    const host = await mount(
      <SettingsPage backupAdapter={fixtureAdapter(recorded)} updateIo={updateIo(() => {})} />,
    );
    await settle();

    await act(async () => {
      buttonByText(host, '恢复旧版 JSON').click();
    });
    await settle(60);

    // 旧 JSON 没有走原生 pick/inspect，而是复用了 File 版确认对话框。
    expect(recorded.picks).toBe(0);
    const dialog = host.querySelector('[role="dialog"][aria-label="恢复备份"]');
    expect(dialog?.textContent).toContain('恢复将替换当前书架、标注、收藏和阅读记录');
    expect(dialog?.querySelector('[data-testid="restore_summary"]')).toBeNull();
    expect(dialog?.textContent).toContain('恢复并重新打开');
  });
});

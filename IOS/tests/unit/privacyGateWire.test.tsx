// @vitest-environment jsdom
/**
 * privacyGateWire.test.tsx — 闸门接线的**回归钉子**（真实 App + 真实服务）。
 *
 * 三件事，每件都对应一个真实缺陷：
 *   ① 解锁之后闸门必须**立刻**放行。曾经的写法把判定包进只依赖
 *      `privacy.loaded` 的 `useMemo`：`publish()` 每次都产出新 state，但
 *      `loaded`/`books` 的引用不变 → memo 返回缓存下来的 `locked`，
 *      于是「PIN 输对了、`unlockedCategoryIds` 也有了、面板就是不消失」。
 *   ② `currentBookId === null`（深链 / 冷启动恢复不带 id）时，闸门按
 *      `books[0]` 判定 —— 与 `ReaderPage.tsx:3214-3217` 的解析口径一致。
 *      旧闸门只按 id 精确匹配，拿到 `null` 就放行，而阅读器照样渲染 `books[0]`。
 *   ③ 若 `currentBookId` 指向一本已删除的书，同样回落到 `books[0]`，不因 id 失配放行。
 *
 * 与 `statisticsOpenRecordProtectedRoute.test.tsx` 的分工：那个文件走**真实统计页
 * 点击**（端到端），本文件只钉闸门本身在三种书解析形状下的行为（更窄、更快、
 * 能覆盖「深链」这种没有 DOM 入口的路径）。
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { resetPlatformCache, getPlatform } from '@platform/index';
import { getPrivacyService } from '@platform/privacyRuntime';
import { bootstrapLibrary, resetLibraryBootstrapForTest, useAppStore } from '@ui/state/appStore';
import { ReaderPrivacyGate } from '@ui/components/privacy/ReaderPrivacyGate';
import { hideToast } from '@ui/toast';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const realFetch = globalThis.fetch;

const PROTECTED = '私密';
const SAFE = '默认';

const mounted: Array<{ host: HTMLDivElement; root: Root }> = [];

async function mountGate(): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(
      <ReaderPrivacyGate>
        <div className="reader-page">正文</div>
      </ReaderPrivacyGate>,
    );
  });
  return host;
}

async function settle(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 10);
      });
    });
  }
}

function seedStore(input: {
  readonly bookId: number | null;
  readonly books: ReadonlyArray<{ id: number; category: string }>;
}): void {
  useAppStore.setState({
    route: 'reader',
    routeHistory: ['main'],
    libraryReady: true,
    currentBookId: input.bookId,
    books: input.books.map((book) => ({
      id: book.id,
      title: `书 ${String(book.id)}`,
      author: '测试',
      category: book.category,
      currentChapterIndex: 0,
      scrollOffset: 0,
      totalChapters: 1,
      lastReadTime: 0,
    })),
    categories: [
      { id: 1, name: SAFE, isProtected: false },
      { id: 7, name: PROTECTED, isProtected: true },
    ],
  } as never);
}

/** 一条受保护的书（books[0]）+ 一条普通书。 */
const BOOKS = [
  { id: 10, category: PROTECTED },
  { id: 11, category: SAFE },
] as const;

beforeAll(() => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
});

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  hideToast();
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  void getPlatform();
  await bootstrapLibrary();
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  hideToast();
  resetLibraryBootstrapForTest();
  resetPlatformCache();
  vi.unstubAllGlobals();
  vi.stubGlobal('fetch', realFetch);
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

describe('ReaderPrivacyGate：受保护书在阅读器路由上必须被 PIN 拦下', () => {
  it('① 解锁后闸门立即放行（不是「验证通过但面板不消失」）', async () => {
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    seedStore({ bookId: 10, books: BOOKS });

    const host = await mountGate();
    await settle();
    expect(host.querySelector('.privacy-windows-pin-card'), '未解锁时应拦在 PIN 层').not.toBeNull();
    expect(host.querySelector('.reader-page')).toBeNull();

    expect(await privacy.unlockCategory(7, '123456')).toBe(true);
    await settle();
    expect(host.querySelector('.privacy-windows-pin-card'), '解锁后面板必须消失').toBeNull();
    expect(host.querySelector('.reader-page')?.textContent).toBe('正文');
  });

  it('② `currentBookId === null`（深链 / 恢复）→ 按 books[0] 判定，受保护就拦', async () => {
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    seedStore({ bookId: null, books: BOOKS });

    const host = await mountGate();
    await settle();
    // books[0] 在受保护分类里 —— 旧闸门这里会放行（拿到 null 就 open）
    expect(host.querySelector('.privacy-windows-pin-card')).not.toBeNull();
    expect(host.querySelector('.reader-page')).toBeNull();
  });

  it('③ `currentBookId` 指向已删除的书 → 回落到 books[0]，不因 id 失配放行', async () => {
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    seedStore({ bookId: 424242, books: BOOKS });

    const host = await mountGate();
    await settle();
    expect(host.querySelector('.privacy-windows-pin-card')).not.toBeNull();
    expect(host.querySelector('.reader-page')).toBeNull();
  });

  it('books[0] 在未受保护分类时不拦（闸门不是「有隐私模式就全拦」）', async () => {
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    seedStore({ bookId: null, books: [{ id: 11, category: SAFE }] });

    const host = await mountGate();
    await settle();
    expect(host.querySelector('.privacy-windows-pin-card')).toBeNull();
    expect(host.querySelector('.reader-page')).not.toBeNull();
  });

  it('隐私模式关闭时受保护分类照常可读（分类标记保留但不生效）', async () => {
    const privacy = getPrivacyService();
    seedStore({ bookId: 10, books: BOOKS });
    await settle();
    expect((await privacy.ready()).enabled).toBe(false);
    const host = await mountGate();
    await settle();
    expect(host.querySelector('.privacy-windows-pin-card')).toBeNull();
    expect(host.querySelector('.reader-page')).not.toBeNull();
  });

  it('取消（关面板）且仍未解锁 → 退出阅读器（Kotlin `onDismiss` 的语义）', async () => {
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    seedStore({ bookId: 10, books: BOOKS });
    const host = await mountGate();
    await settle();
    const close = host.querySelector<HTMLButtonElement>('button[aria-label="关闭面板"]');
    expect(close, 'PIN 对话框必须有「关闭面板」按钮').not.toBeNull();
    await act(async () => {
      close?.click();
    });
    await settle();
    expect(useAppStore.getState().route).toBe('main');
  });

  it('解锁后取消（关面板）不再退出阅读器', async () => {
    const privacy = getPrivacyService();
    expect(await privacy.enable('123456')).toBe(true);
    seedStore({ bookId: 10, books: BOOKS });
    const host = await mountGate();
    await settle();
    expect(await privacy.unlockCategory(7, '123456')).toBe(true);
    await settle();
    expect(host.querySelector('.reader-page')).not.toBeNull();
    expect(useAppStore.getState().route).toBe('reader');
  });
});

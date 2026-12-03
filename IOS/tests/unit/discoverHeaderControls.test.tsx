/**
 * discoverHeaderControls.test.tsx — 发现页页头 / 区块头 / 状态筛选的结构对拍。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/discover/DiscoverScreen.kt`
 * （1.6.11 与 `tests/reference/android` 的快照逐字节相同）。
 *
 * 覆盖本轮修掉的三处偏差：
 *   ① L271-282 页头：副标题是 `"DISCOVER"`（不是 "DISCOVER YOUR NEXT STORY"），
 *      trailing 里先 `downloadEntry()` 再 Tune（`发现设置`）；设置这条真实用户路由保留。
 *   ② L283-299 `AdaptiveWorkspace(splitAt = 960.dp, landscapeOnly = true)`：
 *      `01 / DISCOVER / FILTERS` 只在分栏侧栏出现；手机宽度下不出现。
 *   ③ L248-262 状态筛选：`statusKnown && showStatusChoices` 才出整行，
 *      `停更` / `状态未知` 只在数据里真的存在时追加 —— 无数据时一个 chip 都不出。
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：`react-dom/client` + `act`。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { bootstrapLibrary } from '@ui/state/appStore';
import { DiscoverPage } from '@ui/pages/DiscoverPage';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const realFetch = globalThis.fetch;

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

beforeAll(async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 200 }));
  vi.stubGlobal('matchMedia', mediaQueryStub);
  await bootstrapLibrary();
});

afterAll(() => {
  vi.stubGlobal('fetch', realFetch);
  vi.unstubAllGlobals();
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];
const originalWidth = window.innerWidth;
const originalHeight = window.innerHeight;

/** `innerWidth/innerHeight` 在 jsdom 里是只读 getter，这里按需改写并派发 resize。 */
function setViewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

async function mount(node: ReactNode): Promise<Mounted> {
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  const entry: Mounted = { host, root };
  mounted.push(entry);
  await act(async () => {
    root.render(node);
  });
  return entry;
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return;
    await flush();
  }
  throw new Error(`等待 ${label} 超时`);
}

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  setViewport(originalWidth, originalHeight);
});

afterAll(() => {
  setViewport(originalWidth, originalHeight);
});

const hit = (host: HTMLElement, selector: string): HTMLElement | null => host.querySelector<HTMLElement>(selector);

async function mountDiscover(): Promise<Mounted> {
  setViewport(1024, 768);
  const mountedPage = await mount(<DiscoverPage />);
  await waitFor(() => hit(mountedPage.host, '.discover-filters') !== null, 'Discover 筛选卡');
  return mountedPage;
}

describe('发现页页头与区块头（DiscoverScreen.kt L271-299）', () => {
  it('① 副标题逐字 DISCOVER，trailing 里是「下载任务 + 发现设置」两颗按钮，设置入口仍打开真实设置窗', async () => {
    const { host } = await mountDiscover();

    expect(hit(host, '.discover-header h1')?.textContent).toBe('发现');
    expect(hit(host, '.discover-header p')?.textContent).toBe('DISCOVER');
    expect(host.textContent).not.toContain('YOUR NEXT STORY');

    const actions = hit(host, '.discover-header__actions');
    expect(actions).not.toBeNull();
    const labels = [...(actions?.querySelectorAll('button') ?? [])].map((button) => button.getAttribute('aria-label'));
    // Kotlin L274-280：先 `downloadEntry()`，再 `PullOutIconButton(Tune, t("发现设置"))`。
    expect(labels).toEqual(['下载任务', '发现设置']);

    // 下载入口不再是右下角悬浮球（`library.css` 的旧规则），而是页头 trailing。
    expect(hit(host, '.discover-header .discover-download-entry')).not.toBeNull();
    const floating = [...host.querySelectorAll<HTMLElement>('.discover-download-entry')].filter(
      (node) => !node.closest('.discover-header'),
    );
    expect(floating).toHaveLength(0);

    // 设置这条真实路由保留：点击后打开发现设置（布局 / 个性化 / 缓存 / 屏蔽管理都在）。
    act(() => {
      hit(host, 'button[aria-label="发现设置"]')?.click();
    });
    await flush();
    const dialogTitle = document.querySelector('.discover-sheet h2')?.textContent;
    expect(dialogTitle).toBe('发现设置');
    expect(document.body.textContent).toContain('浏览布局');
    expect(document.body.textContent).toContain('屏蔽管理');
  });

  it('② 01 / DISCOVER / FILTERS 只在分栏（≥960 且横屏）出现；手机宽度回到 Android 的单列顺序', async () => {
    const { host } = await mountDiscover();

    expect(hit(host, '.discover-page')?.getAttribute('data-split')).toBe('true');
    const splitMeta = hit(host, '.discover-controls .wenku-section-header__meta');
    expect(splitMeta?.textContent).toBe('01 / DISCOVER / FILTERS');
    expect(hit(host, '.discover-controls .wenku-section-header__title')?.textContent).toBe('浏览筛选');

    setViewport(390, 844);
    await flush();

    expect(hit(host, '.discover-page')?.getAttribute('data-split')).toBe('false');
    const metas = [...host.querySelectorAll<HTMLElement>('.wenku-section-header__meta')].map((node) => node.textContent);
    expect(metas).not.toContain('01 / DISCOVER / FILTERS');
    // 筛选卡仍在结果之前（非分栏时是同一列里的第一个 grid item）。
    const filters = hit(host, '.discover-filters');
    expect(filters).not.toBeNull();
    const results = hit(host, '.discover-results');
    expect(filters!.compareDocumentPosition(results!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('③ 没有可判定的状态数据时不出状态行，更不会凭空空出「停更」chip', async () => {
    const { host } = await mountDiscover();

    // jsdom 里 fetch 桩返回空页；catalog 与 entries 都没有可判定的连载/完结状态。
    expect(hit(host, '[aria-label="连载状态"]')).toBeNull();
    expect(host.textContent).not.toContain('停更');
    expect(host.textContent).not.toContain('状态未知');

    // 源码里也不再是「恒显五项」的字面量数组。
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync('src/ui/pages/DiscoverPage.tsx', 'utf8').replace(/\r\n/g, '\n'),
    );
    expect(source).not.toContain("[allStatusesLabel(), tr('连载'), tr('完结'), tr('停更'), tr('状态未知')]");
    expect(source).toContain('statusKnown && scope.showStatusChoices');
    expect(source).toContain("...(hasHiatus ? [tr('停更')] : [])");
    expect(source).toContain("store.put('personalization'");
  });
});

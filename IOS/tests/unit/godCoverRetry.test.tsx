/**
 * godCoverRetry.test.tsx —— `coverRetry` 的接线（+1 / 归零）与「解码 effect 真的重跑」。
 *
 * 缺陷背景（Kotlin 锚点 `tests/reference/android/.../GodMomentSheet.kt`）：
 *   - `:287` `var coverRetry by remember(coverSourceTag) { mutableIntStateOf(0) }`
 *            —— **key 是 coverSourceTag**：换来源（换页 / 相册）即归零。
 *   - `:288` / `:290` `remember(coverSourceTag, coverRetry, request.pages, existing?.coverPath)`
 *            —— `coverRetry` 是**状态容器的 remember key**。
 *   - `:299` `LaunchedEffect(coverSource, coverRetry, request.pages, existing?.coverPath, remoteLoader)`
 *            —— 解码 effect 的 key 里也有 `coverRetry`。
 *   - `:493` `if (coverSource == ComicPage(idx) && !loadingCover && sourceBitmap == null) coverRetry++`
 *            —— 自增（不是置 1）。
 *
 * 因此「同一页点第二次」必须让 `coverRetry` 继续涨（1 → 2 → 3），否则三处 key 都不变，
 * 解码 effect 不会重跑，用户第二次点按毫无反应。面板侧此前只做
 * `if (next.retry > 0) setCoverRetry(next.retry)` 且**没把当前值传给 helper**，
 * 于是第二次点按 retry 仍停在上一次写入的 1 —— 本用例就是为了钉住这条接线。
 *
 * 怎么数「解码 effect 重跑」：
 *   `GodMomentSheet` 自己不持解码逻辑（Kotlin 的 `LaunchedEffect` 在 TS 侧归宿主，
 *   见 `GodEditorPage.GodEditorSheet` 的 `${tag}#${retry}` 键与 `data-cover-key` 注释）。
 *   面板把那条 remember key 的等价物挂在根节点 `data-cover-key` 上，其值正好是
 *   `godSheetCoverLoadKey()` 的输出。测试用一个探针组件 `SheetProbe` 挂
 *   `MutationObserver` 监听该属性，**属性变一次 = 解码 effect 跑一次**（首帧也算一次），
 *   与 Kotlin `LaunchedEffect` 的「key 变 ⇒ 重跑」是同一语义。探针只在一个
 *   layout effect 里装观测（不 setState），所以不会引入额外的渲染/act 噪声。
 */
import { act, useEffect, useLayoutEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createGodMomentRequest,
  godBindingNeedsRemoteLoader,
  godSheetCoverLoadKey,
  godSheetPickPage,
  godSheetShouldRetryCover,
  type GodMomentRequest,
  type GodPageRef,
} from '@core/god/godReaderBinding';
import { coverSourceToTag } from '@core/god/godCoverEngine';
import { GodMomentSheet } from '@ui/components/god/GodMomentSheet';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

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

const mounted: Array<{ host: HTMLDivElement; root: Root }> = [];

async function mount(node: React.ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ host, root });
  await act(async () => {
    root.render(<>{node}</>);
  });
  return host;
}

/* ══════════════ 探针：把 `data-cover-key` 的每次变化记成一次解码 ══════════════ */

function SheetProbe(props: {
  request: GodMomentRequest;
  previewUrl: string | null;
  loadingCover: boolean;
  onPickAlbum: (onPicked: (uri: string | null) => void) => void;
  onCoverSelected: (tag: string) => void;
  /** 解码 effect 的等价物：key 变一次调一次（首帧一次）。 */
  onDecode: (key: string) => void;
}) {
  const shell = useRef<HTMLDivElement>(null);
  const decodeRef = useRef(props.onDecode);
  useEffect(() => {
    decodeRef.current = props.onDecode;
  }, [props.onDecode]);

  useLayoutEffect(() => {
    const root = shell.current?.querySelector('.god-sheet');
    if (!root) return undefined;
    // Kotlin `LaunchedEffect(coverSource, coverRetry, …)`：首帧必跑一次。
    let last = root.getAttribute('data-cover-key');
    if (last !== null) decodeRef.current(last);
    const observer = new MutationObserver(() => {
      const next = root.getAttribute('data-cover-key');
      // 同一 key 上的其它属性变化不算重跑（remember key 没变 = effect 不重跑）。
      if (next !== null && next !== last) {
        last = next;
        decodeRef.current(next);
      }
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-cover-key'] });
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={shell}>
      <GodMomentSheet
        request={props.request}
        existing={null}
        previewUrl={props.previewUrl}
        loadingCover={props.loadingCover}
        thumbUrls={new Map()}
        thumbFailed={new Set()}
        onPickAlbum={props.onPickAlbum}
        onCoverSelected={props.onCoverSelected}
        onSave={() => undefined}
        onDismiss={() => undefined}
      />
    </div>
  );
}

/* ══════════════ 夹具 ══════════════ */

function pages(count: number): GodPageRef[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `page-${index}`,
    source: `file:///comic/page-${index}.png`,
    remote: false,
  }));
}

function request(pageCount = 4, initialPageIndex = 0): GodMomentRequest {
  return createGodMomentRequest({
    bookId: 'book-1',
    chapterId: 'chapter-1',
    bookTitle: '合成之书',
    chapterTitle: '第 1 话',
    chapterNumber: 1,
    pages: pages(pageCount),
    initialPageIndex,
  });
}

/** 面板根节点上的 remember key（= `godSheetCoverLoadKey()` 的输出）。 */
function domKey(host: HTMLElement): string {
  const value = host.querySelector('.god-sheet')?.getAttribute('data-cover-key');
  if (value === null || value === undefined) throw new Error('.god-sheet[data-cover-key] 缺失');
  return value;
}

/** key 形如 `tag#retry#pageIds#coverPath#remoteFlag`（tag 自身不含 `#`）。 */
function retryOf(key: string): number {
  const retry = Number(key.split('#')[1]);
  if (!Number.isFinite(retry)) throw new Error(`key 里读不出 retry: ${key}`);
  return retry;
}

/** 期望的 key：直接由 binding helper 算，验证面板与 helper 逐字节一致。 */
function expectedKey(
  tag: string,
  retry: number,
  req: GodMomentRequest,
  fallbackCoverPath: string | null = null,
): string {
  return godSheetCoverLoadKey({
    coverSourceTag: tag,
    coverRetry: retry,
    pages: req.pages,
    fallbackCoverPath,
    hasRemoteLoader: godBindingNeedsRemoteLoader(req.pages),
  });
}

function thumb(host: HTMLElement, index: number): HTMLButtonElement {
  const node = host.querySelector<HTMLButtonElement>(`[aria-label="第${index + 1}页封面"]`);
  if (node === null) throw new Error(`缩略图 第${index + 1}页封面 未渲染`);
  return node;
}

async function tap(node: HTMLElement): Promise<void> {
  await act(async () => {
    node.click();
  });
}

interface Fixture {
  host: HTMLDivElement;
  keys: string[];
  decodes: string[];
  req: GodMomentRequest;
  albumPicks: Array<(uri: string | null) => void>;
  selected: string[];
}

async function mountSheet(
  overrides: {
    previewUrl?: string | null;
    loadingCover?: boolean;
    pageCount?: number;
    initialPageIndex?: number;
  } = {},
): Promise<Fixture> {
  const req = request(overrides.pageCount ?? 4, overrides.initialPageIndex ?? 0);
  const decodes: string[] = [];
  const albumPicks: Array<(uri: string | null) => void> = [];
  const selected: string[] = [];
  const host = await mount(
    <SheetProbe
      request={req}
      previewUrl={overrides.previewUrl ?? null}
      loadingCover={overrides.loadingCover ?? false}
      onPickAlbum={(onPicked) => {
        albumPicks.push(onPicked);
      }}
      onCoverSelected={(tag) => {
        selected.push(tag);
      }}
      onDecode={(key) => {
        decodes.push(key);
      }}
    />,
  );
  return { host, keys: [domKey(host)], decodes, req, albumPicks, selected };
}

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('matchMedia', mediaQueryStub);
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

/* ══════════════ ① 初值 / ② 同页连点自增 ══════════════ */

describe('coverRetry 接线：同页连点必须继续涨，解码 effect 必须重跑', () => {
  it('首帧：retry = 0，key 等于 godSheetCoverLoadKey(page|0|, 0)，解码跑 1 次', async () => {
    const fx = await mountSheet();
    expect(domKey(fx.host)).toBe(expectedKey('page|0|', 0, fx.req));
    expect(retryOf(domKey(fx.host))).toBe(0);
    expect(fx.decodes).toEqual([expectedKey('page|0|', 0, fx.req)]);
  });

  it('同一页点三次：retry 1 → 2 → 3，每次 key 都变，解码跑 4 次（首帧 + 三次点击）', async () => {
    const fx = await mountSheet();
    const seen = [retryOf(domKey(fx.host))];
    for (let i = 0; i < 3; i += 1) {
      await tap(thumb(fx.host, 0));
      seen.push(retryOf(domKey(fx.host)));
    }
    // 这是缺陷的核心断言：旧代码（`if (next.retry > 0)` + 不传当前值）停在 [0, 1, 1, 1]。
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(fx.decodes).toHaveLength(4);
    // 每次解码的 key 互不相同（remember key 变了 ⇒ LaunchedEffect 重跑）
    expect(new Set(fx.decodes).size).toBe(4);
    expect(fx.decodes.map(retryOf)).toEqual([0, 1, 2, 3]);
    // 标签始终是同一页（自增只发生在同页）
    expect(fx.selected).toEqual(['page|0|', 'page|0|', 'page|0|']);
  });

  it('每点一次都与 binding helper 的预测逐字节一致（pickPage ↔ 面板 DOM）', async () => {
    const fx = await mountSheet();
    // 影子模型：完全用 helper 推进，面板的 DOM key 必须与它相同。
    let shadowTag = 'page|0|';
    let shadowRetry = 0;
    const order = [0, 0, 0, 2, 2, 0, 0, 3, 3, 3];
    for (const index of order) {
      const before = { tag: shadowTag, retry: shadowRetry };
      const predicted = godSheetPickPage({
        currentSource: { kind: 'comicPage', pageIndex: Number(before.tag.split('|')[1]), pageId: '' },
        pageIndex: index,
        loading: false,
        hasBitmap: false,
        coverRetry: before.retry,
      });
      await tap(thumb(fx.host, index));
      shadowTag = coverSourceToTag(predicted.coverSource);
      shadowRetry = predicted.retry;
      expect(domKey(fx.host)).toBe(expectedKey(shadowTag, shadowRetry, fx.req));
    }
    // 10 次点击每次 key 都变（首帧 + 10）。注意 key 不要求**全局唯一**：
    // 「换走再换回」会让 retry 归零、key 回到某个早先的值 —— Compose 的
    // `LaunchedEffect` 只比**相邻两次**的 key，变了就重跑（这正是归零语义该有的表现）。
    expect(fx.decodes).toHaveLength(11);
    for (let i = 1; i < fx.decodes.length; i += 1) {
      expect(fx.decodes[i]).not.toBe(fx.decodes[i - 1]);
    }
  });
});

/* ══════════════ ③ 换页归零 + 换回来 ══════════════ */

describe('换来源归零（Kotlin :287 remember(coverSourceTag)）', () => {
  it('同页两次（2）→ 换到第 3 页（0）→ 再点第 3 页（1）→ 换回第 1 页（0，不是 3）', async () => {
    const fx = await mountSheet();
    const seq: Array<[number, number]> = [];
    const expectStep = async (index: number, retry: number): Promise<void> => {
      await tap(thumb(fx.host, index));
      seq.push([index, retryOf(domKey(fx.host))]);
      expect(retryOf(domKey(fx.host))).toBe(retry);
    };
    await expectStep(0, 1); // 同页 → +1
    await expectStep(0, 2); // 同页 → +1（旧代码这里仍是 1）
    await expectStep(2, 0); // 换页 → 归零
    await expectStep(2, 1); // 同页 → +1
    await expectStep(0, 0); // 换回 → 归零（不是累加到 3）
    expect(seq).toEqual([
      [0, 1],
      [0, 2],
      [2, 0],
      [2, 1],
      [0, 0],
    ]);
    // tag 也跟着换回来了
    expect(domKey(fx.host)).toBe(expectedKey('page|0|', 0, fx.req));
    // 5 次点击 = 5 次 key 变化 = 5 次重解码（首帧另算）
    expect(fx.decodes).toHaveLength(6);
    expect(fx.decodes.map(retryOf)).toEqual([0, 1, 2, 0, 1, 0]);
  });

  it('相册换来源同样归零（面板 applyPickedAlbum 写回 Album + DEFAULT crop）', async () => {
    const fx = await mountSheet();
    await tap(thumb(fx.host, 0));
    await tap(thumb(fx.host, 0));
    expect(retryOf(domKey(fx.host))).toBe(2);

    const albumButton = Array.from(fx.host.querySelectorAll<HTMLButtonElement>('.god-chip')).find(
      (node) => node.textContent?.includes('从相册选择') ?? false,
    );
    expect(albumButton).toBeDefined();
    await tap(albumButton as HTMLButtonElement);
    expect(fx.albumPicks).toHaveLength(1);
    await act(async () => {
      fx.albumPicks[0]?.('data:image/png;base64,AAA');
    });
    const key = domKey(fx.host);
    expect(key.startsWith('album|data:image/png;base64,AAA#')).toBe(true);
    expect(retryOf(key)).toBe(0);
    expect(fx.decodes).toHaveLength(4); // 首帧 + 两次同页 + 相册
    expect(fx.selected[fx.selected.length - 1]).toBe('album|data:image/png;base64,AAA');
  });
});

/* ══════════════ ④ 三道门：与 godSheetShouldRetryCover 一致 ══════════════ */

describe('不该重试时面板也不动计数（loading / 已有位图）', () => {
  it('loadingCover = true：点同一页不自增，key 不变，解码不重跑', async () => {
    const fx = await mountSheet({ loadingCover: true });
    const before = domKey(fx.host);
    expect(godSheetShouldRetryCover({
      currentSource: { kind: 'comicPage', pageIndex: 0, pageId: '' },
      pageIndex: 0,
      loading: true,
      hasBitmap: false,
    })).toBe(false);
    await tap(thumb(fx.host, 0));
    expect(domKey(fx.host)).toBe(before);
    expect(retryOf(domKey(fx.host))).toBe(0);
    expect(fx.decodes).toHaveLength(1);
  });

  it('位图已就绪：点同一页不自增（Kotlin `sourceBitmap == null` 不成立）', async () => {
    const fx = await mountSheet({ previewUrl: 'blob:god-preview' });
    const before = domKey(fx.host);
    expect(godSheetShouldRetryCover({
      currentSource: { kind: 'comicPage', pageIndex: 0, pageId: '' },
      pageIndex: 0,
      loading: false,
      hasBitmap: true,
    })).toBe(false);
    await tap(thumb(fx.host, 0));
    expect(domKey(fx.host)).toBe(before);
    expect(fx.decodes).toHaveLength(1);
  });

  it('换页即使有图也换 key（tag 变）且 retry 归零 —— 但同页不再 +1', async () => {
    const fx = await mountSheet({ previewUrl: 'blob:god-preview' });
    await tap(thumb(fx.host, 1));
    expect(domKey(fx.host)).toBe(expectedKey('page|1|', 0, fx.req));
    // 同页再点：有位图 → 不 +1（防止把已就绪的图反复重解码）
    await tap(thumb(fx.host, 1));
    expect(retryOf(domKey(fx.host))).toBe(0);
    expect(fx.decodes).toHaveLength(2); // 首帧 + 第一次换页
  });
});

/* ══════════════ ⑤ 三重一致：pickPage / shouldRetry / 面板 ══════════════ */

describe('binding helper 与面板对「何时重试」的判断一致', () => {
  it('godSheetShouldRetryCover 为真 ⇔ godSheetPickPage 让 retry +1 ⇔ 面板 key 真的变', async () => {
    const cases: Array<{ index: number; loading: boolean; hasBitmap: boolean; current: number }> = [
      { index: 0, loading: false, hasBitmap: false, current: 0 },
      { index: 0, loading: false, hasBitmap: true, current: 0 },
      { index: 0, loading: true, hasBitmap: false, current: 0 },
      { index: 1, loading: false, hasBitmap: false, current: 0 },
    ];
    for (const item of cases) {
      const fx = await mountSheet({
        loadingCover: item.loading,
        previewUrl: item.hasBitmap ? 'blob:god-preview' : null,
      });
      // 先把当前来源挪到 item.index（0 就是初值，不用点）
      if (item.index !== 0) await tap(thumb(fx.host, item.index));
      const before = domKey(fx.host);
      const args = {
        currentSource: { kind: 'comicPage' as const, pageIndex: item.index, pageId: '' },
        pageIndex: item.index,
        loading: item.loading,
        hasBitmap: item.hasBitmap,
        coverRetry: retryOf(before),
      };
      const should = godSheetShouldRetryCover(args);
      const predicted = godSheetPickPage(args);
      await tap(thumb(fx.host, item.index));
      const after = domKey(fx.host);
      expect(after).toBe(expectedKey(`page|${item.index}|`, predicted.retry, fx.req));
      expect(retryOf(after)).toBe(predicted.retry);
      if (should) {
        expect(predicted.retry).toBe(retryOf(before) + 1);
        expect(after).not.toBe(before);
      } else {
        expect(predicted.retry).toBe(retryOf(before));
        expect(after).toBe(before);
      }
    }
  });
});

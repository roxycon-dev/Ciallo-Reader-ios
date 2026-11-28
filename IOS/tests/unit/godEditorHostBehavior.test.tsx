/**
 * godEditorHostBehavior.test.tsx —— A 项：编辑窗的默认选中页、保存路径与校验、
 * 评分/裁剪的持久化与重载、未保存退出的行为。
 *
 * 逐条对着 Kotlin（全部经 `tests/helpers/androidReference()` 读取）：
 *
 *   | # | 问题 | Kotlin 锚点 |
 *   |---|---|---|
 *   | A1 | 打开既有神回时默认选中哪一页 | `GodMomentSheet.kt:261-263` `(existing?.source ?: ComicPage(request.initialPageIndex.coerceAtLeast(0))).toTag()`；页缩略图初始定位 `:760` `initialIndex = (selected.takeIf { it >= 0 } ?: initialPage).coerceIn(0, (pages.size - 1).coerceAtLeast(0))`；`GodReaderBinding.kt:45` `initialPageIndex = (existing.source as? ComicPage)?.pageIndex ?: 0` |
 *   | A2 | 保存门 | `GodMomentSheet.kt:359` `if (saving || loadingCover || sourceBitmap == null) return`；按钮 `:1178` `enabled = enabled && coverReady`，`coverReady = !loadingCover && sourceBitmap != null`（`:568`） |
 *   | A3 | 保存路径 | `:362-367` applyCrop → `composeAndSave`（900×1200）→ **合成失败退回** `existing?.coverPath`；`:369-386` 组装实体（`coverSource = toTag()` / `cropParams = toTag()`）；`:387` 落库；`:379-390` burst → 620ms → `onSaved` |
 *   | A4 | 空摘录 / 越界页 / 裁剪矩形 | `:312` `NovelExcerpt -> null`（无位图 ⇒ 保存被门住）；`:303-307` `pages.getOrNull(s.pageIndex) ?: pages.firstOrNull()`（页号越界回退首页）；`GodMomentModels.kt:141-162` `CropParams.parse` 的 `coerceIn(0,1)` + `normalized()`（左右/上下颠倒或退化 → 归正 + 0.02 最小边） |
 *   | A5 | 评分/裁剪的持久化与重载 | 实体列 `:382-383`；重开时 `:274-276` `(existing?.rating ?: 5f).coerceIn(MIN, MAX)`、`:270` `(existing?.crop ?: CropParams.DEFAULT).toTag()` |
 *   | A6 | 未保存退出 | `:346-355` `dirty` 全量判定；`:406-408` 遮罩点击 `if (dirty) confirmClose = true else dismissPaper()`；`:573` 取消按钮同一条；`:589-594` 放弃确认对话框 |
 *
 * 端口侧真实组件：`GodEditorPage`（独立编辑路由宿主）、`GodMomentSheet`（表单）、
 * `@core/god/godMoments.saveGodMomentPersisted`（落库）、`@core/god/godTypes`（序列化）。
 */
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPlatform, resetPlatformCache } from '@platform/index';
import { GodMomentRepository } from '@core/god/godMomentRepository';
import {
  attachGodMomentRepository,
  getGodMomentsSnapshot,
  hydrateGodMomentsFromDb,
  peekGodEditTarget,
  resetGodMoments,
  saveGodMomentPersisted,
  setGodEditTarget,
} from '@core/god/godMoments';
import {
  DEFAULT_CROP_PARAMS,
  coverSourceToTag,
  cropParamsToTag,
  parseCoverSource,
  parseCropParams,
  type GodMoment,
} from '@core/god/godTypes';
import {
  createGodMomentRequest,
  godBindingOpenEdit,
  godSheetInitialCoverTag,
  type GodPageRef,
} from '@core/god/godReaderBinding';
import { GodMomentSheet } from '@ui/components/god/GodMomentSheet';
import { GodEditorPage } from '@ui/pages/GodEditorPage';
import { bootstrapLibrary, resetLibraryBootstrapForTest, useAppStore } from '@ui/state/appStore';

import { androidReference } from '../helpers/androidReference';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const KT_SHEET = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentSheet.kt'),
  'utf8',
);
const KT_BINDING = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodReaderBinding.kt'),
  'utf8',
);
const KT_MODELS = readFileSync(
  androidReference('app/src/main/java/com/example/god/GodMomentModels.kt'),
  'utf8',
);
const KT_MAIN = readFileSync(androidReference('app/src/main/java/com/example/MainActivity.kt'), 'utf8');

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
  await settle();
  return host;
}

async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 10);
      });
    });
  }
}

function pages(count: number): GodPageRef[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `page-${index}`,
    source: `file:///comic/page-${index}.png`,
    remote: false,
  }));
}

function request(pageCount: number, initialPageIndex = 0) {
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

function moment(overrides: Partial<GodMoment> = {}): GodMoment {
  return {
    id: 1,
    contentType: 'comic',
    bookId: 'book-1',
    chapterId: 'chapter-1',
    bookTitle: '合成之书',
    chapterTitle: '第 1 话',
    chapterNumber: 1,
    title: '',
    titleIsCustom: false,
    rating: 3.5,
    note: '原来的随笔',
    coverPath: null,
    coverSource: 'page|2|',
    cropParams: cropParamsToTag(DEFAULT_CROP_PARAMS),
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

/** 缩略图里「被选中」的那一页的 aria-label（`第N页封面`）。 */
function pressedThumbLabels(host: HTMLElement): string[] {
  return Array.from(host.querySelectorAll('[aria-pressed="true"]')).map(
    (node) => node.getAttribute('aria-label') ?? '',
  );
}

async function row(): Promise<GodMoment | null> {
  return new GodMomentRepository(getPlatform().db).readChapter('book-1', 'chapter-1');
}

beforeEach(async () => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  // 解码端口在本用例里走不通（jsdom 没有 canvas，相册/页位图也不该去联网）：
  // 只有「已合成封面」（`resolveGodCoverUrl`，走 FS + object URL）可用 —— 这正是
  // Kotlin 从排行榜独立编辑（`pages = emptyList()`）时的那条退化路径（GodMomentSheet.kt L296-308）。
  vi.stubGlobal('fetch', async (input: string) => {
    const url = String(input);
    if (url.startsWith('blob:') || url.startsWith('data:')) throw new Error('decode unavailable');
    return new Response('', { status: 200 });
  });
  vi.stubGlobal('matchMedia', mediaQueryStub);
  resetPlatformCache();
  resetLibraryBootstrapForTest();
  await bootstrapLibrary();
  resetGodMoments();
  attachGodMomentRepository(new GodMomentRepository(getPlatform().db));
  setGodEditTarget(null);
  useAppStore.setState({
    route: 'godEditor',
    routeHistory: ['godRanking'],
    activeTab: 'stats',
    libraryReady: true,
  });
});

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  attachGodMomentRepository(null);
  resetGodMoments();
  setGodEditTarget(null);
  resetLibraryBootstrapForTest();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  resetPlatformCache();
  document.body.innerHTML = '';
});

/* ══════════════ A1：默认选中页 ══════════════ */

describe('A1：编辑既有神回时默认选中它自己的封面页', () => {
  it('Kotlin 原文：existing.source 优先，否则 request.initialPageIndex（钳到 ≥0）', () => {
    expect(KT_SHEET).toContain(
      '(existing?.source ?: CoverSource.ComicPage(request.initialPageIndex.coerceAtLeast(0))).toTag(),',
    );
    expect(KT_SHEET).toContain(
      'val initialIndex = (selected.takeIf { it >= 0 } ?: initialPage).coerceIn(0, (pages.size - 1).coerceAtLeast(0))',
    );
    expect(KT_BINDING).toContain(
      'initialPageIndex = (existing.source as? CoverSource.ComicPage)?.pageIndex ?: 0,',
    );
  });

  it('纯函数：既有来源优先 / 新建取 initialPageIndex / 负数钳到 0', () => {
    const existing = moment({ coverSource: 'page|4|' });
    expect(godSheetInitialCoverTag(existing, request(8, 1), coverSourceToTag)).toBe('page|4|');
    expect(godSheetInitialCoverTag(null, request(8, 1), coverSourceToTag)).toBe('page|1|');
    expect(godSheetInitialCoverTag(null, request(8, -3), coverSourceToTag)).toBe('page|0|');
    // 相册来源：openEdit 的 initialPageIndex 回 0（Kotlin `as? ComicPage` 不匹配）
    const album = moment({ coverSource: 'album|data:image/png;base64,AAA' });
    expect(godBindingOpenEdit(album, [], parseCoverSource).initialPageIndex).toBe(0);
    expect(godBindingOpenEdit(existing, [], parseCoverSource).initialPageIndex).toBe(4);
  });

  it('真实表单：既有神回的第 3 页缩略图被选中（不是第 1 页，也不是 initialPageIndex）', async () => {
    const host = await mount(
      <GodMomentSheet
        request={request(6, 0)}
        existing={moment({ coverSource: 'page|2|' })}
        previewUrl={null}
        loadingCover
        thumbUrls={new Map()}
        thumbFailed={new Set()}
        onPickAlbum={() => undefined}
        onSave={() => undefined}
        onDismiss={() => undefined}
      />,
    );
    expect(pressedThumbLabels(host)).toEqual(['第3页封面']);
  });

  it('真实表单：新建时选中 request.initialPageIndex 那一页', async () => {
    const host = await mount(
      <GodMomentSheet
        request={request(6, 3)}
        existing={null}
        previewUrl={null}
        loadingCover
        thumbUrls={new Map()}
        thumbFailed={new Set()}
        onPickAlbum={() => undefined}
        onSave={() => undefined}
        onDismiss={() => undefined}
      />,
    );
    expect(pressedThumbLabels(host)).toEqual(['第4页封面']);
  });

  it('页号越界（page|99|）：选中态落在任何缩略图上都不成立，但表单不崩', async () => {
    // Kotlin `:303-307` 解码会退回 `pages.firstOrNull()`，而选中判定 `index === selected`
    // 对越界页号恒为 false —— 表现是「有预览、无选中缩略图」，不是崩溃。
    expect(KT_SHEET).toMatch(
      /val ref = request\.pages\.getOrNull\(s\.pageIndex\)\s*\n\s*\?: request\.pages\.firstOrNull\(\)/,
    );
    expect(parseCoverSource('page|99|')).toEqual({ kind: 'comicPage', pageIndex: 99, pageId: '' });
    const host = await mount(
      <GodMomentSheet
        request={request(6, 0)}
        existing={moment({ coverSource: 'page|99|' })}
        previewUrl={null}
        loadingCover
        thumbUrls={new Map()}
        thumbFailed={new Set()}
        onPickAlbum={() => undefined}
        onSave={() => undefined}
        onDismiss={() => undefined}
      />,
    );
    expect(pressedThumbLabels(host)).toEqual([]);
    // 滚动锚点被 `coerceIn(0, pages.size - 1)` 夹到最后一页 ⇒ 窗口是第 4~6 页这三张
    // （Kotlin L760 `initialIndex` + LazyRow 的窗口化）。
    expect(host.querySelectorAll('.god-thumb')).toHaveLength(3);
    const labels = Array.from(host.querySelectorAll('.god-thumb')).map((node) =>
      node.getAttribute('aria-label'),
    );
    expect(labels).toEqual(['第4页封面', '第5页封面', '第6页封面']);
  });
});

/* ══════════════ A2 / A4：保存门与校验 ══════════════ */

describe('A2/A4：保存门（saving / loadingCover / sourceBitmap == null）', () => {
  it('Kotlin 原文的三门与按钮门', () => {
    expect(KT_SHEET).toContain('if (saving || loadingCover || sourceBitmap == null) return');
    expect(KT_SHEET).toContain('coverReady = !loadingCover && sourceBitmap != null,');
    expect(KT_SHEET).toContain('enabled = enabled && coverReady,');
  });

  it('封面未就绪时保存按钮 disabled，点击不触发 onSave', async () => {
    const onSave = vi.fn();
    const host = await mount(
      <GodMomentSheet
        request={request(3, 0)}
        existing={null}
        previewUrl={null}
        loadingCover={false}
        thumbUrls={new Map()}
        thumbFailed={new Set()}
        onPickAlbum={() => undefined}
        onSave={onSave}
        onDismiss={() => undefined}
      />,
    );
    const save = host.querySelector<HTMLButtonElement>('.god-shine');
    expect(save).not.toBeNull();
    expect(save?.disabled).toBe(true);
    await act(async () => {
      save?.click();
    });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('小说摘录来源没有位图（Kotlin `NovelExcerpt -> null`）⇒ 同样被门住', async () => {
    expect(KT_SHEET).toContain('is CoverSource.NovelExcerpt -> null');
    const onSave = vi.fn();
    const host = await mount(
      <GodMomentSheet
        request={request(3, 0)}
        existing={moment({ coverSource: 'novel|chapter-1|0|10' })}
        previewUrl={null}
        loadingCover={false}
        thumbUrls={new Map()}
        thumbFailed={new Set()}
        onPickAlbum={() => undefined}
        onSave={onSave}
        onDismiss={() => undefined}
      />,
    );
    expect(host.querySelector<HTMLButtonElement>('.god-shine')?.disabled).toBe(true);
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.god-shine')?.click();
    });
    expect(onSave).not.toHaveBeenCalled();
  });

  it('封面就绪时保存按钮可用；保存中按钮 disabled，再点无效（`enabled = !saving`）', async () => {
    const onSave = vi.fn<(payload: Record<string, unknown>) => Promise<void>>(
      () => new Promise<void>(() => undefined),
    );
    const host = await mount(
      <GodMomentSheet
        request={request(3, 0)}
        existing={null}
        previewUrl="blob:god-preview"
        loadingCover={false}
        thumbUrls={new Map()}
        thumbFailed={new Set()}
        onPickAlbum={() => undefined}
        onSave={onSave}
        onDismiss={() => undefined}
      />,
    );
    const save = host.querySelector<HTMLButtonElement>('.god-shine');
    expect(save?.disabled).toBe(false);
    await act(async () => {
      save?.click();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    // Kotlin L359 `if (saving || …) return`：saving 期间再点是空操作
    expect(host.querySelector<HTMLButtonElement>('.god-shine')?.disabled).toBe(true);
    await act(async () => {
      host.querySelector<HTMLButtonElement>('.god-shine')?.click();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    // 提交的负载里带的是当前表单值（Kotlin L382-383 的 toTag() 序列化）
    const payload = onSave.mock.calls[0]?.[0] as Record<string, unknown>;    expect(payload['coverSourceTag']).toBe('page|0|');
    expect(payload['crop']).toEqual(DEFAULT_CROP_PARAMS);
    expect(payload['rating']).toBe(5);
  });

  it('裁剪矩形非法（左右/上下颠倒）在解析时归正 + 最小边 0.02', () => {
    expect(KT_MODELS).toContain('cropR = maxOf(l, r).coerceAtLeast(minOf(l, r) + 0.02f).coerceAtMost(1f),');
    expect(KT_MODELS).toContain('cropB = maxOf(t, b).coerceAtLeast(minOf(t, b) + 0.02f).coerceAtMost(1f),');
    // 颠倒
    const inverted = parseCropParams('1,0,0,0,0.8,0.9,0.2,0.1');
    expect(inverted.cropL).toBe(0.2);
    expect(inverted.cropR).toBe(0.8);
    expect(inverted.cropT).toBe(0.1);
    expect(inverted.cropB).toBe(0.9);
    // 退化（l === r）→ 撑到 0.02
    const degenerate = parseCropParams('1,0,0,0,0.5,0.5,0.5,0.5');
    expect(degenerate.cropR - degenerate.cropL).toBeCloseTo(0.02, 6);
    expect(degenerate.cropB - degenerate.cropT).toBeCloseTo(0.02, 6);
    // 越界值钳到 [0, 1]
    const clamped = parseCropParams('1,0,0,0,-1,-1,7,7');
    expect(clamped.cropL).toBe(0);
    expect(clamped.cropT).toBe(0);
    expect(clamped.cropR).toBe(1);
    expect(clamped.cropB).toBe(1);
  });
});

/* ══════════════ A3 / A5：保存路径与重载 ══════════════ */

describe('A3/A5：保存路径（合成失败退回旧封面）与评分/裁剪的重载', () => {
  it('Kotlin 原文：合成失败退回 `existing?.coverPath`，不放弃整次保存', () => {
    expect(KT_SHEET).toContain('val path = cropped?.let {');
    expect(KT_SHEET).toContain('GodCoverEngine.composeAndSave(context, request.bookId, request.chapterId, it)');
    expect(KT_SHEET).toContain('} ?: existing?.coverPath');
    // 评分的初值再钳一次到 [0.5, 5]
    expect(KT_SHEET).toContain('mutableFloatStateOf((existing?.rating ?: 5f).coerceIn(GOD_RATING_MIN, GOD_RATING_MAX))');
    // crop 以 tag 为唯一真值
    expect(KT_SHEET).toContain('mutableStateOf((existing?.crop ?: CropParams.DEFAULT).toTag())');
  });

  it('走真实宿主保存：评分/随笔落库，未改来源与裁剪 ⇒ 封面路径保持不变', async () => {
    // 先写一条带封面路径的既有神回（封面文件真实存在，`,这样既有封面可解析）
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const coverPath = `god_covers/${crypto.randomUUID()}.png`;
    await getPlatform().fs.writeFile(coverPath, png);
    await saveGodMomentPersisted({
      bookId: 'book-1',
      chapterId: 'chapter-1',
      bookTitle: '合成之书',
      chapterTitle: '第 1 话',
      chapterNumber: 1,
      rating: 3.5,
      note: '原来的随笔',
      coverPath,
      coverSource: 'page|2|',
      cropParams: cropParamsToTag(DEFAULT_CROP_PARAMS),
    });
    await hydrateGodMomentsFromDb();
    const before = await row();
    expect(before?.coverPath).toBe(coverPath);
    const targetId = before?.id ?? 0;
    setGodEditTarget(targetId);

    // 独立编辑路由宿主（`godEditor`）→ 表单
    const host = await mount(<GodEditorPage />);
    expect(peekGodEditTarget()).toBeNull(); // 靶标在惰性初始化里被消费

    // 编辑态：按钮文案是「保存」，评分是既有值
    const save = host.querySelector<HTMLButtonElement>('.god-shine');
    expect(save?.textContent).toContain('保存');
    const slider = host.querySelector('[role="slider"]');
    expect(slider?.getAttribute('aria-valuenow')).toBe('3.5');
    // 随笔回填
    const note = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="随笔"]');
    expect(note?.value).toBe('原来的随笔');

    // 改评分：键盘步进 0.5（无障碍等价路径）
    await act(async () => {
      slider?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(host.querySelector('[role="slider"]')?.getAttribute('aria-valuenow')).toBe('4');
    // 改随笔
    const noteAfter = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="随笔"]');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value',
      )?.set;
      setter?.call(noteAfter, '改过的随笔');
      noteAfter?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('.god-shine')?.click();
    });
    await settle(10);

    const after = await row();
    expect(after).not.toBeNull();
    expect(after?.rating).toBe(4);
    expect(after?.note).toBe('改过的随笔');
    // 来源与裁剪都没改 ⇒ 不重合成、不写新文件，旧封面原样保留
    expect(after?.coverPath).toBe(coverPath);
    expect(after?.coverSource).toBe('page|2|');
    expect(after?.cropParams).toBe(cropParamsToTag(DEFAULT_CROP_PARAMS));
    // 内存快照同步（排行榜立刻能看到新评分）
    expect(getGodMomentsSnapshot()[0]?.rating).toBe(4);
  });

  it('保存成功后编辑态**不**弹 Toast（Kotlin 编辑窗自身不提示；主路由 onSaved = { }）', async () => {
    // MainActivity：阅读器宿主播「已加入神回排行榜 ✦」（:1534 / :1987），
    // 独立编辑路由 `onSaved = { }`（:1393）—— 保存成功是静默的。
    expect(KT_MAIN).toContain('com.example.god.GodMomentEditHost(binding = binding, onSaved = { })');
    expect(KT_MAIN).toContain('"已加入神回排行榜 ✦"');
    // Kotlin 编辑窗里没有「已保存」这句文案
    expect(KT_SHEET).not.toContain('已保存');
  });

  it('重开编辑时读回上次保存的评分与裁剪参数（cropParams 字节由 toTag 决定）', async () => {
    const crop = { ...DEFAULT_CROP_PARAMS, cropL: 0.1, cropT: 0.2, cropR: 0.9, cropB: 0.95 };
    await saveGodMomentPersisted({
      bookId: 'book-1',
      chapterId: 'chapter-1',
      bookTitle: '合成之书',
      chapterNumber: 1,
      rating: 2.5,
      note: 'x',
      coverSource: 'page|1|',
      cropParams: cropParamsToTag(crop),
    });
    await hydrateGodMomentsFromDb();
    const reloaded = await row();
    expect(reloaded?.rating).toBe(2.5);
    expect(reloaded?.cropParams).toBe(cropParamsToTag(crop));
    const parsed = parseCropParams(reloaded?.cropParams ?? '');
    expect(parsed.cropL).toBe(0.1);
    expect(parsed.cropR).toBe(0.9);

    setGodEditTarget(reloaded?.id ?? 0);
    const host = await mount(<GodEditorPage />);
    expect(host.querySelector('[role="slider"]')?.getAttribute('aria-valuenow')).toBe('2.5');
  });
});

/* ══════════════ A6：未保存退出 ══════════════ */

describe('A6：未保存退出走二次确认，未改动则直接关', () => {
  it('Kotlin 原文：dirty 判定 + 遮罩/取消两条入口 + 放弃对话框', () => {
    expect(KT_SHEET).toContain('val dirty = remember(editing, rating, titleCustom, titleText, note, coverSource, crop) {');
    expect(KT_SHEET).toContain('if (dirty) confirmClose = true else dismissPaper()');
    expect(KT_SHEET).toContain('onCancel = { if (dirty) confirmClose = true else dismissPaper() },');
    expect(KT_SHEET).toContain('title = { Text(tr("放弃这次编辑？")) }');
    expect(KT_SHEET).toContain('text = { Text(tr("已经改过的内容不会保存。"), fontSize = 14.sp) }');
    expect(KT_SHEET).toContain('dismissButton = { PullOutTextButton(onClick = onKeep) { Text(tr("继续编辑")) } }');
  });

  it('未改动 → 点遮罩直接关闭，不弹确认；数据不变', async () => {
    await saveGodMomentPersisted({
      bookId: 'book-1',
      chapterId: 'chapter-1',
      bookTitle: '合成之书',
      chapterNumber: 1,
      rating: 4,
      note: '原文',
      coverSource: 'page|2|',
      cropParams: cropParamsToTag(DEFAULT_CROP_PARAMS),
    });
    await hydrateGodMomentsFromDb();
    const target = await row();
    setGodEditTarget(target?.id ?? 0);

    const host = await mount(<GodEditorPage />);
    expect(host.querySelector('.god-sheet')?.getAttribute('data-dirty')).toBe('0');

    await act(async () => {
      (host.querySelector('.god-sheet__scrim') as HTMLElement | null)?.click();
    });
    await settle();
    expect(host.querySelector('.god-dialog')).toBeNull();
    // 关闭回到排行榜（`goBack('godRanking')`）
    expect(useAppStore.getState().route).toBe('godRanking');
    expect((await row())?.rating).toBe(4);
  });

  it('改过评分 → 点遮罩弹「放弃这次编辑？」，点「继续编辑」留在窗口', async () => {
    await saveGodMomentPersisted({
      bookId: 'book-1',
      chapterId: 'chapter-1',
      bookTitle: '合成之书',
      chapterNumber: 1,
      rating: 4,
      note: '原文',
      coverSource: 'page|2|',
      cropParams: cropParamsToTag(DEFAULT_CROP_PARAMS),
    });
    await hydrateGodMomentsFromDb();
    setGodEditTarget((await row())?.id ?? 0);

    const host = await mount(<GodEditorPage />);
    const slider = host.querySelector('[role="slider"]');
    await act(async () => {
      slider?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(host.querySelector('.god-sheet')?.getAttribute('data-dirty')).toBe('1');

    await act(async () => {
      (host.querySelector('.god-sheet__scrim') as HTMLElement | null)?.click();
    });
    const dialog = host.querySelector('.god-dialog');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('放弃这次编辑？');
    expect(dialog?.textContent).toContain('已经改过的内容不会保存。');

    const keep = Array.from(dialog?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent === '继续编辑',
    );
    expect(keep).toBeDefined();
    await act(async () => {
      keep?.click();
    });
    expect(host.querySelector('.god-dialog')).toBeNull();
    // 仍在编辑窗，且仍 dirty
    expect(host.querySelector('.god-sheet')).not.toBeNull();
    expect(host.querySelector('.god-sheet')?.getAttribute('data-dirty')).toBe('1');
  });

  it('点「放弃」→ 关闭且**不**写库（评分保持原值）', async () => {
    await saveGodMomentPersisted({
      bookId: 'book-1',
      chapterId: 'chapter-1',
      bookTitle: '合成之书',
      chapterNumber: 1,
      rating: 4,
      note: '原文',
      coverSource: 'page|2|',
      cropParams: cropParamsToTag(DEFAULT_CROP_PARAMS),
    });
    await hydrateGodMomentsFromDb();
    setGodEditTarget((await row())?.id ?? 0);

    const host = await mount(<GodEditorPage />);
    await act(async () => {
      host
        .querySelector('[role="slider"]')
        ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    await act(async () => {
      (host.querySelector('.god-sheet__scrim') as HTMLElement | null)?.click();
    });
    const discard = Array.from(host.querySelectorAll('.god-dialog button')).find(
      (button) => button.textContent === '放弃',
    );
    expect(discard).toBeDefined();
    await act(async () => {
      (discard as HTMLElement | undefined)?.click();
    });
    await settle();

    expect(useAppStore.getState().route).toBe('godRanking');
    const after = await row();
    expect(after?.rating).toBe(4);
    expect(after?.note).toBe('原文');
  });

  it('靶标已被取走（再进一次）⇒ 直接退回排行榜，不渲染表单', async () => {
    // `GodEditorPage` 的 `peekGodEditTarget` 在惰性初始化里读，取走即 null。
    setGodEditTarget(null);
    const host = await mount(<GodEditorPage />);
    await settle();
    expect(host.querySelector('.god-sheet')).toBeNull();
    expect(useAppStore.getState().route).toBe('godRanking');
  });
});

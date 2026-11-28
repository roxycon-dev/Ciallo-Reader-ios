// @vitest-environment jsdom
/**
 * 书架拖拽落点的**分支结构** —— 真实 `HomePage` 上的 长按 → 拿起 → 拖动 → 松手。
 *
 * 为什么必须挂真的页面
 * --------------------
 * 这一轮修的是「松手之后 phase 走到哪」：
 *
 *   ShelfSelectionHost.kt L739–801 的 `DropSink.onDrop` 是**五支** `when`，
 *   而移植版把它压成了「命中 / 没命中」两档：
 *
 *     phase: hoverTarget === null ? 'SELECTING' : 'BROWSE'
 *
 *   于是 ② 落到 ♡、④b 落到**当前所处的分类** 这两支都被错判成"退出多选"。
 *   ④b 尤其隐蔽：书弹回来了（业务层判定「放进当前分类 = 没动」），多选却退掉了，
 *   用户的选中白费 —— `ShelfSelectionState.ts` L114–136 那段 KDoc 点名的就是这个事故。
 *
 * 静态断言（在源码里找字符串）挡不住这种回归：两档三元的**形状**一模一样。
 * 必须真的按下、等长按、移动、抬手，再看 `phase` 到底停在哪。
 *
 * 三条用例（任务要求的 a / b / c）
 * ------------------------------
 *   (a) 拖到**另一个**分类  → 归入该分类 + `exitSelection()`（phase → BROWSE）
 *   (b) 拖到**当前**分类    → 该胶囊**没有注册**成落点 ⇒ 等价于「落在非放置区」：
 *                             保持 SELECTING + 回弹，一行业务都不执行
 *   (c) 拖到空白处          → 保持 SELECTING + 回弹（flyingHome 藏起真实卡片）
 *
 * Kotlin 侧一律经 `tests/helpers/androidReference()` 读**原文**，不手抄。
 *
 * jsdom 的两处缺口（就地补，不改产品代码）
 * ---------------------------------------
 *  · `getBoundingClientRect()` 恒为 0 —— 而 `pickDropTarget` 要求落点「完整可见」
 *    （`r.top >= hostTop && r.bottom <= hostBottom`）。所以按元素**钉**几何：
 *    分类胶囊各给一块互不重叠的矩形，网格卡给一块，放置坞的两颗芯片故意放到宿主
 *    可见带之外（否则它们会成为 `(0,0)` 处的绝对命中区，抢走分类的落点）。
 *  · `setPointerCapture` 不存在 —— 产品代码已用 `typeof` 守卫，无需补桩。
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import {
  DROP_TARGET_FAVORITE,
  DROP_TARGET_NEW,
  LONG_PRESS_MS,
  PICK_UP_MS,
  beginDrag,
  createShelfSelection,
  dropBranchOf,
  dropExitsSelection,
  dropTargetOfCategory,
  dropTargetOfFavoriteCategory,
  endDrag,
  enterSelection,
  exitSelection,
  type ShelfSelectionState,
} from '@core/home/homeViewModel';
import { categoryDropTargetId } from '@ui/components/shelf/ShelfSelectionState';
import { DEFAULT_CATEGORY } from '@core/library/bookTypes';
import { SettingsRepository } from '@core/settings/settingsRepository';
import { getPlatform } from '@platform/index';
import { bootstrapLibrary, getBookRepository, useAppStore } from '@ui/state/appStore';
import { HomePage } from '@ui/pages/HomePage';
import { androidReference } from '../helpers/androidReference';

/* ══════════════════════════════════════════════════════════════════════
 * Kotlin 权威源（原文，不手抄）
 * ══════════════════════════════════════════════════════════════════════ */

const KT_DIR = 'app/src/main/java/com/example/ui/shelf';
const HOST_KT = readFileSync(androidReference(`${KT_DIR}/ShelfSelectionHost.kt`), 'utf8');
const MULTI_KT = readFileSync(androidReference(`${KT_DIR}/ShelfMultiSelect.kt`), 'utf8');

/** `fun endDrag()` 的函数体（Kotlin 原文），供「它不会 exitSelection」的断言用。 */
function kotlinEndDragBody(): string {
  const start = MULTI_KT.indexOf('fun endDrag(): Pair<String?, List<String>> {');
  if (start < 0) throw new Error('ShelfMultiSelect.kt 里找不到 endDrag');
  const end = MULTI_KT.indexOf('\n    }', start);
  if (end < 0) throw new Error('endDrag 函数体没有闭合');
  return MULTI_KT.slice(start, end);
}

/* ══════════════════════════════════════════════════════════════════════
 * 第 1 部分：`endDrag` 的分支表（纯函数，Kotlin `when` 逐支对照）
 * ══════════════════════════════════════════════════════════════════════ */

const CURRENT = DEFAULT_CATEGORY;

function dragging(keys: readonly string[]): ShelfSelectionState {
  const selected = enterSelection(createShelfSelection(), keys[0] as string, 0);
  const withAll: ShelfSelectionState =
    keys.length > 1 ? { ...selected, selected: [...keys] } : selected;
  return beginDrag(withAll, keys[0] as string);
}

describe('Kotlin 权威：DropSink.onDrop 的五支 when（ShelfSelectionHost.kt L739–801）', () => {
  it('① 非放置区 / ② ♡ / ③ ＋新建 / ④ 分类（含当前分类）/ ⑤ 收藏分类 全部在位', () => {
    // ① target == null → 回弹（保持选中）
    expect(HOST_KT).toContain('// ① 落在非放置区：弹回原位（保持选中）');
    expect(HOST_KT).toContain('target == null -> {');
    // ② ♡ → 飞回 + 心形，保持选中
    expect(HOST_KT).toContain('// ② 落到 ♡：飞回原位 + 心形徽章');
    expect(HOST_KT).toContain('target == DROP_TARGET_FAVORITE -> {');
    // ③ ＋新建 → exitSelection + 弹命名 Sheet
    expect(HOST_KT).toContain('// ③ 落到「＋新建分类」：吸入 chip，随后弹命名 Sheet');
    expect(HOST_KT).toContain('target == DROP_TARGET_NEW -> {');
    // ④ 分类：当前分类走回弹，其余走 exitSelection
    expect(HOST_KT).toContain('// ④ 落到某个分类');
    expect(HOST_KT).toContain('target.startsWith("drop::cat::") -> {');
    expect(HOST_KT).toContain('if (name != currentCategory) {');
    expect(HOST_KT).toContain('// 当前分类自身 = 无效落点：也要优雅回弹，不能"啪"地消失');
    // ⑤ 收藏分类 → exitSelection
    expect(HOST_KT).toContain('// ⑤ 落到「我喜欢的」的某个分类：加入收藏并归入该分类');
    expect(HOST_KT).toContain('target.startsWith(DROP_PREFIX_FAV_CATEGORY) -> {');
  });

  it('Kotlin 的 endDrag 本身从不把 phase 改成 BROWSE，也从不 exitSelection', () => {
    const body = kotlinEndDragBody();
    // 只把 DRAGGING 收回 SELECTING（L444）
    expect(body).toContain('phase = ShelfPhase.SELECTING');
    expect(body).not.toContain('ShelfPhase.BROWSE');
    expect(body).not.toContain('exitSelection');
    // 交出 (target, items) 之后清掉 hover / lastHover / pointer，与 TS 侧一致
    expect(body).toContain('hoverTarget = null');
    expect(body).toContain('lastHoverId = null');
    expect(body).toContain('pointer = Offset.Unspecified');
    expect(MULTI_KT).toContain('fun exitSelection() {');
    expect(MULTI_KT).toContain('phase = ShelfPhase.BROWSE');
  });
});

describe('dropBranchOf：落点 id 到 Kotlin 分支（改前只有 2 档，改后 6 档）', () => {
  it('① 空白 / 未知 id → outside（未知 id 宁可多留一次选中）', () => {
    expect(dropBranchOf(null)).toBe('outside');
    expect(dropBranchOf('drop::unknown')).toBe('outside');
    expect(dropBranchOf('')).toBe('outside');
  });

  it('② ♡ / ③ ＋新建', () => {
    expect(dropBranchOf(DROP_TARGET_FAVORITE)).toBe('favorite');
    expect(dropBranchOf(DROP_TARGET_NEW)).toBe('newCategory');
  });

  it('④a 其它分类 vs ④b 当前分类（同一前缀，只有名字相同时才降级）', () => {
    expect(dropBranchOf(dropTargetOfCategory('悬疑'), CURRENT)).toBe('category');
    expect(dropBranchOf(dropTargetOfCategory(CURRENT), CURRENT)).toBe('currentCategory');
    // 严格相等，不是 startsWith：'默认2' 不是当前分类
    expect(dropBranchOf(dropTargetOfCategory('默认2'), CURRENT)).toBe('category');
    // 不传 currentCategory = Kotlin 里 currentCategory 恒不等于落点名
    expect(dropBranchOf(dropTargetOfCategory(CURRENT))).toBe('category');
  });

  it('⑤ 收藏分类：不过滤当前分类（Kotlin L788–800 不比较 favoriteCategory）', () => {
    expect(dropBranchOf(dropTargetOfFavoriteCategory('热血'), CURRENT)).toBe('favoriteCategory');
    expect(dropBranchOf(dropTargetOfFavoriteCategory(CURRENT), CURRENT)).toBe('favoriteCategory');
  });

  it('只有 ③④a⑤ 退出多选', () => {
    expect(dropExitsSelection('newCategory')).toBe(true);
    expect(dropExitsSelection('category')).toBe(true);
    expect(dropExitsSelection('favoriteCategory')).toBe(true);
    expect(dropExitsSelection('outside')).toBe(false);
    expect(dropExitsSelection('favorite')).toBe(false);
    expect(dropExitsSelection('currentCategory')).toBe(false);
  });
});

describe('endDrag 分支表（before → after）', () => {
  interface Row {
    readonly name: string;
    readonly target: string | null;
    /** 改前：两档三元 `hoverTarget === null ? SELECTING : BROWSE` 的结果 */
    readonly before: string;
    /** 改后：Kotlin `when` 的结果 */
    readonly after: string;
  }

  const table: ReadonlyArray<Row> = [
    { name: '① 非放置区', target: null, before: 'SELECTING', after: 'SELECTING' },
    {
      name: '② ♡ 我喜欢的',
      target: DROP_TARGET_FAVORITE,
      before: 'BROWSE',
      after: 'SELECTING',
    },
    { name: '③ ＋新建分类', target: DROP_TARGET_NEW, before: 'BROWSE', after: 'BROWSE' },
    {
      name: '④a 其它分类',
      target: dropTargetOfCategory('悬疑'),
      before: 'BROWSE',
      after: 'BROWSE',
    },
    {
      name: '④b 当前分类',
      target: dropTargetOfCategory(CURRENT),
      before: 'BROWSE',
      after: 'SELECTING',
    },
    {
      name: '⑤ 收藏分类',
      target: dropTargetOfFavoriteCategory('热血'),
      before: 'BROWSE',
      after: 'BROWSE',
    },
  ];

  for (const row of table) {
    it(`${row.name}：${row.before} → ${row.after}`, () => {
      const before = dragging(['1', '2']);
      expect(before.phase).toBe('DRAGGING');

      const after = endDrag(before, row.target, CURRENT);
      expect(after.phase).toBe(row.after);
      // `dragging` 无论如何都要清空（Kotlin `dragging = emptyList()`）
      expect(after.dragging).toEqual([]);
      expect(after.pointer).toBeNull();
      expect(after.lastHoverId).toBeNull();

      if (row.after === 'BROWSE') {
        // ③④a⑤：条目已经离开当前列表 ⇒ 名单 / 板块 / 归位飞行一起清掉
        expect(after.selected).toEqual([]);
        expect(after.scope).toBeNull();
        expect(after.flyingHome).toEqual([]);
      } else {
        // ①②④b：书没动（或只是飞回去）⇒ 选中保留 + 真实卡片藏进 flyingHome
        // ⚠️ 顺序无意义：`beginDrag` 把被长按的那本提到最前（`dragging = [picked] + rest`），
        // 而 `selected` 变成 `rest + picked`。只比较集合内容。
        expect([...after.selected].sort()).toEqual(['1', '2']);
        expect(after.scope).toBe('BOOK');
        expect([...after.flyingHome].sort()).toEqual(['1', '2']);
      }
    });
  }

  it('改前的三元表达式会把 ②④b 判成 BROWSE（这就是被修掉的缺陷）', () => {
    const before = dragging(['1']);
    const regressed = table.filter(
      (row) => row.target !== null && row.before === 'BROWSE' && row.after === 'SELECTING',
    );
    // 恰好就是 ♡ 与当前分类这两支
    expect(regressed.map((row) => row.name)).toEqual(['② ♡ 我喜欢的', '④b 当前分类']);
    for (const row of regressed) {
      // 两档三元的等价写法：命中任何东西就 BROWSE
      const legacyPhase = row.target === null ? 'SELECTING' : 'BROWSE';
      expect(legacyPhase).toBe(row.before);
      expect(row.before).not.toBe(row.after);
      expect(endDrag(before, row.target, CURRENT).phase).toBe(row.after);
    }
  });

  it('不传 currentCategory = 无法排除当前分类（回落到 ④a）', () => {
    expect(dropBranchOf(dropTargetOfCategory(CURRENT))).toBe('category');
    expect(endDrag(dragging(['1']), dropTargetOfCategory(CURRENT)).phase).toBe('BROWSE');
  });

  it('与宿主 shelf/ShelfSelectionState 的落点注册规则对齐', () => {
    // 同一个判定：当前分类不注册 ⇒ 它永远不可能是 hoverTarget ⇒ endDrag 收 null
    expect(categoryDropTargetId(CURRENT, CURRENT)).toBeNull();
    expect(endDrag(dragging(['1']), null, CURRENT).phase).toBe('SELECTING');
    // exitSelection 的终态与 ④a 完全一致
    expect(endDrag(dragging(['1']), dropTargetOfCategory('悬疑'), CURRENT)).toEqual(exitSelection());
  });
});

/* ══════════════════════════════════════════════════════════════════════
 * 第 2 部分：真实 HomePage 上的 长按 → 拿起 → 拖动 → 松手
 * ══════════════════════════════════════════════════════════════════════ */

interface MatchMediaLike {
  readonly matches: boolean;
  readonly media: string;
  addEventListener?: (type: string, listener: (event: { matches: boolean }) => void) => void;
  removeEventListener?: (type: string, listener: (event: { matches: boolean }) => void) => void;
  addListener?: (listener: (event: { matches: boolean }) => void) => void;
  removeListener?: (listener: (event: { matches: boolean }) => void) => void;
  onchange: null;
  dispatchEvent: (event: Event) => boolean;
}

function installMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string): MatchMediaLike => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      dispatchEvent: () => false,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }),
  });
}

function domRect(left: number, top: number, right: number, bottom: number): DOMRect {
  return {
    left,
    top,
    right,
    bottom,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    toJSON: () => ({}),
  } as DOMRect;
}

/** 分类胶囊的矩形（互不重叠，且都完整落在宿主可见带内）。 */
const PILL_RECTS: ReadonlyArray<{ name: string; rect: DOMRect }> = [
  { name: DEFAULT_CATEGORY, rect: domRect(300, 100, 480, 160) },
  { name: '悬疑', rect: domRect(600, 100, 780, 160) },
];
/** 网格卡的矩形（只影响点击起飞的几何，不参与落点判定）。 */
const CARD_RECT = domRect(0, 300, 100, 460);
/**
 * 放置坞的两颗芯片：**故意放到宿主可见带之外**。
 * `pickDropTarget` 要求落点「完整可见」（top >= hostTop && bottom <= hostBottom），
 * 放进带内它们就会成为一块绝对命中区，把分类的落点抢走。
 */
const DOCK_RECT = domRect(0, 5000, 10, 5010);
/** 未登记元素：零矩形（任何点位都不会命中）。 */
const ZERO_RECT = domRect(0, 0, 0, 0);

function rectFor(element: Element): DOMRect {
  const classList = element.classList;
  if (classList.contains('hp-book-card')) return CARD_RECT;
  if (classList.contains('hp-drag-dock__chip')) return DOCK_RECT;
  if (classList.contains('hp-cat-pill-wrap')) {
    const text = (element.textContent ?? '').trim();
    for (const pill of PILL_RECTS) {
      if (text.startsWith(pill.name)) return pill.rect;
    }
    return ZERO_RECT;
  }
  return ZERO_RECT;
}

interface Mounted {
  readonly root: Root;
  readonly host: HTMLDivElement;
}

const mounted: Mounted[] = [];
let rectSpy: ReturnType<typeof vi.spyOn> | null = null;
const realFetch = globalThis.fetch;

const SHELF_TITLES = ['雪国', '古都'] as const;
const OTHER_CATEGORY = '悬疑';

beforeAll(async () => {
  // `bootstrapLibrary()` 从 `public/` 取只读书源资源；jsdom 的 fetch 不接受相对 URL。
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith('/')) throw new Error(`测试不联网：${url}`);
    return {
      status: 200,
      ok: true,
      url,
      headers: { forEach: () => undefined },
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Response;
  });
  installMatchMedia();
  await bootstrapLibrary();
});

afterAll(() => {
  vi.stubGlobal('fetch', realFetch);
});

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  installMatchMedia();
  rectSpy = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function getBoundingClientRect(this: Element): DOMRect {
      return rectFor(this);
    });

  const db = getPlatform().db;
  await db.execute('DELETE FROM books');
  await db.execute('DELETE FROM favorites');
  await db.execute('DELETE FROM favorite_categories');
  await db.execute('DELETE FROM chapters');
  await db.execute('DELETE FROM categories WHERE name = ?', [OTHER_CATEGORY]);

  const settings = new SettingsRepository(db);
  await settings.remove('favorites_use_3d_view');
  // 网格卡才是长按 / 多选的入口（3D 书架没有 `.hp-book-card`）
  await settings.setBoolean('shelf_uses_3d_view', false);

  await repoOrThrow().insertCategory(OTHER_CATEGORY, 0);
  await seedShelfBooks();
  useAppStore.setState({ shelfCategory: DEFAULT_CATEGORY });
});

afterEach(() => {
  for (const entry of mounted.splice(0)) {
    act(() => entry.root.unmount());
    entry.host.remove();
  }
  rectSpy?.mockRestore();
  rectSpy = null;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
});

function repoOrThrow(): NonNullable<ReturnType<typeof getBookRepository>> {
  const repo = getBookRepository();
  if (repo === null) throw new Error('BookRepository 未装配');
  return repo;
}

async function seedShelfBooks(): Promise<void> {
  const repo = repoOrThrow();
  for (const [index, title] of SHELF_TITLES.entries()) {
    await repo.insertBook({
      title,
      author: '川端康成',
      filePath: null,
      coverUri: null,
      category: DEFAULT_CATEGORY,
      currentChapterIndex: index,
      scrollOffset: 0,
      isFinished: 0,
      totalChapters: 40 + index,
      contentType: 'novel',
      addedTime: 1000 + index,
      lastReadTime: 1000 + index,
      sourceId: null,
      comicId: null,
    });
  }
}

/* ── 挂载 / 事件小工具 ─────────────────────────────────────────────── */

async function flush(rounds = 3): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
}

async function waitFor(host: HTMLElement, selector: string, timeoutMs = 4000): Promise<Element> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = host.querySelector(selector);
    if (found !== null) return found;
    if (Date.now() > deadline) throw new Error(`等待超时：${selector}`);
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 10);
      });
    });
  }
}

async function mountHome(): Promise<HTMLDivElement> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => {
    root.render(<HomePage />);
  });
  await flush();
  await waitFor(host, '.hp-grid .hp-book-card');
  await waitFor(host, `button[aria-label="分类 ${OTHER_CATEGORY}"]`);
  return host;
}

/** 假时钟下把微任务与 0ms 定时器跑完。 */
async function flushFake(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flushFake();
}

function pointerEvent(type: string, x: number, y: number): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: 1, configurable: true });
  Object.defineProperty(event, 'pointerType', { value: 'touch', configurable: true });
  return event;
}

function fireDown(element: Element, x: number, y: number): void {
  act(() => {
    element.dispatchEvent(pointerEvent('pointerdown', x, y));
  });
}

function fireMove(element: Element, x: number, y: number): void {
  act(() => {
    element.dispatchEvent(pointerEvent('pointermove', x, y));
  });
}

function fireUp(element: Element, x: number, y: number): void {
  act(() => {
    element.dispatchEvent(pointerEvent('pointerup', x, y));
  });
}

function cardTitles(host: HTMLElement): string[] {
  return [...host.querySelectorAll<HTMLElement>('.hp-grid .hp-book-card')].map((card) =>
    (card.querySelector('.hp-book-card__title')?.textContent ?? '').trim(),
  );
}

function findCard(host: HTMLElement, title: string): HTMLElement {
  const cards = [...host.querySelectorAll<HTMLElement>('.hp-grid .hp-book-card')];
  const hit = cards.find(
    (card) => (card.querySelector('.hp-book-card__title')?.textContent ?? '').trim() === title,
  );
  if (hit === undefined) {
    throw new Error(`找不到书卡：${title}；实际有：${cardTitles(host).join(' | ')}`);
  }
  return hit;
}

function findPill(host: HTMLElement, name: string): HTMLElement {
  const pills = [...host.querySelectorAll<HTMLElement>('.hp-cat-row button.shelf-pill')];
  const hit = pills.find((pill) => (pill.textContent ?? '').trim().startsWith(name));
  if (hit === undefined) {
    throw new Error(
      `找不到分类胶囊：${name}；实际有：${pills
        .map((pill) => (pill.textContent ?? '').trim())
        .join(' | ')}`,
    );
  }
  return hit;
}

/** 页面阶段（`data-shelf-phase` = 宿主 `state.phase` 的 DOM 出口）。 */
function phaseOf(host: HTMLElement): string | null {
  return host.querySelector('.home-page')?.getAttribute('data-shelf-phase') ?? null;
}

/** 浏览态长按 350ms → 多选态（派发在计时器到时的瞬间，不是 pointerup）。 */
async function longPressToSelection(card: HTMLElement): Promise<void> {
  fireDown(card, 40, 380);
  await advance(LONG_PRESS_MS + 40);
}

/** 多选态再长按同一本 250ms → 拿起（phase = DRAGGING）。 */
async function pressToPickUp(card: HTMLElement): Promise<void> {
  fireDown(card, 40, 380);
  await advance(PICK_UP_MS + 40);
}

/** 拖到某个点位（move / up 走一张未被拖走的卡：两者只吃坐标）。 */
async function dragTo(host: HTMLElement, x: number, y: number): Promise<void> {
  fireMove(findCard(host, SHELF_TITLES[1]), x, y);
  await flushFake(2);
}

describe('真实 HomePage：长按 → 拿起 → 拖动 → 松手的落点分支', () => {
  it('(a) 拖到另一个分类：归入该分类 + exitSelection（phase → BROWSE）', async () => {
    const host = await mountHome();
    const repo = repoOrThrow();

    vi.useFakeTimers();
    try {
      await longPressToSelection(findCard(host, SHELF_TITLES[0]));
      expect(phaseOf(host)).toBe('SELECTING');
      expect(host.querySelector('.hp-multiselect-topbar')).not.toBeNull();

      await pressToPickUp(findCard(host, SHELF_TITLES[0]));
      expect(phaseOf(host)).toBe('DRAGGING');

      // 悬停到「悬疑」→ `dropHighlight` 必须真的亮起来（= 落点被登记、被命中）
      await dragTo(host, 690, 130);
      expect(findPill(host, OTHER_CATEGORY).className).toContain('shelf-pill--drop');
      expect(findPill(host, CURRENT).className).not.toContain('shelf-pill--drop');

      // 松手 → ④a 分支：exitSelection + 派业务
      fireUp(findCard(host, SHELF_TITLES[1]), 690, 130);
      await flushFake(10);

      expect(phaseOf(host)).toBe('BROWSE');
      expect(host.querySelector('.hp-multiselect-topbar')).toBeNull();
      expect(host.querySelector('.hp-actionbar')).toBeNull();

      // 业务真的落库了：那本书被搬到了「悬疑」
      const rows = await repo.getAllBooksSync();
      const moved = rows.filter((row) => row.category === OTHER_CATEGORY).map((row) => row.title);
      expect(moved).toEqual([SHELF_TITLES[0]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('(b) 拖到当前分类：胶囊不注册，等价于落在非放置区，保持 SELECTING', async () => {
    const host = await mountHome();
    const repo = repoOrThrow();

    vi.useFakeTimers();
    try {
      await longPressToSelection(findCard(host, SHELF_TITLES[0]));
      expect(phaseOf(host)).toBe('SELECTING');
      await pressToPickUp(findCard(host, SHELF_TITLES[0]));
      expect(phaseOf(host)).toBe('DRAGGING');

      // 注册规则：当前分类的包裹层没有 `--drop` 修饰符（= Kotlin 的裸 `Modifier`）
      const currentPill = findPill(host, CURRENT);
      const wrap = currentPill.parentElement;
      expect(wrap).not.toBeNull();
      expect(wrap?.className).toContain('hp-cat-pill-wrap');
      expect(wrap?.className).not.toContain('hp-cat-pill-wrap--drop');
      // 对照：另一个分类的包裹层**有**修饰符
      expect(findPill(host, OTHER_CATEGORY).parentElement?.className).toContain(
        'hp-cat-pill-wrap--drop',
      );

      // 行为：手指停在这颗胶囊上，一点高亮都不给（hoverTarget 恒为 null）
      await dragTo(host, 390, 130);
      expect(findPill(host, CURRENT).className).not.toContain('shelf-pill--drop');
      expect(findPill(host, OTHER_CATEGORY).className).not.toContain('shelf-pill--drop');

      // 松手 = ④b 落到当前分类 ⇒ 与「落在空白处」同一条路径
      fireUp(findCard(host, SHELF_TITLES[1]), 390, 130);
      await flushFake(10);

      expect(phaseOf(host)).toBe('SELECTING');
      expect(host.querySelector('.hp-multiselect-topbar')).not.toBeNull();
      expect(host.querySelector('.hp-multiselect-bar__count')?.textContent).toBe('1');
      // 一行业务都没执行：书还在原分类
      const rows = await repo.getAllBooksSync();
      expect(rows.filter((row) => row.category === OTHER_CATEGORY)).toEqual([]);
      expect(rows.map((row) => row.title).sort()).toEqual([...SHELF_TITLES].sort());
    } finally {
      vi.useRealTimers();
    }
  });

  it('(c) 拖到空白处：保持 SELECTING + 回弹（真实卡片先藏进 flyingHome）', async () => {
    const host = await mountHome();

    vi.useFakeTimers();
    try {
      await longPressToSelection(findCard(host, SHELF_TITLES[0]));
      await pressToPickUp(findCard(host, SHELF_TITLES[0]));
      expect(phaseOf(host)).toBe('DRAGGING');

      await dragTo(host, 400, 600); // 空白处：不在任何胶囊 / 芯片矩形里
      expect(findPill(host, OTHER_CATEGORY).className).not.toContain('shelf-pill--drop');

      fireUp(findCard(host, SHELF_TITLES[1]), 400, 600);
      await flushFake(10);

      // ① 分支：phase 收回 SELECTING，选中保留
      expect(phaseOf(host)).toBe('SELECTING');
      expect(host.querySelector('.hp-multiselect-bar__count')?.textContent).toBe('1');
      // 归位飞行期间真实卡片必须继续藏着
      expect(findCard(host, SHELF_TITLES[0]).hasAttribute('hidden')).toBe(true);

      // 560ms 之后交班，卡片回来
      await advance(600);
      expect(findCard(host, SHELF_TITLES[0]).hasAttribute('hidden')).toBe(false);
      expect(phaseOf(host)).toBe('SELECTING');
    } finally {
      vi.useRealTimers();
    }
  });
});

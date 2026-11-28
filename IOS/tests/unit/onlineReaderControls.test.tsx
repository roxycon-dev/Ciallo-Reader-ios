/**
 * onlineReaderControls.test.tsx —— 在线小说阅读器的底部控件
 * （Android `ui/NovelReaderScreen.kt:293-305` 调用点 / `466-527 OnlineNovelControls`）。
 *
 * Kotlin 权威原文由 `tests/helpers/androidReference()` 读取，逐条钉在
 * `onlineReaderControlsKotlinAnchors.test.ts`；**这个文件测真实页面**：
 * `NovelReaderScreen` 直接挂载（不是 mock 页面再看它收到什么 props），
 * `onLoadPrev / onLoadNext / onRetry` 是 vi.fn() 假控制器。
 *
 * 三条契约（Kotlin 原文 → 断言）：
 *   ① `if (page != null)` 门控：还没有任何一章装载成功时整块**不存在**；
 *      `bodyLoaded`（= `page != null`）一旦为真就出现，哪怕正文是空的。
 *   ② `canPrevious = hasPrevChapter && !state.loading`（L110-111）：
 *      首章「上一章」在但禁用、末章「下一章」在但禁用，取新章期间两个一起禁用。
 *   ③ 滑杆 `label = tr("本章进度")`、`stateDescription = format(value)`
 *      （`WenkuMotion.kt:495-525`）；`value` 不是像素比例而是
 *      `firstVisibleItemIndex / (totalItemsCount - 1)`，不可滚动 0、到底 1；
 *      松手才 `scrollToItem(round(value * lastItem))`，拖拽期间标题浮层显示
 *      `"$title · N%"`。
 *
 * jsdom 里 `scrollHeight / clientHeight / getBoundingClientRect` 全是 0，
 * 所以 `stage()` 给滚动宿主与它的列表项铺一套确定的几何 —— 被测的仍然是
 * 页面自己的测量代码（`measureOnlineNovelProgress` 读的就是这些值）。
 */
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createComicChapter, type ComicChapter } from '@core/source/comicChapter';
import {
  NovelReaderScreen,
  ONLINE_NOVEL_PROGRESS_LABEL,
  onlineNovelListItems,
} from '@ui/pages/NovelReaderOnlinePage';
import { androidReference } from '../helpers/androidReference';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

const CHAPTER_A = createComicChapter({ id: 'a', title: '第一章 甲', order: 1 });
/** 三段正文 → 列表项 5 个：标题 / 段一 / 段二 / 段三 / 翻章行（`lastItem = 4`）。 */
const TEXT = '段一\n\n段二\n\n段三';

/** 列表项的几何（内容坐标）：标题 0-40、三段各 460、翻章行 60 高。 */
const BOXES = [
  { top: 0, height: 40 },
  { top: 40, height: 460 },
  { top: 500, height: 460 },
  { top: 960, height: 460 },
  { top: 1420, height: 60 },
] as const;
/** `contentPadding` bottom 132 → 内容总高 1420 + 60 + 132 = 1612。 */
const EXTENT = 1612;
const VIEWPORT = 600;
/** 到底时的 `scrollTop`（1612 - 600）。 */
const BOTTOM = EXTENT - VIEWPORT;

let host: HTMLDivElement;
let root: Root;

interface PageProps {
  readonly chapter?: ComicChapter | null;
  readonly requestedChapter?: ComicChapter | null;
  readonly text?: string;
  readonly bodyLoaded?: boolean;
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly hasPrevChapter?: boolean;
  readonly hasNextChapter?: boolean;
  readonly onBack?: () => void;
  readonly onRetry?: () => void;
  readonly onLoadPrev?: () => void;
  readonly onLoadNext?: () => void;
}

function render(props: PageProps = {}): void {
  act(() => {
    root.render(
      <NovelReaderScreen
        bookTitle="在线夹具"
        chapter={props.chapter === undefined ? CHAPTER_A : props.chapter}
        requestedChapter={
          props.requestedChapter === undefined ? CHAPTER_A : props.requestedChapter
        }
        text={props.text ?? TEXT}
        bodyLoaded={props.bodyLoaded ?? true}
        loading={props.loading ?? false}
        error={props.error ?? null}
        hasPrevChapter={props.hasPrevChapter ?? false}
        hasNextChapter={props.hasNextChapter ?? true}
        onBack={props.onBack ?? (() => undefined)}
        onRetry={props.onRetry ?? (() => undefined)}
        onLoadPrev={props.onLoadPrev ?? (() => undefined)}
        onLoadNext={props.onLoadNext ?? (() => undefined)}
        listeningManager={null}
      />,
    );
  });
}

function controls(): HTMLElement | null {
  return host.querySelector<HTMLElement>('[data-testid="reader-online-controls"]');
}

function key(which: 'prev' | 'next'): HTMLButtonElement {
  const node = host.querySelector<HTMLButtonElement>(
    `[data-testid="reader-online-controls-${which}"]`,
  );
  if (node === null) throw new Error(`找不到底部控件翻章键：${which}`);
  return node;
}

/** Kotlin `contentDescription` 的等价物：`WenkuIcon` 的 `title` → `aria-label`。 */
function keyLabel(which: 'prev' | 'next'): string | null {
  return key(which).querySelector('svg')?.getAttribute('aria-label') ?? null;
}

function slider(): HTMLInputElement {
  const node = host.querySelector<HTMLInputElement>(
    '[data-testid="reader-online-controls-slider"] input',
  );
  if (node === null) throw new Error('找不到底部控件进度滑杆');
  return node;
}

function dock(): HTMLElement {
  const node = host.querySelector<HTMLElement>('[data-testid="reader-online-controls-dock"]');
  if (node === null) throw new Error('找不到底部控件标题浮层');
  return node;
}

function scroller(): HTMLElement {
  const node = host.querySelector<HTMLElement>('.reader-content');
  if (node === null) throw new Error('找不到正文滚动宿主');
  return node;
}

function domRect(top: number, height: number): DOMRect {
  return {
    top,
    height,
    bottom: top + height,
    left: 0,
    right: 0,
    width: 0,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

/**
 * 铺几何：`scrollTop` 自己接管（jsdom 的原生 setter 会按布局盒钳制，
 * 而这里没有布局盒），列表项的 `rect.top` 随 `scrollTop` 动态变化，
 * 与真实滚动（`rect.top = 内容坐标 - scrollTop`）一致。
 */
function stage(): HTMLElement {
  const node = scroller();
  const items = onlineNovelListItems(node);
  if (items.length !== BOXES.length) {
    throw new Error(`列表项数量不对：期望 ${String(BOXES.length)}，实际 ${String(items.length)}`);
  }
  let top = 0;
  Object.defineProperty(node, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (next: number) => {
      top = next;
    },
  });
  Object.defineProperty(node, 'scrollHeight', { configurable: true, get: () => EXTENT });
  Object.defineProperty(node, 'clientHeight', { configurable: true, get: () => VIEWPORT });
  node.getBoundingClientRect = () => domRect(0, VIEWPORT);
  items.forEach((item, index) => {
    const box = BOXES[index] ?? { top: 0, height: 0 };
    item.getBoundingClientRect = () => domRect(box.top - node.scrollTop, box.height);
  });
  return node;
}

/** 滚到某个位置并派发 scroll（控件订阅的就是这个事件）。 */
function scrollTo(node: HTMLElement, next: number): void {
  act(() => {
    node.scrollTop = next;
    node.dispatchEvent(new Event('scroll'));
  });
}

/** React 的 `onChange` 走原生 `input` 事件 + 值追踪器，必须用原型 setter 绕过去。 */
function setSliderValue(input: HTMLInputElement, value: number): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter === undefined) throw new Error('拿不到 input.value 的原生 setter');
  setter.call(input, String(value));
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

describe('① 门控：Kotlin `if (page != null)`（L293）', () => {
  it('冷启动（还没有已装载正文）时整块不存在', () => {
    render({ chapter: null, requestedChapter: CHAPTER_A, text: '', bodyLoaded: false, loading: true });
    expect(controls()).toBeNull();
    // 首章失败也一样：`page == null` 就没有控件，错误由整屏态 / 胶囊提示承担。
    render({
      chapter: null,
      requestedChapter: CHAPTER_A,
      text: '',
      bodyLoaded: false,
      loading: false,
      error: '第一章取文失败',
    });
    expect(controls()).toBeNull();
  });

  it('有正文但正文身份还没提交（bodyLoaded = false）仍不存在 —— 门控是 page，不是段落数', () => {
    render({ chapter: CHAPTER_A, text: TEXT, bodyLoaded: false, loading: true });
    expect(controls()).toBeNull();
  });

  it('装载成功后出现（空章也算已装载），并且随顶栏一起隐藏而不是消失', () => {
    render({ chapter: CHAPTER_A, text: '', bodyLoaded: true, loading: false });
    expect(controls()).not.toBeNull();
    // Kotlin 的 chrome 时钟在场内 → data-controls-visible="true"
    expect(controls()?.dataset.controlsVisible).toBe('true');
    // 点正文任意位置收起顶栏 → 控件留在 DOM 里、只是被移出（Kotlin 平移 + 裁剪）。
    act(() => {
      scroller().click();
    });
    expect(controls()).not.toBeNull();
    expect(controls()?.dataset.controlsVisible).toBe('false');
    expect(controls()?.style.pointerEvents).toBe('none');
  });
});

describe('② 翻章键：enabled = has… && !loading（L110-111 / L500 / L511）', () => {
  it('首章：上一章在但禁用，下一章可用；点击分别走各自的回调', () => {
    const onLoadPrev = vi.fn();
    const onLoadNext = vi.fn();
    render({ hasPrevChapter: false, hasNextChapter: true, onLoadPrev, onLoadNext });

    expect(key('prev').disabled).toBe(true);
    expect(key('next').disabled).toBe(false);
    // Kotlin `contentDescription = "上一章" / "下一章"`（`AppIconButton` 的语义名）：
    // 共享原语没有 contentDescription 实参，可访问名由 `WenkuIcon` 的 `title`
    // （`role="img"` + `aria-label` + `<title>`）承担。
    expect(keyLabel('prev')).toBe('上一章');
    expect(keyLabel('next')).toBe('下一章');

    act(() => {
      key('next').click();
    });
    expect(onLoadNext).toHaveBeenCalledTimes(1);
    expect(onLoadPrev).not.toHaveBeenCalled();
  });

  it('末章：下一章在但禁用，点了也不发请求', () => {
    const onLoadNext = vi.fn();
    render({ hasPrevChapter: true, hasNextChapter: false, onLoadNext });
    expect(key('next').disabled).toBe(true);
    expect(key('prev').disabled).toBe(false);
    act(() => {
      key('next').click();
    });
    expect(onLoadNext).not.toHaveBeenCalled();
  });

  it('取新章期间两个一起禁用（与正文里那行翻章键同源）', () => {
    render({ hasPrevChapter: true, hasNextChapter: true, loading: true });
    expect(key('prev').disabled).toBe(true);
    expect(key('next').disabled).toBe(true);
    // 正文里的 `reader-novel-nav-*` 同步禁用 —— 两处都吃 `canPrevious/canNext`。
    expect(
      host.querySelector<HTMLButtonElement>('[data-testid="reader-novel-nav-prev"]')?.disabled,
    ).toBe(true);
  });
});

describe('③ 进度滑杆：label 本章进度 + value = firstVisibleItemIndex / lastItem', () => {
  it('顶部 0% / 中间 50% / 到底 100%，标签恒为「本章进度」', () => {
    // 标签的出处：Kotlin `L501-503 WenkuReaderProgressSlider(…, label = tr("本章进度"), …)`。
    const kotlin = readFileSync(
      androidReference('app/src/main/java/com/example/ui/NovelReaderScreen.kt'),
      'utf8',
    );
    expect(kotlin).toContain('label = tr("本章进度")');
    expect(kotlin).toContain('format = { "${(it * 100).roundToInt()}%" }');

    render();
    const node = stage();
    scrollTo(node, 0);

    expect(slider().getAttribute('aria-label')).toBe(ONLINE_NOVEL_PROGRESS_LABEL);
    expect(ONLINE_NOVEL_PROGRESS_LABEL).toBe('本章进度');
    // 顶部：`canScrollBackward = false`，`firstVisibleItemIndex = 0` → 0 / 4。
    expect(slider().getAttribute('aria-valuetext')).toBe('0%');
    expect(slider().disabled).toBe(false);

    // 中间：scrollTop 700 → 第一个底边越线的 item 是「段二」（index 2）→ 2 / 4。
    scrollTo(node, 700);
    expect(slider().getAttribute('aria-valuetext')).toBe('50%');

    // 到底：`!scroll.canScrollForward` → 直接 1f，不走下标比例。
    scrollTo(node, BOTTOM);
    expect(slider().getAttribute('aria-valuetext')).toBe('100%');

    // 顶栏收起时 Kotlin 的 `onstage = chrome > .10` 为假 → `scrollable = false`
    // → 滑杆禁用，值与 `!scrollable` 分支一致（0f）。
    act(() => {
      scroller().click();
    });
    expect(slider().disabled).toBe(true);
    expect(slider().getAttribute('aria-valuetext')).toBe('0%');
  });

  it('拖拽时标题浮层显示「标题 · N%」，松手才把正文滚到对应 item', () => {
    render();
    const node = stage();
    scrollTo(node, 700);
    expect(dock().textContent).toBe('第一章 甲');

    // 按下 → 拖到 75%：只有浮层数字变，正文不动（Kotlin `preview` 与 commit 分离）。
    act(() => {
      slider().dispatchEvent(new Event('pointerdown', { bubbles: true }));
      setSliderValue(slider(), 750);
    });
    expect(node.scrollTop).toBe(700);
    expect(slider().getAttribute('aria-valuetext')).toBe('75%');
    expect(dock().textContent).toBe('第一章 甲 · 75%');

    // 松手 → `onSeek(round(.75 * 4)) = 3` → `scrollToItem(3)`（段三 top = 960）。
    act(() => {
      slider().dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(node.scrollTop).toBe(960);
    expect(dock().textContent).toBe('第一章 甲');
    expect(slider().getAttribute('aria-valuetext')).toBe('75%');
  });

  it('键盘方向键按 1% 步进并立即提交（Kotlin `onValueChangeFinished`）', () => {
    render();
    const node = stage();
    scrollTo(node, 0);
    act(() => {
      slider().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    // 0% + 1% = 1% → round(.01 * 4) = 0 → 仍停在第一项顶边。
    expect(node.scrollTop).toBe(0);
    expect(slider().getAttribute('aria-valuetext')).toBe('0%');
    expect(dock().textContent).toBe('第一章 甲');
  });
});

describe('④ 标题浮层的文案来源（L297 `title = page?.chapter?.title ?: requested`）', () => {
  it('正文身份优先：换章请求已切到乙章时，浮层仍是甲章标题', () => {
    const CHAPTER_B = createComicChapter({ id: 'b', title: '第二章 乙', order: 2 });
    render({ chapter: CHAPTER_A, requestedChapter: CHAPTER_B, text: TEXT, bodyLoaded: true });
    expect(dock().textContent).toBe('第一章 甲');
  });

  it('还没有正文时不渲染控件，因此也没有浮层', () => {
    render({ chapter: null, requestedChapter: CHAPTER_A, text: '', bodyLoaded: false, loading: true });
    expect(dock).toThrow();
    expect(host.querySelector('[data-testid="reader-online-controls-dock"]')).toBeNull();
  });
});

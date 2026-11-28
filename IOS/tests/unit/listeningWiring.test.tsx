/**
 * listeningWiring.test.tsx —— 听书面板 ↔ 阅读器页 ↔ `TtsManager` 的**端到端接线**。
 *
 * 与相邻测试的分界
 * ────────────────
 *   · `tests/unit/listeningPanelContract.test.tsx` —— 面板**自己**的三条行为契约
 *     （间隔不重播 / 换章复位游标 / 管理系统语音只在系统语音下出现），面板单挂 + 假管理器。
 *   · `tests/unit/listeningWiringMask.test.tsx` —— 同一批接线的**状态掩码**那一半
 *     （别的书会话的 `error` / `buffering` 不许漏进本书面板）。拆成两个文件是因为
 *     `ReaderPage` 的 `listeningManagers()` 是**模块级**缓存、`TtsManager` 的
 *     `engineReady` 一旦为真就回不去：两条路径对「引擎是否已就绪」的要求相反。
 *   · 本文件 —— 生产 `ReaderPage` + 生产 `ReaderListeningPanel` + **同一个** `TtsManager`
 *     单例，只验「面板是不是真的接在阅读器上、回调是不是真的到了管理器、
 *     朗读位置是不是真的写回了阅读器自己的进度库」。
 *
 * 三条交付断言
 * ────────────
 *   ① **面板真的从阅读器挂载**（`ReaderScreen.kt:1919-1933` 的 `if (showTtsBar)`）。
 *      行为侧：初始 DOM 没有面板 → 点正文中部开 chrome → 点「听书模式」→
 *      `[data-testid="reader-listening-panel"]` 出现，抬头是本书 / 本章。
 *   ② **面板回调到 TTS 管理器**：播放 / 暂停 / ±15 秒 / 上一段 / 下一段 / 进度 seek /
 *      语速 / 定时停止 / 语音来源 / 跟随朗读 —— 每条都验到**真实例**上的同名方法。
 *   ③ **朗读位置写回阅读器自己的进度库**：面板进度条松手 → `manager.seek` → 状态推进 →
 *      阅读器的跟随高亮把 `currentCharOffset` 挪到该段起点 → `saveReaderProgress`
 *      （= 阅读器正文滚动那条同样的 action）收到**段起点**。
 *
 * 口径
 * ────
 * 涉及 Kotlin 事实的断言一律经 `tests/helpers/androidReference()` 真读原文
 * （快照 `tests/reference/android/...`，缺文件时回落同级 checkout 的 `../novel-reader`）；
 * 涉及 TS 行为的断言全部跑真组件 + 真管理器单例，只有「系统引擎停在 `onInit`」这一点
 * 用 `engine.stop()` 挂起做桩（Kotlin 侧对应 `TextToSpeech` 还没回调 `onInit`）。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { androidReference } from '../helpers/androidReference';
import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import type { ListeningChapter } from '@core/data/listeningChapter';
import type { TtsManager } from '@core/data/ttsManager';
import { getListeningManager, getListeningPanelManager } from '@ui/reader/listeningHost';
import type { Book } from '@ui/state/appStore';
import { useAppStore } from '@ui/state/appStore';
import { ReaderPage } from '@ui/pages/ReaderPage';
import { getPlatform } from '@platform/index';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
flags.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

/* ══════════════════ Kotlin 权威（只读，经 androidReference） ══════════════════ */

/** Kotlin 快照是「一行代码 + 一行空行」的形态：按行 trim 后按 `includes` 比对，避免格式抖动。 */
function kotlinLines(relative: string): string[] {
  return readFileSync(androidReference(relative), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

const KT_READER = kotlinLines('app/src/main/java/com/example/ui/ReaderScreen.kt');
const KT_PANEL = kotlinLines('app/src/main/java/com/example/ui/reader/ReaderListeningPanel.kt');

function hasLine(lines: readonly string[], line: string): boolean {
  return lines.some((candidate) => candidate === line || candidate.includes(line));
}

/* ══════════════════ 阅读器夹具 ══════════════════ */

const BOOK_ID = 7;
/** 进入位置：落在第 15 段（用来证明「从阅读位置听起」真的取了阅读位置）。 */
const ENTRY_OFFSET = 300;

const BOOK: BookRow = {
  id: BOOK_ID,
  title: '听书接线',
  author: '测试作者',
  filePath: null,
  coverUri: null,
  category: null,
  currentChapterIndex: 0,
  scrollOffset: ENTRY_OFFSET,
  isFinished: 0,
  totalChapters: 3,
  contentType: 'NOVEL',
  addedTime: 0,
  lastReadTime: 0,
  sourceId: null,
  comicId: null,
};

const CHAPTER_TEXT = Array.from(
  { length: 60 },
  (_, index) => `第${String(index + 1)}行的正文内容，用来撑出足够多的段落与页数。`,
).join('\n');

const CHAPTERS: ChapterRow[] = [0, 1, 2].map((order) => ({
  id: order + 1,
  bookId: BOOK_ID,
  chapterOrder: order,
  title: `第${String(order + 1)}章`,
  content: CHAPTER_TEXT,
  startCharIndex: order * CHAPTER_TEXT.length,
  endCharIndex: (order + 1) * CHAPTER_TEXT.length,
  writingMode: 'horizontal-tb',
}));

interface SavedProgress {
  readonly chapterIndex: number;
  readonly offset: number;
}

const saves: SavedProgress[] = [];

let root: Root | null = null;
let host: HTMLDivElement | null = null;

/** jsdom 没有布局：给一个固定的 400×800 视口，与 Android 中端机同量级。 */
function stubLayout(): void {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 800 });
  HTMLElement.prototype.getBoundingClientRect = function rect(): DOMRect {
    return {
      x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
  if (typeof Element.prototype.scrollTo !== 'function') {
    Element.prototype.scrollTo = function scrollTo(): void {};
  }
}

/**
 * 管理器是**进程级单例**（`getListeningManager()` 的模块缓存，`ReaderPage` 也在模块级
 * 记住它）—— 用例之间不重建，只把「会话 / 音源 / 跟随开关」复位。
 */
function listeningManager(): TtsManager {
  return getListeningManager();
}

/** 让系统引擎停在「还在 `onInit`」：`engine.stop()` 永不落定 ⇒ `play()` 之后稳定停在 `preparing`。 */
function freezeEngineInit(): void {
  vi.spyOn(getPlatform().tts, 'stop').mockImplementation(() => new Promise<void>(() => undefined));
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  saves.length = 0;
  stubLayout();
  const manager = listeningManager();
  manager.stop();
  manager.selectSource('System');
  manager.followText = true;
  freezeEngineInit();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  useAppStore.setState({
    route: 'reader',
    libraryReady: true,
    books: [{ ...BOOK } as unknown as Book],
    currentBookId: BOOK_ID,
    chapters: CHAPTERS,
    bookmarks: [],
    openBook: async () => undefined,
    // 阅读器自己的进度 action（`saveReaderProgress`）：听书回写必须落在这一个上。
    saveReaderProgress: ((chapterIndex: number, scrollOffset: number): void => {
      saves.push({ chapterIndex, offset: scrollOffset });
    }) as never,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  try {
    listeningManager().stop();
  } catch {
    // 释放过 / 已经停了：用例收尾不因为清理失败变红
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function settle(times = 5): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 20));
    });
  }
}

function pointer(type: string, x: number, y: number, id = 1): PointerEvent {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  Object.defineProperty(event, 'pointerId', { value: id });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'isPrimary', { value: id === 1 });
  return event as unknown as PointerEvent;
}

async function mountReader(): Promise<void> {
  await act(async () => {
    root?.render(<ReaderPage /> as ReactNode);
  });
  await settle();
}

/** 正文中部点一下 → chrome（`ReaderScreen.kt` 的 CONTROLS → `showBars`）。 */
async function openChrome(): Promise<void> {
  const curl = document.body.querySelector<HTMLElement>('.page-curl-container');
  if (curl === null) throw new Error('.page-curl-container 未渲染：阅读器不在翻页档');
  await act(async () => {
    curl.dispatchEvent(pointer('pointerdown', 200, 400));
    window.dispatchEvent(pointer('pointerup', 200, 400));
  });
  await settle(2);
}

function byLabel<T extends HTMLElement = HTMLElement>(label: string, scope?: ParentNode): T {
  const found = [...(scope ?? document.body).querySelectorAll<HTMLElement>('[aria-label]')].find(
    (element) => element.getAttribute('aria-label') === label,
  );
  if (found === undefined) throw new Error(`找不到控件：${label}`);
  return found as T;
}

function hasLabel(label: string, scope?: ParentNode): boolean {
  return [...(scope ?? document.body).querySelectorAll<HTMLElement>('[aria-label]')].some(
    (element) => element.getAttribute('aria-label') === label,
  );
}

/** 面板里的文字按钮（`PullOutTextButton` 只有 textContent，没有 aria-label）。 */
function byText(label: string, scope: ParentNode): HTMLButtonElement {
  const found = [...scope.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`找不到按钮：${label}`);
  return found;
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click();
  });
  await settle(2);
}

function panel(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('[data-testid="reader-listening-panel"]');
}

function requirePanel(): HTMLElement {
  const found = panel();
  if (found === null) throw new Error('听书面板没有挂载');
  return found;
}

/** 顶栏 / 底栏的耳机入口 → 面板（`ReaderScreen.kt:3327 / 3521 onClick = openListening`）。 */
async function openPanel(): Promise<HTMLElement> {
  await openChrome();
  await click(byLabel('听书模式'));
  return requirePanel();
}

/** 面板的状态文案（`listeningStatusText` 的唯一出口）。 */
function panelStatus(element: HTMLElement): string {
  return element.querySelector('.rlp__status')?.textContent?.trim() ?? '';
}

/** `TtsManager` 只有会话活着才发得出来的文案 —— 会话不在时一条都不该出现。 */
const LIVE_SESSION_STATUS = ['朗读中', '正在准备语音', '本章已播完', '正在加载下一章'];

/* ══════════════════ ① Kotlin 侧的挂载点与掩码 ══════════════════ */

describe('Kotlin 权威：面板由阅读器挂载，state 掩码是七个字段', () => {
  it('ReaderScreen.kt:1919-1933 的 `if (showTtsBar)` 分支挂 `ReaderListeningPanel`', () => {
    expect(hasLine(KT_READER, 'if (showTtsBar) {')).toBe(true);
    expect(hasLine(KT_READER, 'ReaderListeningPanel(')).toBe(true);
    expect(hasLine(KT_READER, 'manager = ttsManager,')).toBe(true);
    expect(hasLine(KT_READER, 'chapter = listeningChapter,')).toBe(true);
  });

  it('九个实参的接线在 Kotlin 原文里逐一写明', () => {
    expect(hasLine(KT_READER, 'onFollow = { followListening = it; ttsManager.followText = it },')).toBe(true);
    expect(hasLine(KT_READER, 'onPlay = { startListening(it) },')).toBe(true);
    expect(hasLine(KT_READER, 'onPlayFromReading = { startListening(useReadingPosition = true) },')).toBe(true);
    expect(hasLine(KT_READER, 'onDismiss = { showTtsBar = false }')).toBe(true);
  });

  it('非归属会话的掩码是**七个**字段：`buffering` / `error` / `finished` 也在里面', () => {
    expect(hasLine(KT_READER, 'chapter = null, paragraph = 0, playing = false, preparing = false,')).toBe(true);
    expect(hasLine(KT_READER, 'buffering = null, error = null, finished = false,')).toBe(true);
  });

  it('面板自己在 `LaunchedEffect(manager)` 里 `prepare()`，播放键无条件清 `queued`', () => {
    expect(hasLine(KT_PANEL, 'LaunchedEffect(manager) { manager.prepare() }')).toBe(true);
    expect(hasLine(KT_PANEL, '{ if (playing) manager.pause() else onPlay(queued); queued = null },')).toBe(true);
  });

  it('段落间隔在 Kotlin 直接写 `manager.gapMillis = ms`（TS 侧只有只读 getter —— 见文末缺口）', () => {
    expect(hasLine(KT_PANEL, 'gap = ms')).toBe(true);
    expect(hasLine(KT_PANEL, 'manager.gapMillis = ms')).toBe(true);
    expect(hasLine(KT_PANEL, 'manager.setSpeech(speed, pitch)')).toBe(true);
  });
});

/* ══════════════════ ② 面板真的从阅读器挂载 ══════════════════ */

describe('面板真的从阅读器挂载（ReaderScreen.kt:1919）', () => {
  it('初始没有面板；点正文中部 → 耳机入口 → 面板出现且抬头是本书本章', async () => {
    await mountReader();
    expect(panel(), '面板默认不该挂在阅读器里').toBeNull();
    expect(hasLabel('听书模式'), 'chrome 未打开时没有耳机入口').toBe(false);

    await openChrome();
    expect(hasLabel('听书模式'), 'chrome 打开后应出现耳机入口').toBe(true);

    const element = await openPanel();
    expect(element.textContent, '面板抬头是本章（`target.title`）').toContain('第1章');
    // 首段摘录来自**本书**的 `listeningChapter`（`target = state.chapter ?? chapter`）。
    expect(element.textContent).toContain('第1行的正文内容');
  });

  it('面板的关闭键 → `onDismiss` 回到阅读器 → 面板卸载', async () => {
    await mountReader();
    const element = await openPanel();
    await click(byLabel('关闭', element));
    // `ReaderSheet` 先播完退场动画（`WENKU_SHEET_EXIT_MS = 320ms`，还隔一帧 rAF）才回调
    // `onDismissRequest`。
    await settle(25);
    expect(panel()).toBeNull();
  });
});

/* ══════════════════ ③ 面板回调到 TtsManager ══════════════════ */

describe('面板回调真的到 TtsManager（不是假管理器）', () => {
  it('播放 → `TtsManager.play(本章, 阅读段, …)`，并把高亮打到该段', async () => {
    const manager = listeningManager();
    const play = vi.spyOn(manager, 'play');
    await mountReader();
    const element = await openPanel();

    await click(byLabel('播放', element));
    expect(play).toHaveBeenCalledTimes(1);
    // `TtsManager.play` 的真实签名带 4–5 个形参（chapter, from, speed, voicePitch, continuation?），
    // 这里只取前两个；用解构而不是整体断言，避免把元组宽度写死。
    const call = play.mock.calls[0];
    expect(call).toBeDefined();
    const [chapter, from] = call as [
      ListeningChapter,
      number | null,
      unknown?,
      unknown?,
      unknown?,
    ];
    expect(chapter.bookKey).toBe(`local:${String(BOOK_ID)}`);
    expect(chapter.chapterKey).toBe('0');
    // 从阅读位置听起：起点是 `paragraphAt(paragraphs, readingOffset())` 算出来的段下标，
    // 而不是恒 0。具体段的取值取决于分页锚定，只钉语义：**落在进入位置所在段或它之前**。
    expect(from, '起播点必须取自阅读位置（不是第 0 段）').toBeGreaterThan(0);
    expect(chapter.paragraphs[from ?? 0]?.start).toBeLessThanOrEqual(ENTRY_OFFSET);
    expect(manager.get().paragraph, '管理器接收到的就是同一个段').toBe(from);
    expect(manager.get().preparing, '引擎未就绪时应停在 preparing').toBe(true);
    // 高亮落在同一段（正文带首行缩进，段文本来自 `spokenParagraphs` 的 trim 版，故用包含关系）。
    expect(host?.querySelector("[data-listening='spoken']")?.textContent).toContain(
      chapter.paragraphs[from ?? 0]?.text,
    );
  });

  it('±15 秒 / 上一段 / 下一段 / 暂停 都落到同名方法', async () => {
    const manager = listeningManager();
    const skip = vi.spyOn(manager, 'skipSeconds');
    const move = vi.spyOn(manager, 'moveParagraph');
    const pause = vi.spyOn(manager, 'pause');
    await mountReader();
    const element = await openPanel();
    await click(byLabel('播放', element));

    await click(byLabel('后退 15 秒', element));
    await click(byLabel('前进 15 秒', element));
    expect(skip.mock.calls.map(([seconds]) => seconds)).toEqual([-15, 15]);

    await click(byLabel('下一段', element));
    await click(byLabel('上一段', element));
    expect(move.mock.calls.map(([delta]) => delta)).toEqual([1, -1]);

    // 播放键在「正在播（含 preparing）」时是暂停，走 `manager.pause()`。
    await click(byLabel('暂停', element));
    expect(pause).toHaveBeenCalled();
    expect(manager.get().preparing).toBe(false);
  });

  it('停止听书 → `TtsManager.stop()`，面板不再显示任何「会话活着」的文案', async () => {
    const manager = listeningManager();
    const stop = vi.spyOn(manager, 'stop');
    await mountReader();
    const element = await openPanel();
    await click(byLabel('播放', element));
    expect(panelStatus(element)).toBe('正在准备语音');

    await click(byText('停止听书', element));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(manager.get().chapter).toBeNull();
    expect(manager.get().buffering).toBeNull();
    const status = panelStatus(element);
    for (const live of LIVE_SESSION_STATUS) expect(status).not.toBe(live);
    // 停止后仍记得本章读到哪一段（`rememberCursor()`），所以状态是「可续听」。
    expect(status).toBe('可续听');
  });

  it('语速提交 → `manager.setSpeech` 且面板摘要读的是阅读器自己的 prefs', async () => {
    const manager = listeningManager();
    const setSpeech = vi.spyOn(manager, 'setSpeech');
    await mountReader();
    const element = await openPanel();
    await click(byText('播放设置', element));

    const speed = byLabel<HTMLInputElement>('语速', element);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(speed, '1.5');
      speed.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      speed.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
    });
    await settle(2);

    expect(setSpeech).toHaveBeenCalled();
    expect(setSpeech.mock.calls.at(-1)?.[0]).toBeCloseTo(1.5, 6);
    expect(element.textContent, '摘要 = `speedLabel(prefs.ttsSpeed, timer)`').toContain('1.50×');
  });

  it('定时停止 / 语音来源 / 跟随朗读 也都到管理器（含持久化）', async () => {
    const manager = listeningManager();
    const timer = vi.spyOn(manager, 'setTimer');
    const source = vi.spyOn(manager, 'selectSource');
    await mountReader();
    const element = await openPanel();
    await click(byText('播放设置', element));

    await click(byText('30 min', element));
    expect(timer.mock.calls.at(-1)?.[0]).toBe(30);
    expect(manager.get().timer).toBe(30);

    await click(byText('Edge 语音', element));
    expect(source.mock.calls.at(-1)?.[0]).toBe('Edge');
    expect(manager.source).toBe('Edge');

    await click(byText('跟随朗读段落', element));
    expect(manager.followText).toBe(false);
    expect(localStorage.getItem('reader_listening:follow'), '跟随开关落在管理器自己的存储里').toBe('false');
  });
});

/* ══════════════════ ④ 朗读位置写回阅读器自己的进度库 ══════════════════ */

describe('朗读位置写回阅读器自己的进度库（同一个 `saveReaderProgress`）', () => {
  it('面板进度条松手 → seek → 跟随高亮 → 段起点落库', async () => {
    const manager = listeningManager();
    await mountReader();
    // 阅读器自己先写过一次（进入位置）：证明这条 action 就是正文滚动那条进度库。
    expect(saves.length, '阅读器挂载时会先写一次自己的进度').toBeGreaterThan(0);

    const element = await openPanel();
    await click(byLabel('播放', element));
    const before = saves.length;

    const progress = element.querySelector<HTMLInputElement>('input.rlp__progress');
    expect(progress).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(progress, '0.99');
      progress?.dispatchEvent(new Event('input', { bubbles: true }));
      progress?.dispatchEvent(new Event('change', { bubbles: true }));
      progress?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    await settle(4);

    const state = manager.get();
    expect(state.chapter).not.toBeNull();
    const paragraph = state.paragraph;
    expect(paragraph, '滑到章末应真的换到远段').toBeGreaterThan(30);
    const start = state.chapter?.paragraphs[paragraph]?.start ?? -1;
    expect(start).toBeGreaterThan(0);

    const written = saves.slice(before);
    expect(written.length, '跟随高亮把新位置写回进度库').toBeGreaterThan(0);
    const last = written.at(-1);
    expect(last?.chapterIndex, '章节号就是阅读器的当前章').toBe(0);
    expect(last?.offset, '写回的偏移必须正好是朗读段的起点').toBe(start);
  });

  it('没有听书会话时，进度库里不会出现任何听书偏移', async () => {
    const manager = listeningManager();
    await mountReader();
    expect(manager.get().chapter, '没起播就没有会话').toBeNull();
    // 挂载期的写入只来自阅读器自己的恢复/保存路径（进入位置），不含任何听书偏移。
    expect(saves.at(-1)?.offset).toBe(ENTRY_OFFSET);
  });
});

/* ══════════════════ ⑤ 缺口：段落间隔写不进管理器 ══════════════════ */

describe('缺口：段落间隔只改面板本地高亮，没有写进 TtsManager', () => {
  it('适配器上的 `gapMillis` 只有 getter（Kotlin 的赋值无处落地）', () => {
    const descriptor = Object.getOwnPropertyDescriptor(getListeningPanelManager(), 'gapMillis');
    expect(typeof descriptor?.get, '适配器仍然只实现 getter').toBe('function');
    expect(descriptor?.set, '没有 setter ⇒ `manager.gapMillis = ms` 做不到').toBeUndefined();
  });

  it('点击四个间隔选项：不调用任何管理器方法，管理器上的值也没变', async () => {
    const manager = listeningManager();
    const play = vi.spyOn(manager, 'play');
    const setSpeech = vi.spyOn(manager, 'setSpeech');
    const timer = vi.spyOn(manager, 'setTimer');
    await mountReader();
    const element = await openPanel();
    await click(byText('播放设置', element));
    const recorded = play.mock.calls.length + setSpeech.mock.calls.length + timer.mock.calls.length;

    for (const label of ['无', '0.5s', '1.0s', '2.0s']) {
      await click(byText(label, element));
    }
    const after = play.mock.calls.length + setSpeech.mock.calls.length + timer.mock.calls.length;
    expect(after, '间隔选项不该顺手重启朗读（`setSpeech` 会 `restartSpeech()`）').toBe(recorded);
    expect(manager.gapMillis, '管理器上的间隔值也确实没变').toBe(0);
  });
});

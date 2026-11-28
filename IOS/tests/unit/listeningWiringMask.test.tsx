/**
 * listeningWiringMask.test.tsx —— 听书面板「不渲染管理器发不出的状态」的另一半接线。
 *
 * 为什么单独一个文件
 * ────────────────
 * `ReaderPage` 的 `listeningManagers()` 是**模块级**缓存、`TtsManager.engineReady` 一旦置真
 * 就回不去。本文件需要引擎**真的就绪**（要让一个会话落进 `error` 态）；而
 * `listeningWiring.test.tsx` 需要它**永远不就绪**（让状态稳定停在 `preparing`）。
 * 两个前提互斥，只能各占一个文件 —— vitest 每个测试文件一个独立模块注册表。
 *
 * 被钉住的三件事
 * ──────────────
 *   ① `ReaderScreen.kt:1922-1925` 的非归属掩码是**七个**字段，`buffering` / `error` /
 *      `finished` 也在里面（不是四个）。
 *   ② 阅读器非归属时的面板**不显示**别的书会话的错误，也不给「管理系统语音」入口：
 *      那些组合管理器发不出来（`pause()` 一并清 `buffering`，`stop()` 再清
 *      `chapter` / `finished`，`fail()` 的 error 只属于当时那个会话）。
 *   ③ 面板**自己**没有任何护栏：`chapter:null` + `buffering` 的输入会被原样画出来 ——
 *      所以掩码必须由阅读器提供（这也解释了为什么不能只抹四个字段）。
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';

import { androidReference } from '../helpers/androidReference';
import type { BookRow, ChapterRow } from '@core/library/bookTypes';
import { createListeningState } from '@core/data/listeningChapter';
import type { ListeningChapter } from '@core/data/listeningChapter';
import type { TtsManager } from '@core/data/ttsManager';
import { ReaderListeningPanel } from '@ui/components/reader/ReaderListeningPanel';
import { getListeningManager, getListeningPanelManager } from '@ui/reader/listeningHost';
import type { Book } from '@ui/state/appStore';
import { useAppStore } from '@ui/state/appStore';
import { ReaderPage } from '@ui/pages/ReaderPage';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
flags.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

function kotlinLines(relative: string): string[] {
  return readFileSync(androidReference(relative), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

const KT_READER = kotlinLines('app/src/main/java/com/example/ui/ReaderScreen.kt');

function hasLine(lines: readonly string[], line: string): boolean {
  return lines.some((candidate) => candidate === line || candidate.includes(line));
}

/* ══════════════════ 阅读器夹具（与 listeningWiring.test.tsx 同形） ══════════════════ */

const BOOK_ID = 7;

const BOOK: BookRow = {
  id: BOOK_ID,
  title: '掩码接线',
  author: '测试作者',
  filePath: null,
  coverUri: null,
  category: null,
  currentChapterIndex: 0,
  scrollOffset: 0,
  isFinished: 0,
  totalChapters: 3,
  contentType: 'NOVEL',
  addedTime: 0,
  lastReadTime: 0,
  sourceId: null,
  comicId: null,
};

const CHAPTER_TEXT = Array.from(
  { length: 20 },
  (_, index) => `第${String(index + 1)}行的正文内容。`,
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

const saves: number[] = [];

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let panelRoot: Root | null = null;
let panelHost: HTMLDivElement | null = null;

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

function listeningManager(): TtsManager {
  return getListeningManager();
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  saves.length = 0;
  stubLayout();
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
    saveReaderProgress: ((chapterIndex: number, offset: number): void => {
      saves.push(chapterIndex + offset);
    }) as never,
  });
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  if (panelRoot !== null) {
    act(() => panelRoot?.unmount());
    panelHost?.remove();
    panelRoot = null;
    panelHost = null;
  }
  try {
    listeningManager().stop();
  } catch {
    // 释放过 / 已经停了：收尾不因为清理失败变红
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

function panel(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('[data-testid="reader-listening-panel"]');
}

async function openPanel(): Promise<HTMLElement> {
  await openChrome();
  await act(async () => {
    byLabel('听书模式').click();
  });
  await settle(2);
  const found = panel();
  if (found === null) throw new Error('听书面板没有挂载');
  return found;
}

function panelStatus(element: HTMLElement): string {
  return element.querySelector('.rlp__status')?.textContent?.trim() ?? '';
}

/** `TtsManager` 只有会话活着才发得出来的文案。 */
const LIVE_SESSION_STATUS = ['朗读中', '正在准备语音', '本章已播完', '正在加载下一章'];

/* ══════════════════ ① Kotlin 权威：掩码是七个字段 ══════════════════ */

describe('Kotlin 权威：非归属掩码必须抹掉 buffering / error / finished', () => {
  it('ReaderScreen.kt:1922-1925 两行合起来是七个字段', () => {
    expect(hasLine(KT_READER, 'state = if (ownsListening) listening else listening.copy(')).toBe(true);
    expect(hasLine(KT_READER, 'chapter = null, paragraph = 0, playing = false, preparing = false,')).toBe(true);
    expect(hasLine(KT_READER, 'buffering = null, error = null, finished = false,')).toBe(true);
  });
});

/* ══════════════════ ② 别的书会话的 error 不许漏进本书面板 ══════════════════ */

describe('非归属会话：面板拿到的是「本书没有会话」这一真实可达态', () => {
  it('别的书的会话落进 error → 本书面板不显示该错误，也不给「管理系统语音」', async () => {
    const manager = listeningManager();
    await mountReader();
    const element = await openPanel();

    // 另一个 `bookKey` 的会话（单例管理器下可达：换书 / 在线阅读器残留）。
    const foreign: ListeningChapter = {
      bookKey: 'local:999',
      chapterKey: '9',
      bookTitle: '别的书',
      title: '别章',
      paragraphs: [
        { text: '别书第一段。', start: 0, end: 6 },
        { text: '别书第二段。', start: 7, end: 13 },
      ],
    };
    await act(async () => {
      void manager.play(foreign, 0, 1, 1);
    });
    await settle(6);

    // 前置：管理器真的把这个会话推进了错误态（否则下面的断言等于空过）。
    const state = manager.get();
    expect(state.chapter?.bookKey, '前置：会话属于别的书').toBe('local:999');
    expect(state.error, '前置：那个会话真的落进了错误态').not.toBeNull();

    // 归属不成立 ⇒ 七个字段全抹：错误 / 缓冲 / 播完都不该出现在本书面板上。
    expect(element.textContent).not.toContain(state.error ?? '（前置已保证非空）');
    const buttons = [...element.querySelectorAll('button')].map((button) => button.textContent?.trim());
    expect(buttons, '「管理系统语音」入口只属于当时那个会话的引擎错误').not.toContain('管理系统语音');
    expect(panelStatus(element), '没有会话就没有状态文案').toBe('');
    // 段号同样被抹成 0：抬头回落到**本书**本章（`target = state.chapter ?: chapter`），
    // 不会显示别的书的「1 / 2 段」进度。
    expect(element.textContent).toContain('1 / 20 段');
  });
});

/* ══════════════════ ③ 面板自身没有护栏（所以掩码是必需的） ══════════════════ */

describe('面板只按 `state` 投影，不自己猜', () => {
  it('`chapter:null` + `buffering` 的输入会被原样画成「正在加载下一章」', async () => {
    panelHost = document.createElement('div');
    document.body.append(panelHost);
    panelRoot = createRoot(panelHost);
    await act(async () => {
      panelRoot?.render(
        <ReaderListeningPanel
          manager={getListeningPanelManager()}
          state={createListeningState({ chapter: null, buffering: '正在加载下一章' })}
          chapter={null}
          speed={1}
          pitch={1}
          follow
          onFollow={() => undefined}
          onPlay={() => undefined}
          onPlayFromReading={() => undefined}
          onSpeedChange={() => undefined}
          onPitchChange={() => undefined}
          onDismiss={() => undefined}
        />,
      );
    });
    await settle(2);
    const element = panel();
    if (element === null) throw new Error('听书面板没有挂载');
    expect(panelStatus(element)).toBe('正在加载下一章');
    // 这个输入管理器自己发不出来（`buffering` 只在有章会话里写、`pause()` 一并清），
    // 面板却照抄 —— 所以「七个字段全抹」这条护栏只能在阅读器侧。
    const real = getListeningManager().get();
    expect(real.chapter).toBeNull();
    expect(real.buffering).toBeNull();
    expect(LIVE_SESSION_STATUS).toContain(panelStatus(element));
  });
});

/* ══════════════════ ④ 适配器成员自检（防止上面的断言对空对象成立） ══════════════════ */

describe('适配器面齐全（面板确实接到 TtsManager 的每一项）', () => {
  it('15 个方法与 5 个只读属性都在', async () => {
    const adapter = getListeningPanelManager();
    const methods = [
      'prepare', 'savedParagraph', 'availableEdgeVoices', 'availableVoices', 'selectEdgeVoice',
      'selectVoice', 'selectSource', 'configureCustomVoice', 'setSpeech', 'moveParagraph',
      'skipSeconds', 'seek', 'setTimer', 'pause', 'stop',
    ] as const;
    for (const method of methods) expect(typeof adapter[method], method).toBe('function');
    expect(typeof adapter.source).toBe('string');
    expect(typeof adapter.gapMillis).toBe('number');
    expect(typeof adapter.voiceName).toBe('string');
    expect(typeof adapter.edgeVoice).toBe('string');
    expect(typeof adapter.customService.model).toBe('string');
    expect(Array.isArray(adapter.availableVoices(false))).toBe(true);
    const voices = await adapter.availableEdgeVoices();
    expect(Array.isArray(voices)).toBe(true);
  });
});

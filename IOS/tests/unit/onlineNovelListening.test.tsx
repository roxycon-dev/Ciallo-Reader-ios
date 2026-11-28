/**
 * onlineNovelListening.test.tsx —— 在线小说「听书」从耳机入口到**章末续章续播**的一条真实路径。
 *
 * 被测对象是**生产挂载面**：`NovelReaderScreen`（`NovelReaderOnlinePage.tsx:353`）按
 * `OnlineReaderRoute` 的实参形状挂载（`listeningBookKey` / `listeningManager` / `prefs`），
 * 面板走生产 `ReaderListeningPanel`，听书状态机走生产 `TtsManager`。
 *
 * 覆盖面（这一条路径，且只有这一条）：
 *   ① 顶栏耳机入口 → 面板打开（`aria-label="听书模式"` → `reader-listening-panel`）；
 *   ② 面板「播放」→ `TtsManager.play` → 播放器 `start()`，且**朗读正文就是本页第一章**；
 *   ③ 本章最后一段播完 → `TtsManager` 走「无 loader」的 `completion + 1`；
 *   ④ 页面据此 `onLoadNext()`（宿主换章）→ 新章正文就绪后 `continueWith` 续播；
 *   ⑤ 续播后同一本书（`bookKey` 不变）、章节前移、仍在播，页面高亮跟到新章。
 *
 * 与相邻测试的分界（刻意不重复、也不在本文件重写核心状态）：
 *   · `tests/unit/onlineListeningContinuation.test.ts` —— 有 loader 的续章器（目录定位 /
 *     缓存命中 / 作废）。本文件**不传** `listeningContinuation`，走的是另一条
 *     `completion → onLoadNext → continueWith` 的宿主交接路径；两条路径互斥
 *     （`advance()` 里有 loader 就不动 `completion`）。
 *   · `tests/unit/onlineReaderRoute.test.tsx` —— 路由的取正文/换章/过期响应，听书入口被 mock。
 *   · `tests/unit/ttsManager*.test.ts` —— 管理器自身的片段预取与音频推进细节。
 *
 * 确定性来源：音频/网络/时钟全部走端口替身 —— `network.edge` 立即返回非空字节，
 * 播放器是 `@platform/web-mock` 的手动播放器（只有显式 `complete()` 才推进），
 * `scheduler.post` 只记账不触发。**不需要**真实音频、系统 TTS、网络或模拟器；
 * 也没有任何端口被占用（纯 jsdom + 进程内挂载）。
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TtsManager } from '@core/data/ttsManager';
import type { ListeningChapter } from '@core/data/listeningChapter';
import { SpeechSource, type NetworkSpeech } from '@core/data/networkSpeech';
import type { ComicChapter } from '@core/source/comicChapter';
import { createMockSpeechClipPlayerPort } from '@platform/web-mock/speechClipPlayer';
import type { TtsEngine } from '@platform/interfaces';
import { NovelReaderScreen } from '@ui/pages/NovelReaderOnlinePage';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

/* ── 离线章节夹具：两章，各两段，与 `\n\n` 渲染切块 / 逐行朗读切段一致 ── */

const BOOK_KEY = 'online:fixture-src:fixture-book';
const BOOK_TITLE = '听书续章验收';

const chapterOne: ComicChapter = {
  id: 'c1',
  title: '第一章 开篇',
  volume: null,
  order: 1,
  external: false,
  externalUrl: null,
};
const chapterTwo: ComicChapter = {
  id: 'c2',
  title: '第二章 续行',
  volume: null,
  order: 2,
  external: false,
  externalUrl: null,
};

const firstText = '风从山谷吹来\n\n灯还亮着';
const secondText = '第二天清晨\n\n他继续赶路';

/* ── 端口替身（只替音频/存储/调度，不替任何听书状态） ── */

function memoryPrefs() {
  const values = new Map<string, string | number | boolean>();
  return {
    getString: (key: string, fallback: string) =>
      typeof values.get(key) === 'string' ? (values.get(key) as string) : fallback,
    getInt: (key: string, fallback: number) =>
      typeof values.get(key) === 'number' ? (values.get(key) as number) : fallback,
    getBoolean: (key: string, fallback: boolean) =>
      typeof values.get(key) === 'boolean' ? (values.get(key) as boolean) : fallback,
    putString: (key: string, value: string) => void values.set(key, value),
    putInt: (key: string, value: number) => void values.set(key, value),
    putBoolean: (key: string, value: boolean) => void values.set(key, value),
    remove: (key: string) => void values.delete(key),
  };
}

function memoryFiles() {
  const paths = new Map<string, Uint8Array>();
  let counter = 0;
  return {
    async createTemp(suffix: string): Promise<string> {
      counter += 1;
      return `/cache/reader-speech/clip-${String(counter)}${suffix}`;
    },
    async write(path: string, bytes: Uint8Array): Promise<void> {
      paths.set(path, bytes);
    },
    async delete(path: string): Promise<void> {
      paths.delete(path);
    },
    async length(path: string): Promise<number> {
      return paths.get(path)?.length ?? 0;
    },
  };
}

function fakeEngine(): TtsEngine {
  return {
    async speak() {
      // Edge 路径不经过系统引擎
    },
    async stop() {},
    async pause() {},
    async resume() {},
    async getVoices() {
      return [];
    },
  };
}

interface Harness {
  readonly manager: TtsManager;
  readonly players: ReturnType<typeof createMockSpeechClipPlayerPort>;
  readonly narrated: string[];
}

function buildManager(): Harness {
  const players = createMockSpeechClipPlayerPort();
  const narrated: string[] = [];
  const holder: { manager: TtsManager | null } = { manager: null };
  const network = {
    async edge(text: string) {
      narrated.push(text);
      return new Uint8Array([1, 2, 3]);
    },
    async custom() {
      return new Uint8Array([4, 5, 6]);
    },
    async voices() {
      return [];
    },
  } as unknown as NetworkSpeech;
  const manager = new TtsManager({
    prefs: memoryPrefs(),
    network,
    engine: fakeEngine(),
    players,
    files: memoryFiles(),
    focus: { request: () => true, abandon: () => undefined },
    foreground: {
      // Android 的前台服务是独立组件：起服务后才回调 `serviceStarted`。
      start: (session: number): void => {
        queueMicrotask(() => holder.manager?.serviceStarted(session));
      },
      stop: () => undefined,
    },
    media: { setPlaying: () => undefined, setMetadata: () => undefined, setHandlers: () => undefined },
    scheduler: { post: () => ({ delayMs: 0 }), cancel: () => undefined },
    diagnostics: { record: () => undefined },
  });
  holder.manager = manager;
  // Edge 分支：不碰系统 TTS，也不联网（`network.edge` 已替身）。
  manager.selectSource(SpeechSource.Edge);
  return { manager, players, narrated };
}

/* ── 宿主：只做「换章 → 把新章 props 交回阅读器」，听书状态不在这里重写 ── */

interface HostProps {
  readonly manager: TtsManager;
  readonly onLoadNext: () => void;
}

function Host({ manager, onLoadNext }: HostProps) {
  const [chapter, setChapter] = useState<ComicChapter>(chapterOne);
  const [text, setText] = useState(firstText);
  return (
    <NovelReaderScreen
      bookTitle={BOOK_TITLE}
      chapter={chapter}
      text={text}
      loading={false}
      error={null}
      hasNextChapter={chapter.id === chapterOne.id}
      hasPrevChapter={chapter.id === chapterTwo.id}
      onBack={() => undefined}
      onRetry={() => undefined}
      onLoadPrev={() => undefined}
      onLoadNext={() => {
        onLoadNext();
        setChapter(chapterTwo);
        setText(secondText);
      }}
      listeningBookKey={BOOK_KEY}
      listeningManager={manager}
      prefs={{ ttsSpeed: 1, ttsPitch: 1 }}
    />
  );
}

/* ── 挂载工具 ── */

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function mount(node: React.ReactNode): Promise<Mounted> {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry = { host, root };
  mounted.push(entry);
  await act(async () => {
    root.render(node);
  });
  return entry;
}

function byLabel(label: string): HTMLElement {
  const node = Array.from(document.body.querySelectorAll<HTMLElement>('[aria-label]')).find(
    (element) => element.getAttribute('aria-label') === label,
  );
  if (node === undefined) throw new Error(`找不到控件：${label}`);
  return node;
}

function listeningState(manager: TtsManager): ListeningChapter | null {
  return manager.get().chapter;
}

describe('在线小说听书：章末换章后同一本书续播（生产阅读器挂载面）', () => {
  beforeEach(() => {
    // jsdom 不实现 scrollIntoView（跟随朗读会把高亮段滚进视口）。
    Element.prototype.scrollIntoView = function scrollIntoView(): void {};
  });

  afterEach(async () => {
    for (const entry of mounted.splice(0)) {
      await act(async () => {
        entry.root.unmount();
      });
      entry.host.remove();
    }
    flags.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it('耳机开面板 → 起播第一章 → 章末请求下一章 → 换章后继续朗读同一本书', async () => {
    const harness = buildManager();
    const { manager, players, narrated } = harness;
    const onLoadNext = vi.fn();
    const { host } = await mount(<Host manager={manager} onLoadNext={onLoadNext} />);

    // 0. 起播前：阅读器只有正文，没有面板。
    expect(host.textContent).toContain('风从山谷吹来');
    expect(document.body.querySelector('[data-testid="reader-listening-panel"]')).toBeNull();

    // 1. 顶栏耳机入口 → 生产听书面板打开（面板 portal 到 body，不在 host 内）。
    await act(async () => {
      byLabel('听书模式').click();
    });
    const panel = document.body.querySelector<HTMLElement>('[data-testid="reader-listening-panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain(BOOK_TITLE);
    expect(panel?.textContent).toContain(chapterOne.title);

    // 2. 面板「播放」→ 真实 TtsManager 起播；播放器真的 start()，朗读的是第一章正文。
    await act(async () => {
      byLabel('播放').click();
    });
    await vi.waitFor(() => {
      expect(manager.get().playing).toBe(true);
      expect(players.players.length).toBeGreaterThan(0);
    });
    // 播放器真的被喂了一段音频并起播（`start()` 的调用次数是内部时序，不作为契约）。
    expect(players.players[0]?.started.length).toBeGreaterThan(0);
    expect(players.players[0]?.sources.length).toBe(1);
    expect(narrated[0]).toBe('风从山谷吹来');
    expect(listeningState(manager)?.bookKey).toBe(BOOK_KEY);
    expect(listeningState(manager)?.chapterKey).toBe(chapterOne.id);
    // 归属判定通过：顶栏换成「正在播」并把高亮打到当前朗读段。
    expect(byLabel('听书模式').getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector("[data-listening='spoken']")?.textContent).toBe('风从山谷吹来');

    // 3. 播完本章（两段）：第一段播完推进到第二段，第二段播完触发章末。
    await act(async () => {
      players.players[0]?.complete();
    });
    await vi.waitFor(() => {
      expect(players.players.length).toBeGreaterThanOrEqual(2);
      expect(manager.get().paragraph).toBe(1);
    });
    await act(async () => {
      players.players[1]?.complete();
    });

    // 4. 章末：页面只请求一次下一章，并且请求时管理器仍归属本书、仍在播
    //    （`finished` / `awaitingChapter` 是换章前的一瞬，随后就被 `continueWith` 消费掉 ——
    //     断言可观察的结果，不断言这个中间态）。
    await vi.waitFor(() => {
      expect(onLoadNext).toHaveBeenCalledTimes(1);
      expect(listeningState(manager)?.chapterKey).toBe(chapterTwo.id);
    });
    expect(listeningState(manager)?.bookKey).toBe(BOOK_KEY);

    // 5. 新章正文就绪 → `continueWith`：同一本书、下一章、从第 0 段继续朗读。
    await vi.waitFor(() => {
      expect(listeningState(manager)?.chapterKey).toBe(chapterTwo.id);
      expect(manager.get().playing).toBe(true);
      expect(manager.get().paragraph).toBe(0);
    });
    expect(listeningState(manager)?.bookKey).toBe(BOOK_KEY);
    expect(listeningState(manager)?.bookTitle).toBe(BOOK_TITLE);
    expect(listeningState(manager)?.title).toBe(chapterTwo.title);
    // 续播确实又起了一个播放器，且读的是第二章正文。
    await vi.waitFor(() => {
      expect(players.players.length).toBeGreaterThanOrEqual(3);
    });
    expect(narrated).toContain('第二天清晨');
    expect(players.players.at(-1)?.sources.length).toBe(1);

    // 6. 阅读器跟着换章并保持朗读归属：新章正文可见、高亮落在新章第一段。
    await vi.waitFor(() => {
      expect(host.textContent).toContain('第二天清晨');
    });
    expect(host.textContent).not.toContain('风从山谷吹来');
    expect(host.querySelector("[data-listening='spoken']")?.textContent).toBe('第二天清晨');
    expect(byLabel('听书模式').getAttribute('aria-pressed')).toBe('true');
    // 面板未被关掉：同一本书的标题、当前章已切到第二章。
    expect(panel?.textContent).toContain(BOOK_TITLE);
    expect(panel?.textContent).toContain(chapterTwo.title);

    await act(async () => {
      manager.release();
    });
  });
});

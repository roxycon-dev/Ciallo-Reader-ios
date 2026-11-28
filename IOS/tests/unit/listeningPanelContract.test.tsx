/**
 * listeningPanelContract.test.tsx —— 听书面板（`ReaderListeningPanel.tsx`）的接线回归。
 *
 * 本文件锁三处「面板与 Kotlin 不一致」的真 bug：
 *
 *  ① **段落间隔点了会重播当前片段**（Kotlin 只是写 `manager.gapMillis`）：
 *     `ReaderListeningPanel.kt:224-227` 只做 `gap = ms; manager.gapMillis = ms`，
 *     `gapMillis` 的 setter（`TtsManager.kt:105-116`）自己不重启朗读；而 TS 面板原先在
 *     `onClick` 里顺手调 `manager.setSpeech(speed, pitch)` —— 那会走 `restartSpeech()`，
 *     用户只想改间隔，却听到当前这一片被重新合成、重新起播。
 *
 *  ② **换章后滑条漂在上一章的偏移上**（Kotlin `remember(target)` 随 target 复位）：
 *     React 的 `useState` 没有这个语义，换章后 `selected` 仍取旧 preview，
 *     滑条 `value` 会超出新章的 `max`，松手还会拿越界下标去 `manager.seek`。
 *
 *  ③ **非系统语音也显示「管理系统语音」**（Kotlin L186 只在 `System` 下给这个按钮）：
 *     它开的是 Android 的 TTS 安装 / 设置页，对 Edge / 自定义语音毫无意义。
 *
 * 口径：涉及 Kotlin 事实的断言一律经 `androidReference()` 真读原文；
 * 涉及 TS 行为的断言跑真组件 + 假管理器（无 DOM 音频、无网络）。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { createListeningState, type ListeningChapter } from '@core/data/listeningChapter';
import type { EdgeVoice, SpeechSource } from '@core/data/networkSpeech';
import type { ListeningPanelManager, ListeningSystemVoice } from '@ui/reader/readerListeningPanel';
import { ReaderListeningPanel } from '@ui/components/reader/ReaderListeningPanel';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
flags.IS_REACT_ACT_ENVIRONMENT = true;

/* ══════════════════ Kotlin 权威（只读） ══════════════════ */

function kotlinData(name: string): string {
  return readFileSync(androidReference(`app/src/main/java/com/example/data/${name}`), 'utf8');
}

function kotlinPanel(): string {
  return readFileSync(androidReference('app/src/main/java/com/example/ui/reader/ReaderListeningPanel.kt'), 'utf8');
}

const KT_TTS = kotlinData('TtsManager.kt');
const KT_PANEL = kotlinPanel();

function chapterOf(bookKey: string, chapterKey: string, lines: readonly string[]): ListeningChapter {
  let offset = 0;
  return {
    bookKey,
    chapterKey,
    bookTitle: '面板契约',
    title: chapterKey,
    paragraphs: lines.map((text) => {
      const start = offset;
      offset += text.length + 1;
      return { text, start, end: start + text.length };
    }),
  };
}

interface ManagerLog {
  readonly calls: string[];
}

/** 面板用到的管理器面：只记调用，不碰任何真实状态机。 */
function fakeManager(log: ManagerLog, overrides: Partial<ListeningPanelManager> = {}): ListeningPanelManager {
  const record = (name: string) => () => void log.calls.push(name);
  const base: ListeningPanelManager = {
    gapMillis: 0,
    voiceName: '',
    source: 'System' as SpeechSource,
    edgeVoice: '',
    customService: { url: '', token: '', model: 'tts-1', voice: 'alloy' },
    prepare: record('prepare'),
    savedParagraph: () => null,
    availableEdgeVoices: async (): Promise<readonly EdgeVoice[]> => [],
    availableVoices: (): readonly ListeningSystemVoice[] => [],
    selectEdgeVoice: (name: string) => void log.calls.push(`selectEdgeVoice:${name}`),
    selectVoice: (name: string) => void log.calls.push(`selectVoice:${name}`),
    selectSource: (source: SpeechSource) => void log.calls.push(`selectSource:${source}`),
    configureCustomVoice: record('configureCustomVoice'),
    setSpeech: (speed: number, pitch: number) => void log.calls.push(`setSpeech:${String(speed)}:${String(pitch)}`),
    moveParagraph: (delta: number) => void log.calls.push(`moveParagraph:${String(delta)}`),
    skipSeconds: (seconds: number) => void log.calls.push(`skipSeconds:${String(seconds)}`),
    seek: (paragraph: number) => void log.calls.push(`seek:${String(paragraph)}`),
    setTimer: (minutes: number) => void log.calls.push(`setTimer:${String(minutes)}`),
    pause: record('pause'),
    stop: record('stop'),
  };
  return { ...base, ...overrides };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
  localStorage.clear();
});

interface MountOptions {
  readonly manager: ListeningPanelManager;
  readonly chapter: ListeningChapter | null;
  readonly state?: ReturnType<typeof createListeningState>;
}

async function mount(options: MountOptions): Promise<void> {
  await act(async () => {
    root?.render(
      <ReaderListeningPanel
        manager={options.manager}
        state={options.state ?? createListeningState({ chapter: options.chapter })}
        chapter={options.chapter}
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
}

/** 面板 portal 到 body；按可访问名找按钮。 */
function button(label: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll('button')].find(
    (element) => element.getAttribute('aria-label') === label || element.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`找不到按钮：${label}`);
  return found as HTMLButtonElement;
}

function hasButton(label: string): boolean {
  return [...document.body.querySelectorAll('button')].some(
    (element) => element.getAttribute('aria-label') === label || element.textContent?.trim() === label,
  );
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

async function openSettings(): Promise<void> {
  await click(button('播放设置'));
}

/* ══════════════════ ① 段落间隔不得重启朗读 ══════════════════ */

describe('段落间隔：只落存储，不重启朗读', () => {
  it('Kotlin 侧是 `gap = ms; manager.gapMillis = ms`，且 gap setter 不调用 restartSpeech', () => {
    expect(KT_PANEL).toContain('gap = ms');
    expect(KT_PANEL).toContain('manager.gapMillis = ms');
    // gap setter 的原文里没有 restartSpeech（它只 removeCallbacks / postDelayed / linkNextPlayer）。
    const setterStart = KT_TTS.indexOf('var gapMillis: Int');
    expect(setterStart).toBeGreaterThan(-1);
    const setterBody = KT_TTS.slice(setterStart, setterStart + 700);
    expect(setterBody).toContain('handler.postDelayed(scheduled, interval.toLong())');
    expect(setterBody).toContain('linkNextPlayer()');
    expect(setterBody).not.toContain('restartSpeech');
  });

  it('点击四个间隔选项都不调用 setSpeech（否则会重播当前片段）', async () => {
    const log: ManagerLog = { calls: [] };
    await mount({ manager: fakeManager(log), chapter: chapterOf('book:a', 'c1', ['第一段。', '第二段。']) });
    await openSettings();

    for (const label of ['无', '0.5s', '1.0s', '2.0s']) {
      await click(button(label));
    }

    expect(log.calls.filter((call) => call.startsWith('setSpeech'))).toEqual([]);
  });

  it('语速滑块的提交仍然走 setSpeech（这条不能被上面的修复带偏）', async () => {
    const log: ManagerLog = { calls: [] };
    await mount({ manager: fakeManager(log), chapter: chapterOf('book:a', 'c1', ['第一段。', '第二段。']) });
    await openSettings();

    const speedSlider = [...document.body.querySelectorAll('input[type="range"]')].find(
      (element) => element.getAttribute('aria-label') === '语速',
    );
    expect(speedSlider).toBeDefined();
    await act(async () => {
      speedSlider?.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
    });
    expect(log.calls.some((call) => call.startsWith('setSpeech'))).toBe(true);
  });
});

/* ══════════════════ ② 换章复位预览游标 ══════════════════ */

describe('换章：滑条预览随 target 复位（Kotlin `remember(target)`）', () => {
  it('Kotlin 用 `remember(target)` 记住 preview / queued —— 换 target 即复位', () => {
    expect(KT_PANEL).toContain('var preview by remember(target) { mutableStateOf<Int?>(null) }');
    expect(KT_PANEL).toContain('var queued by remember(target) { mutableStateOf<Int?>(null) }');
  });

  it('拖动预览后换到更短的章：滑条 value 回到当前段，不再越界', async () => {
    const log: ManagerLog = { calls: [] };
    const manager = fakeManager(log);
    const long = chapterOf('book:a', 'c1', ['一。', '二。', '三。', '四。', '五。']);
    await mount({ manager, chapter: long });

    const progress = (): HTMLInputElement => {
      const found = document.body.querySelector<HTMLInputElement>('input.rlp__progress');
      if (found === null) throw new Error('找不到进度滑条');
      return found;
    };
    // 拖到最右（第 5 段 → preview = 4）。
    await act(async () => {
      const slider = progress();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(slider, '1');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // 前置条件：拖动真的生效了（preview = 4 ⇒ value = 1）。少了这条，下面的
    // 「换章后回到 0」会因为「根本没拖过」而空过。
    expect(Number(progress().value)).toBe(1);

    // 换到只有两段的新章。
    const short = chapterOf('book:a', 'c2', ['甲。', '乙。']);
    await mount({ manager, chapter: short, state: createListeningState({ chapter: short }) });

    // 复位前：selected 仍是 4，`progressValue(4, last=1)` = 4 —— 远超 max=1。
    // 复位后：selected = paragraph = 0 ⇒ value = 0。
    expect(Number(progress().value)).toBe(0);
    expect(Number(progress().value)).toBeLessThanOrEqual(1);

    // 松手提交不该拿越界下标去 seek。
    await act(async () => {
      progress().dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    expect(log.calls.filter((call) => call.startsWith('seek:'))).toEqual([]);
  });
});

/* ══════════════════ ③ 管理系统语音只在系统语音下出现 ══════════════════ */

describe('错误区的「管理系统语音」只在 provider = System 时出现', () => {
  const failing = createListeningState({ chapter: null, error: '朗读引擎初始化失败' });

  it('Kotlin 侧这个按钮在 `provider == SpeechSource.System` 判据之内', () => {
    expect(KT_PANEL).toContain('if (provider == SpeechSource.System) PullOutTextButton(onClick = {');
    expect(KT_PANEL).toContain('Text(tr("管理系统语音"))');
  });

  it('系统语音：有错误就给出入口', async () => {
    const log: ManagerLog = { calls: [] };
    await mount({ manager: fakeManager(log, { source: 'System' }), chapter: null, state: failing });
    expect(hasButton('管理系统语音')).toBe(true);
  });

  it('Edge / 自定义语音：不出现该入口', async () => {
    const custom: ManagerLog = { calls: [] };
    await mount({ manager: fakeManager(custom, { source: 'Custom' }), chapter: null, state: failing });
    expect(hasButton('管理系统语音')).toBe(false);

    const edge: ManagerLog = { calls: [] };
    await mount({ manager: fakeManager(edge, { source: 'Edge' }), chapter: null, state: failing });
    expect(hasButton('管理系统语音')).toBe(false);
  });

  it('错误文案本身仍然照常显示（不是把整块藏起来）', async () => {
    const log: ManagerLog = { calls: [] };
    await mount({ manager: fakeManager(log, { source: 'Custom' }), chapter: null, state: failing });
    expect(document.body.textContent).toContain('朗读引擎初始化失败');
  });
});

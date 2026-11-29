/**
 * listeningPanelStateFilters.test.tsx —— 听书面板「每个状态该出现哪些控件」的回归。
 *
 * 权威只有一份：`ui/reader/ReaderListeningPanel.kt`（经 `androidReference()` 真读原文）。
 * 本文件锁四组「看着像对、其实与 Kotlin 不同」的行为：
 *
 *  ① **两个搜索框是两个 `remember`**（L286 / L315）：Edge 与系统音色各自一份 `filter`，
 *     互不影响；关掉音色区（`voices = false`）时随子树退出组合而销毁，再打开是空串。
 *     合用一个 `filter` 会让「在 Edge 里搜 ja」把系统音色列表也一起过滤成日语。
 *
 *  ② **重试在线音色不清空已加载列表**（L93-96 只置 loading/error，`edgeVoices` 原样留着）。
 *
 *  ③ **最外层状态分支是 `buffering`**（L161）：`buffering != null` 压过
 *     `preparing` / `playing` / `finished`，文案由 `tr(state.buffering)` 直接翻译。
 *
 *  ④ **禁用规则**（L170-181）：四个按钮各有判据；`play` 只看 `count > 0`，
 *     其余三个都先要求 `state.chapter != null`。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { createListeningState, type ListeningChapter, type ListeningState } from '@core/data/listeningChapter';
import type { EdgeVoice, SpeechSource } from '@core/data/networkSpeech';
import type { ListeningPanelManager, ListeningSystemVoice } from '@ui/reader/readerListeningPanel';
import { ReaderListeningPanel } from '@ui/components/reader/ReaderListeningPanel';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
flags.IS_REACT_ACT_ENVIRONMENT = true;

const KT_PANEL = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/ReaderListeningPanel.kt'),
  'utf8',
);

function chapterOf(bookKey: string, chapterKey: string, lines: readonly string[]): ListeningChapter {
  let offset = 0;
  return {
    bookKey,
    chapterKey,
    bookTitle: '面板状态契约',
    title: chapterKey,
    paragraphs: lines.map((text) => {
      const start = offset;
      offset += text.length + 1;
      return { text, start, end: start + text.length };
    }),
  };
}

const EDGE_ONLINE: readonly EdgeVoice[] = [
  { name: 'ja-JP-KeitaNeural', locale: 'ja-JP', label: 'Keita' },
  { name: 'en-US-AriaNeural', locale: 'en-US', label: 'Aria' },
];

const SYSTEM_VOICES: readonly ListeningSystemVoice[] = [
  { name: 'sys-zh', localeDisplayName: '中文（中国）', languageTag: 'zh-CN', isNetworkConnectionRequired: false },
  { name: 'sys-ja', localeDisplayName: '日本語', languageTag: 'ja-JP', isNetworkConnectionRequired: false },
];

interface ManagerLog {
  readonly calls: string[];
}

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

async function mount(options: {
  readonly manager: ListeningPanelManager;
  readonly chapter: ListeningChapter | null;
  readonly state?: ListeningState;
}): Promise<void> {
  const chapter = options.chapter;
  await act(async () => {
    root?.render(
      <ReaderListeningPanel
        manager={options.manager}
        state={options.state ?? createListeningState({ chapter })}
        chapter={chapter}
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

/**
 * 面板本地状态（`settings` / `voices` / 两个 `filter`）在各用例之间必须真的重置 ——
 * 同一个 `root` 上再 `render` 是**复用**同一个组件实例，`useState` 会留着上一轮的值
 * （例如 `settings` 仍为 true，「播放设置」按钮已变成「收起播放设置」）。
 * Kotlin 侧每次进面板都是新的 `remember`，所以这里换一个新的 root。
 */
async function remount(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
}

function buttons(): HTMLButtonElement[] {
  return [...document.body.querySelectorAll('button')];
}

function named(label: string): HTMLButtonElement | null {
  return (
    buttons().find(
      (element) => element.getAttribute('aria-label') === label || element.textContent?.trim() === label,
    ) ?? null
  );
}

function mustHave(label: string): HTMLButtonElement {
  const found = named(label);
  if (found === null) throw new Error(`找不到按钮：${label}`);
  return found;
}

/**
 * 1.6.11 的音色行是 `VoicePickerRow`：`<div role="button">` 里两段文本
 * （label + detail），**不是** `<button>`，文本也不再是「Aria · en-US」这种单串。
 * 所以用这个 helper 按「两段拼接后的文本」找行。
 */
function voiceRow(label: string, detail: string): HTMLElement | null {
  const wanted = `${label}${detail}`;
  const rows = [...document.body.querySelectorAll<HTMLElement>('[role="button"]')];
  return rows.find((element) => element.textContent === wanted) ?? null;
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

/**
 * 音色搜索框。1.6.11 把两个内联搜索框合并进 `VoicePickerDialog` 的**一个**输入框
 * （Kotlin 删掉了 L286 / L315 两处 `var filter by remember`），所以这里恒取唯一那个。
 */
function searchInputs(): HTMLInputElement[] {
  return [...document.body.querySelectorAll<HTMLInputElement>('input[type="search"]')];
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function openSettings(): Promise<void> {
  await click(mustHave('播放设置'));
}

/* ══════════════════ ① 音色列表搬进独立全屏选择器（1.6.11） ══════════════════ */

describe('音色列表：1.6.11 搬进独立全屏选择器，`filter` 归 VoicePickerDialog 自己管', () => {
  it('Kotlin 侧的两个内联 `var filter by remember` 已随内联列表一起删除', () => {
    // 1.6.9 时这里是 2（Edge 一块、System 一块）；1.6.11 把两块
    // `AnimatedVisibility(voices && provider == …)` 整段换成 `VoicePickerDialog(…)`，
    // 搜索框只剩选择器内部那一个（由 `voicePickerModel.filterVoiceRows` 承载）。
    const occurrences = KT_PANEL.split('var filter by remember { mutableStateOf("") }').length - 1;
    expect(occurrences).toBe(0);
    // 两个旧的可见性判据也不该再出现在面板里
    expect(KT_PANEL).not.toContain('voices && provider == SpeechSource.Edge');
    expect(KT_PANEL).not.toContain('voices && provider == SpeechSource.System');
    // 取而代之的是独立选择器 + 新的开关状态
    expect(KT_PANEL).toContain('VoicePickerDialog(');
    expect(KT_PANEL).toContain('var voicePicker by remember { mutableStateOf(false) }');
  });

  it('Edge 列表按选择器里的搜索框过滤', async () => {
    const log: ManagerLog = { calls: [] };
    const manager = fakeManager(log, {
      source: 'Edge',
      availableEdgeVoices: async () => EDGE_ONLINE,
    });
    await mount({ manager, chapter: chapterOf('book:a', 'c1', ['甲。', '乙。']) });
    await openSettings();
    await click(mustHave('选择音色'));

    // 前置条件：在线音色真的落到了列表里（否则下面的过滤断言会空过）
    expect(voiceRow('Aria', 'en-US')).not.toBeNull();

    const [edgeSearch] = searchInputs();
    expect(edgeSearch).toBeDefined();
    await typeInto(edgeSearch!, 'ja');

    expect(voiceRow('Keita', 'ja-JP')).not.toBeNull();
    expect(voiceRow('Aria', 'en-US')).toBeNull();
  });

  it('切到系统语音后，Edge 的搜索关键词不会带过去（选择器每次重开都是空串）', async () => {
    const log: ManagerLog = { calls: [] };
    const manager = fakeManager(log, {
      source: 'Edge',
      engineReady: true,
      availableEdgeVoices: async () => EDGE_ONLINE,
      availableVoices: () => SYSTEM_VOICES,
    } as Partial<ListeningPanelManager>);
    await mount({
      manager,
      chapter: chapterOf('book:a', 'c1', ['甲。', '乙。']),
      state: createListeningState({ chapter: chapterOf('book:a', 'c1', ['甲。', '乙。']), engineReady: true }),
    });
    await openSettings();
    await click(mustHave('选择音色'));

    const [edgeSearch] = searchInputs();
    await typeInto(edgeSearch!, 'ja');
    // Edge 侧确实被过滤了
    expect(voiceRow('Aria', 'en-US')).toBeNull();

    // 关掉选择器再切到系统语音。Kotlin L244-248 会同时 `voices = false`；
    // `VoicePickerDialog` 的 `filter` 是它自己的 `remember`，重开就是新的空串。
    await click(mustHave('关闭'));
    await click(mustHave('系统语音'));
    await click(mustHave('选择音色'));

    // 系统列表完整（没被 Edge 的 'ja' 过滤掉中文）
    expect(voiceRow('中文（中国）', 'sys-zh')).not.toBeNull();
    expect(voiceRow('日本語', 'sys-ja')).not.toBeNull();
    // 新选择器的搜索框是空的
    const [systemSearch] = searchInputs();
    expect(systemSearch?.value).toBe('');
  });
});

/* ══════════════════ ② 重试不清空已加载列表 ══════════════════ */

describe('重试在线音色：列表在 loading 期间原样保留（L93-96）', () => {
  it('Kotlin 只置 loading / error，`edgeVoices` 到 promise 回来才覆盖', () => {
    expect(KT_PANEL).toContain('edgeLoading = true');
    expect(KT_PANEL).toContain('edgeError = false');
    // `edgeVoices = …` 在 try 里（加载完成后），不在开头
    const block = KT_PANEL.slice(KT_PANEL.indexOf('LaunchedEffect(voices, provider, edgeRetry)'));
    const body = block.slice(0, block.indexOf('val target'));
    expect(body.indexOf('edgeLoading = true')).toBeLessThan(body.indexOf('edgeVoices = manager.availableEdgeVoices()'));
  });

  it('第一次成功后再点重试，列表不会在飞行中变空', async () => {
    const log: ManagerLog = { calls: [] };
    let resolveSecond: ((voices: readonly EdgeVoice[]) => void) | null = null;
    let call = 0;
    const manager = fakeManager(log, {
      source: 'Edge',
      availableEdgeVoices: () => {
        call += 1;
        if (call === 1) return Promise.resolve(EDGE_ONLINE);
        return new Promise<readonly EdgeVoice[]>((resolve) => {
          resolveSecond = resolve;
        });
      },
    });
    await mount({ manager, chapter: chapterOf('book:a', 'c1', ['甲。', '乙。']) });
    await openSettings();
    await click(mustHave('选择音色'));

    expect(voiceRow('Aria', 'en-US')).not.toBeNull();

    /**
     * 重开音色区触发第二次拉取：Kotlin 的 `LaunchedEffect(voices, provider, edgeRetry)`
     * 会在 `voices` 从 false 翻回 true 时重跑，`edgeVoices` 原样留着，只置
     * `edgeLoading = true` / `edgeError = false`（L93-94）。所以飞行中列表不该变空。
     */
    await click(mustHave('关闭'));
    await click(mustHave('选择音色'));

    // 第二次仍在飞行中：Kotlin 的 `edgeVoices` 保留上一批，四款内置 + 在线两项都还在。
    expect(voiceRow('Aria', 'en-US')).not.toBeNull();
    expect(voiceRow('晓晓', 'zh-CN')).not.toBeNull();
    // 且进度条确实在（证明这一帧是 loading 态，不是已经落定）。
    // 1.6.11 的进度条搬进了 `VoicePickerDialog`（`role="progressbar"`），
    // 不再是面板里的 `.rlp__loading`。
    expect(document.body.querySelector('[role="progressbar"]')).not.toBeNull();

    await act(async () => {
      resolveSecond?.(EDGE_ONLINE);
    });
    expect(voiceRow('Aria', 'en-US')).not.toBeNull();
  });
});

/* ══════════════════ ③ 最外层状态分支是 buffering ══════════════════ */

describe('状态文案：`buffering` 是最外层分支（L161）', () => {
  it('Kotlin 的 if 链以 `state.buffering != null` 开头', () => {
    expect(KT_PANEL).toContain(
      'Text(if (state.buffering != null) tr(state.buffering) else if (state.preparing) tr("正在准备语音")',
    );
  });

  it('四个状态各自出对应文案，且 buffering 压过其余三个', async () => {
    const chapter = chapterOf('book:a', 'c1', ['甲。']);
    const cases: readonly [Partial<ListeningState>, string][] = [
      [{ buffering: '正在加载下一章', preparing: true, playing: true }, '正在加载下一章'],
      [{ buffering: '正在准备语音' }, '正在准备语音'],
      [{ preparing: true }, '正在准备语音'],
      [{ playing: true }, '朗读中'],
      [{ finished: true, chapter }, '本章已播完'],
      [{ chapter }, '可续听'],
    ];
    for (const [overrides, expected] of cases) {
      const log: ManagerLog = { calls: [] };
      await mount({
        manager: fakeManager(log),
        chapter,
        state: createListeningState({ chapter, ...overrides }),
      });
      const status = document.body.querySelector('.rlp__status');
      expect(status?.textContent, `${JSON.stringify(overrides)} 的状态文案`).toBe(expected);
    }
  });
});

/* ══════════════════ ④ 禁用规则 ══════════════════ */

describe('禁用规则：四个按钮各自的判据（L169-181）', () => {
  it('Kotlin 原文的四个 enabled 表达式', () => {
    expect(KT_PANEL).toContain('enabled = state.chapter != null && paragraph > 0');
    expect(KT_PANEL).toContain('enabled = state.chapter != null && !state.finished');
    expect(KT_PANEL).toContain('enabled = count > 0');
    expect(KT_PANEL).toContain('enabled = state.chapter != null && paragraph < last');
  });

  it('没有活动章节：四键里只有播放键可点（play 只看 count > 0）', async () => {
    const log: ManagerLog = { calls: [] };
    const chapter = chapterOf('book:a', 'c1', ['甲。', '乙。']);
    // state.chapter === null ⇒ previous / ±15 / next 全部禁用；play 仍可点
    await mount({ manager: fakeManager(log), chapter, state: createListeningState({ chapter: null }) });

    expect(mustHave('上一段').disabled).toBe(true);
    expect(mustHave('后退 15 秒').disabled).toBe(true);
    expect(mustHave('前进 15 秒').disabled).toBe(true);
    expect(mustHave('下一段').disabled).toBe(true);
    // 没有 state.chapter、也没 finished ⇒ 可访问名是「播放」；play 只看 count > 0，所以可点
    expect(mustHave('播放').disabled).toBe(false);
  });

  it('段落边界：第 0 段时「上一段」禁用、最后一段时「下一段」禁用', async () => {
    const log: ManagerLog = { calls: [] };
    const chapter = chapterOf('book:a', 'c1', ['甲。', '乙。', '丙。']);
    await mount({
      manager: fakeManager(log),
      chapter,
      state: createListeningState({ chapter, paragraph: 0 }),
    });
    expect(mustHave('上一段').disabled).toBe(true);
    expect(mustHave('下一段').disabled).toBe(false);

    await mount({
      manager: fakeManager(log),
      chapter,
      state: createListeningState({ chapter, paragraph: 2 }),
    });
    expect(mustHave('上一段').disabled).toBe(false);
    expect(mustHave('下一段').disabled).toBe(true);
  });

  it('finished：±15 秒禁用，章节仍在所以「上一段 / 下一段」按段落判据决定', async () => {
    const log: ManagerLog = { calls: [] };
    const chapter = chapterOf('book:a', 'c1', ['甲。', '乙。']);
    await mount({
      manager: fakeManager(log),
      chapter,
      state: createListeningState({ chapter, paragraph: 1, finished: true }),
    });
    expect(mustHave('后退 15 秒').disabled).toBe(true);
    expect(mustHave('前进 15 秒').disabled).toBe(true);
    // paragraph=1 === last ⇒ 下一段禁用；paragraph>0 ⇒ 上一段可点
    expect(mustHave('下一段').disabled).toBe(true);
    expect(mustHave('上一段').disabled).toBe(false);
  });

  it('空段落章节：播放键禁用（`count > 0`），「从阅读位置听起」也禁用', async () => {
    const log: ManagerLog = { calls: [] };
    const empty = chapterOf('book:a', 'c1', []);
    await mount({ manager: fakeManager(log), chapter: empty, state: createListeningState({ chapter: empty }) });
    // state.chapter != null 且未结束 ⇒ 可访问名是「继续听书」（L173-174），不是「播放」
    expect(mustHave('继续听书').disabled).toBe(true);
    expect(mustHave('从阅读位置听起').disabled).toBe(true);
    // 「停止听书」只看 state.chapter（这里非空 ⇒ 可点）
    expect(mustHave('停止听书').disabled).toBe(false);
  });

  it('「选择音色」在 System 且引擎未就绪时禁用；Edge 恒可点（L269-270）', async () => {
    expect(KT_PANEL).toContain('enabled = provider == SpeechSource.Edge || state.engineReady');

    const system: ManagerLog = { calls: [] };
    await remount();
    await mount({
      manager: fakeManager(system, { source: 'System' }),
      chapter: chapterOf('book:a', 'c1', ['甲。', '乙。']),
      state: createListeningState({ engineReady: false }),
    });
    await openSettings();
    expect(mustHave('选择音色').disabled).toBe(true);

    const edge: ManagerLog = { calls: [] };
    await remount();
    await mount({
      manager: fakeManager(edge, { source: 'Edge' }),
      chapter: chapterOf('book:a', 'c1', ['甲。', '乙。']),
      state: createListeningState({ engineReady: false }),
    });
    await openSettings();
    expect(mustHave('选择音色').disabled).toBe(false);
  });
});

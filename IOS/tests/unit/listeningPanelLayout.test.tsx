/**
 * listeningPanelLayout.test.tsx —— 听书面板的「外壳几何 + 文案口径」。
 *
 * 与 `listeningPanelStateFilters.test.tsx` 分工：那个测**每个状态出哪些控件**，
 * 这个测**面板本身长什么样、说什么话**。
 *
 * 三组断言都对着 `androidReference()` 真读的 Kotlin 原文：
 *
 *  ① **面板高度是 640dp，且只有一道**。`ReaderListeningPanel.kt:119` 的
 *     `heightIn(max = 640.dp)` 挂在滚动列上；Kotlin 的 `WenkuSheetSurface` 自己没有
 *     高度上限，所以 640 是「内容区」的上限，`ReaderSheet` 的 86vh/720px 是「壳」的上限。
 *
 *  ② **文案逐字**：进度行 `"N / M 段"` / `"本章没有可朗读的正文"`、状态行五路、
 *     摘要卡标题、播放键三分支、定时器三态 —— 每条都先在 Kotlin 原文里找到再比对渲染结果。
 *
 *  ③ **`−15` 用的是 U+2212（真减号）**：Kotlin `Text("−15")` 不是 ASCII 的 `-`。
 *     这条最容易在重构时被「顺手规范化」成 `-15`，两端字形宽度不同。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { androidReference } from '../helpers/androidReference';
import { createListeningState, type ListeningChapter } from '@core/data/listeningChapter';
import type { EdgeVoice, SpeechSource } from '@core/data/networkSpeech';
import type { ListeningPanelManager, ListeningSystemVoice } from '@ui/reader/readerListeningPanel';
import {
  LISTENING_PANEL_MAX_HEIGHT_DP,
  LISTENING_PANEL_PADDING,
  ReaderListeningPanel,
} from '@ui/components/reader/ReaderListeningPanel';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
flags.IS_REACT_ACT_ENVIRONMENT = true;

const KT_PANEL = readFileSync(
  androidReference('app/src/main/java/com/example/ui/reader/ReaderListeningPanel.kt'),
  'utf8',
);
const KT_STRINGS = readFileSync(androidReference('app/src/main/java/com/example/i18n/Strings.kt'), 'utf8');
const CSS = readFileSync('src/styles/readerListeningPanel.css', 'utf8');

function chapterOf(bookKey: string, chapterKey: string, lines: readonly string[]): ListeningChapter {
  let offset = 0;
  return {
    bookKey,
    chapterKey,
    bookTitle: '面板几何契约',
    title: chapterKey,
    paragraphs: lines.map((text) => {
      const start = offset;
      offset += text.length + 1;
      return { text, start, end: start + text.length };
    }),
  };
}

function fakeManager(overrides: Partial<ListeningPanelManager> = {}): ListeningPanelManager {
  const base: ListeningPanelManager = {
    gapMillis: 0,
    voiceName: '',
    source: 'System' as SpeechSource,
    edgeVoice: '',
    customService: { url: '', token: '', model: 'tts-1', voice: 'alloy' },
    prepare: () => undefined,
    savedParagraph: () => null,
    availableEdgeVoices: async (): Promise<readonly EdgeVoice[]> => [],
    availableVoices: (): readonly ListeningSystemVoice[] => [],
    selectEdgeVoice: () => undefined,
    selectVoice: () => undefined,
    selectSource: () => undefined,
    configureCustomVoice: () => undefined,
    setSpeech: () => undefined,
    moveParagraph: () => undefined,
    skipSeconds: () => undefined,
    seek: () => undefined,
    setTimer: () => undefined,
    pause: () => undefined,
    stop: () => undefined,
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
  localStorage.clear();
});

async function mount(chapter: ListeningChapter | null, state = createListeningState({ chapter })): Promise<void> {
  await act(async () => {
    root?.render(
      <ReaderListeningPanel
        manager={fakeManager()}
        state={state}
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

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  });
}

function button(label: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll('button')].find(
    (element) => element.getAttribute('aria-label') === label || element.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`找不到按钮：${label}`);
  return found as HTMLButtonElement;
}

/* ══════════════════ ① 面板高度 ══════════════════ */

describe('面板高度：640dp 只落一次（L119）', () => {
  it('Kotlin 把 `heightIn(max = 640.dp)` 写在滚动列上，padding 是 22/22/18（L119-120）', () => {
    expect(KT_PANEL).toContain('Column(Modifier.fillMaxWidth().heightIn(max = 640.dp).verticalScroll(rememberScrollState())');
    expect(KT_PANEL).toContain('.padding(start = 22.dp, end = 22.dp, bottom = 18.dp)');
  });

  it('导出的常量与 Kotlin 数值一致', () => {
    expect(LISTENING_PANEL_MAX_HEIGHT_DP).toBe(640);
    expect(LISTENING_PANEL_PADDING).toEqual({ start: 22, end: 22, bottom: 18 });
  });

  it('CSS 的 `.rlp` 是唯一的 640px 上限来源，且没有第二处 max-height 叠加', () => {
    expect(CSS).toContain('max-height: 640px');
    // 整个文件里 max-height 只出现这一次（叠两层会把面板压得更矮）
    expect(CSS.split('max-height:').length - 1).toBe(1);
    // 左右内边距 22px 也只写一次
    expect(CSS).toContain('padding: 0 22px 18px');
  });

  it('`ReaderSheet` 的壳上限与列的 640 是两道不同的上限，不是同一个值', () => {
    const sheetCss = readFileSync('src/styles/wenku.css', 'utf8');
    expect(sheetCss).toContain('max-height: min(86vh, 720px)');
    expect(LISTENING_PANEL_MAX_HEIGHT_DP).not.toBe(720);
  });
});

/* ══════════════════ ② 进度行与状态文案 ══════════════════ */

describe('进度行与状态行文案（L159-163）', () => {
  it('进度行三分支：≥1 段给 `N / M 段`，0 段给空正文提示', async () => {
    expect(KT_PANEL).toContain('if (count > 0) "${selected + 1} / $count ${tr("段")}" else tr("本章没有可朗读的正文")');

    await mount(chapterOf('book:a', 'c1', ['甲。', '乙。', '丙。']), createListeningState({ paragraph: 0 }));
    expect(document.body.querySelector('.rlp__progress-text')?.textContent).toBe('1 / 3 段');

    // 换一个 root 让本地游标复位
    await act(async () => root?.unmount());
    host?.remove();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await mount(chapterOf('book:a', 'c1', []), createListeningState({ chapter: null }));
    expect(document.body.querySelector('.rlp__progress-text')?.textContent).toBe('本章没有可朗读的正文');
  });

  it('摘要卡：章名 + 当前段摘录，且摘录随 selected 走（L136-143）', async () => {
    expect(KT_PANEL).toContain('val excerpt = target?.paragraphs?.getOrNull(selected)?.text');
    const chapter = chapterOf('book:a', 'c1', ['第一段正文。', '第二段正文。']);
    await mount(chapter, createListeningState({ chapter, paragraph: 1 }));
    expect(document.body.querySelector('.rlp__chapter')?.textContent).toBe('c1');
    expect(document.body.querySelector('.rlp__excerpt')?.textContent).toBe('第二段正文。');
  });

  it('没有摘录时整块不渲染（Kotlin `if (excerpt != null)`，连 Spacer 一起跳过）', async () => {
    expect(KT_PANEL).toContain('if (excerpt != null) {');
    await mount(null);
    expect(document.body.querySelector('.rlp__excerpt')).toBeNull();
  });
});

/* ══════════════════ ③ 播放键文案三分支 ══════════════════ */

describe('播放键的可访问名三分支（L173-174）', () => {
  it('Kotlin `tr(if (playing) "暂停" else if (state.chapter != null && !state.finished) "继续听书" else "播放")`', () => {
    expect(KT_PANEL).toContain(
      'tr(if (playing) "暂停" else if (state.chapter != null && !state.finished) "继续听书" else "播放")',
    );
  });

  it('三条分支各自渲染出对应名字', async () => {
    const chapter = chapterOf('book:a', 'c1', ['甲。', '乙。']);

    await mount(chapter, createListeningState({ chapter, playing: true }));
    expect(button('暂停')).toBeDefined();

    await act(async () => root?.unmount());
    host?.remove();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await mount(chapter, createListeningState({ chapter }));
    expect(button('继续听书')).toBeDefined();

    await act(async () => root?.unmount());
    host?.remove();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await mount(chapter, createListeningState());
    expect(button('播放')).toBeDefined();
  });
});

/* ══════════════════ ④ 定时停止 / 摘要行 ══════════════════ */

describe('定时器三态与摘要行（L204-205 / L341-346）', () => {
  it('Kotlin 的 timerLabel 三支与摘要拼接', () => {
    expect(KT_PANEL).toContain('timer < 0 -> tr("本章结束")');
    expect(KT_PANEL).toContain('timer > 0 -> "$timer min"');
    expect(KT_PANEL).toContain('else -> tr("定时关闭")');
    expect(KT_PANEL).toContain('"${String.format(Locale.ROOT, "%.2f", speed)}× · ${timerLabel(state.timer)}"');
  });

  it('三种 timer 值渲染出三种摘要', async () => {
    const chapter = chapterOf('book:a', 'c1', ['甲。']);
    const expectations: readonly [number, string][] = [
      [0, '1.00× · 定时关闭'],
      [15, '1.00× · 15 min'],
      [-1, '1.00× · 本章结束'],
    ];
    for (const [timer, expected] of expectations) {
      await act(async () => root?.unmount());
      host?.remove();
      host = document.createElement('div');
      document.body.appendChild(host);
      root = createRoot(host);
      await mount(chapter, createListeningState({ chapter, timer }));
      expect(document.body.querySelector('.rlp__summary')?.textContent, `timer=${String(timer)}`).toBe(expected);
    }
  });
});

/* ══════════════════ ⑤ −15 的减号 ══════════════════ */

describe('`−15` 用的是 U+2212 真减号，不是 ASCII 连字符', () => {
  it('Kotlin 原文与渲染结果都是 U+2212', async () => {
    // Kotlin `Text("−15")`
    expect(KT_PANEL).toContain('−15');
    expect(KT_PANEL).not.toContain('>Text("-15")<');
    await mount(chapterOf('book:a', 'c1', ['甲。']));
    const back = button('后退 15 秒');
    expect(back.textContent?.trim()).toBe('−15');
    expect(back.textContent?.codePointAt(0)).toBe(0x2212);
    expect(button('前进 15 秒').textContent?.trim()).toBe('+15');
  });
});

/* ══════════════════ ⑥ 文案在 Kotlin 字符串表里有出处 ══════════════════ */

describe('面板文案在 `Strings.kt` 里都有英文对照（不新增无出处的串）', () => {
  it('面板里出现的中文短串都能在 Kotlin 里找到', () => {
    for (const literal of [
      '听书',
      '关闭',
      '本章进度',
      '段',
      '本章没有可朗读的正文',
      '上一段',
      '下一段',
      '后退 15 秒',
      '前进 15 秒',
      '暂停',
      '继续听书',
      '从阅读位置听起',
      '停止听书',
      '播放设置',
      '收起播放设置',
      '语速',
      '音调',
      '段落间隔',
      '跟随朗读段落',
      '定时停止',
      '本章结束',
      '定时关闭',
      '语音来源',
      '自定义语音',
      '配置自定义语音',
      '搜索语言或音色',
      '没有匹配的系统音色',
      '自动匹配',
      '选择音色',
      '收起音色',
      '重试在线音色',
      '管理系统语音',
      '保存',
    ]) {
      expect(KT_STRINGS, `Strings.kt 应含 ${literal}`).toContain(`"${literal}" to`);
    }
  });

  it('「播放」是上游就没有对照的串 —— 面板照抄，不在端口侧自造翻译', async () => {
    // Kotlin `Strings.kt` 没有 `"播放" to ...`（只有「播放设置」「暂停」「继续听书」）。
    // `tr()` 的语义是「查不到就回退原文」，所以英文界面下它仍是「播放」—— 与 Android 一致。
    expect(KT_STRINGS).not.toContain('"播放" to');
    expect(KT_PANEL).toContain('else "播放"');
    await mount(chapterOf('book:a', 'c1', ['甲。']), createListeningState());
    expect(button('播放')).toBeDefined();
  });
});

/* ══════════════════ ⑦ 只有一张面板、没有独立的「章节列表」子面板 ══════════════════ */

describe('面板结构：没有第二个 sheet，章节进度只在摘要卡里', () => {
  it('Kotlin 全文只有一个 `WenkuSheetDialog`，没有章节列表子面板', () => {
    const opens = KT_PANEL.split('WenkuSheetDialog(').length - 1;
    expect(opens).toBe(1);
    // 也没有「章节列表 / 目录」这类子面板文案
    expect(KT_PANEL).not.toContain('章节列表');
    expect(KT_PANEL).not.toContain('目录');
  });

  it('挂载后 DOM 里只有一层 dialog（`role="dialog"` 恰好一个）', async () => {
    await mount(chapterOf('book:a', 'c1', ['甲。', '乙。']));
    expect(document.body.querySelectorAll('[role="dialog"]').length).toBe(1);
    // 面板本体是 `reader-listening-panel`，没有第二个 sheet 测试锚点
    expect(document.body.querySelector('[data-testid="reader-listening-panel"]')).not.toBeNull();
    expect(document.body.querySelectorAll('[data-testid$="-sheet"]').length).toBe(0);
  });
});

/* ══════════════════ ⑧ 设置区默认收起 ══════════════════ */

describe('设置区默认收起（L207 `AnimatedVisibility(settings)`，初值 false）', () => {
  it('Kotlin `var settings by remember { mutableStateOf(false) }`', () => {
    expect(KT_PANEL).toContain('var settings by remember { mutableStateOf(false) }');
    // `AnimatedVisibility(\n  settings,`（L207-208 折行）
    expect(KT_PANEL).toMatch(/AnimatedVisibility\(\s*settings,/);
  });

  it('一进来没有设置区；点「播放设置」才展开，再点「收起播放设置」收回', async () => {
    await mount(chapterOf('book:a', 'c1', ['甲。', '乙。']));
    expect(document.body.querySelector('.rlp__settings')).toBeNull();
    expect(document.querySelector('[aria-label="语速"]')).toBeNull();

    await click(button('播放设置'));
    expect(document.body.querySelector('.rlp__settings')).not.toBeNull();
    expect(button('收起播放设置')).toBeDefined();
    expect(button('收起播放设置').textContent?.trim()).toBe('收起播放设置');

    await click(button('收起播放设置'));
    expect(document.body.querySelector('.rlp__settings')).toBeNull();
    expect(button('播放设置')).toBeDefined();
  });
});

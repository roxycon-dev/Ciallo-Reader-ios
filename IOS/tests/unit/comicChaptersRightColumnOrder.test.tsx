/**
 * comicChaptersRightColumnOrder.test.tsx —— 章节卡右列「五态 when」的**分支顺序**钉子。
 *
 * 权威源（`androidReference()` → `ui/ComicChaptersScreen.kt` L893-950）：
 *
 * ```kotlin
 * when {
 *     selecting -> if (canSelect) CheckCircleSpec(checked = checked)
 *     external || textMode -> WenkuIcon(WenkuSymbol.Forward, size = 18.dp, tint = textMuted)
 *     else -> {
 *         val running = downloading && !paused && !downloaded
 *         val label  = when { downloaded -> tr("已下载"); paused -> tr("继续"); running -> tr("暂停"); else -> tr("下载") }
 *         val action = when { downloaded -> null; paused -> onResume; running -> onPause; else -> onDownload }
 *         …
 *         AnimatedContent(paused && !downloaded, …) { isPaused ->
 *             if (isPaused) WenkuIcon(WenkuSymbol.Play, size = 26.dp, tint = MintPrimary)
 *             else DownloadGlyph(running, downloaded, progress, Modifier.size(26.dp), tint = …)
 *         }
 *     }
 * }
 * ```
 *
 * 为什么要专门钉**顺序**：`when { }` 是无主题的短路链，顺序即语义。上一轮审计记录了
 * 两个由顺序错误造成的真缺陷 ——（a）`paused` 整档缺失，暂停中的章节显示成「下载」；
 * （b）`external || textMode` 排在 `downloaded` 之后，站外/文本模式章节渲染成空白。
 * 那种错在「逐分支单独测」时全绿，只有交叉组合（同时 `downloaded && external`、
 * 同时 `downloading && paused && downloaded`）才暴露。因此本文件用**真实组件**
 * 渲染五种状态 + 四种交叉组合，断言**最终落到哪个 DOM**，而不是断言 `rightKind` 字符串。
 *
 * 每个 Kotlin 字面量都经 `androidReference()` 从原文取，不允许照着 TS 抄。
 */
import { readFileSync } from 'node:fs';

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

import { ChapterCard } from '@ui/pages/ComicChaptersPage';
import {
  chapterCardSpecOf,
  infoRowLabelOf,
  type ChapterCardSpecInput,
} from '@core/comic/comicChapters';
import { ChapterVisual } from '@core/favorite/favoriteUi';
import { setAppLanguage } from '@core/i18n/locale';

import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/ComicChaptersScreen.kt'),
  'utf8',
);
/** Kotlin 树是 CRLF；整段锚点匹配前统一换行，避免因为行尾符假红。 */
const KT_LF = KT.replace(/\r\n/g, '\n');

/* ───────────── jsdom 挂载（与 tests/unit/shelfRegionHeading.test.tsx 同一手法） ───────────── */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; host: HTMLDivElement }[] = [];

function mount(node: ReactNode): HTMLDivElement {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  act(() => {
    root.render(node);
  });
  return host;
}

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
});

/* ───────────── 夹具 ───────────── */

const BASE: ChapterCardSpecInput = {
  number: 3,
  title: '第3话',
  visual: ChapterVisual.UNREAD,
  lastPage: 0,
  pageCount: 0,
  isNew: false,
  downloaded: false,
  downloading: false,
  paused: false,
  downloadProgress: 0,
  external: false,
  selecting: false,
  checked: false,
  textMode: false,
  bookmarked: false,
};

interface Callbacks {
  onClick: Mock<() => void>;
  onDownload: Mock<() => void>;
  onPause: Mock<() => void>;
  onResume: Mock<() => void>;
  onCancel: Mock<() => void>;
  onToggleBookmark: Mock<() => void>;
  onLongPress: Mock<() => void>;
}

const noop = (): void => undefined;

/** `vi.fn<() => void>()` —— 组件的回调签名是 `() => void`，不能是 `Mock<Procedure>`。 */
function spy(): Mock<() => void> {
  return vi.fn<() => void>(noop);
}

interface Rendered {
  host: HTMLDivElement;
  /** 右列那个 40×40 的可点击容器。 */
  right: () => HTMLButtonElement;
  calls: Callbacks;
}

function renderCard(
  patch: Partial<ChapterCardSpecInput>,
  options: { canSelect?: boolean } = {},
): Rendered {
  const calls: Callbacks = {
    onClick: spy(),
    onDownload: spy(),
    onPause: spy(),
    onResume: spy(),
    onCancel: spy(),
    onToggleBookmark: spy(),
    onLongPress: spy(),
  };
  const host = mount(
    <ChapterCard
      spec={chapterCardSpecOf({ ...BASE, ...patch })}
      highlighted={false}
      bookmarkEnabled={false}
      canSelect={options.canSelect ?? true}
      onClick={calls.onClick}
      onDownload={calls.onDownload}
      onPause={calls.onPause}
      onResume={calls.onResume}
      onCancel={calls.onCancel}
      onToggleBookmark={calls.onToggleBookmark}
      onLongPress={calls.onLongPress}
      primary="#059669"
      textMuted="#49454F"
      textPrimary="#18191C"
      textSecondary="rgba(24,25,28,0.55)"
    />,
  );
  const right = () => {
    const node = host.querySelector<HTMLButtonElement>('.cc-chapter-card__right');
    expect(node, '右列应当渲染').not.toBeNull();
    return node!;
  };
  return { host, right, calls };
}

/** 右列里画了什么（互斥，用来证明分支真的短路在其中一格）。 */
function glyphOf(host: HTMLDivElement): string {
  const right = host.querySelector('.cc-chapter-card__right');
  if (right === null) return 'missing';
  const svg = right.querySelector('svg[data-glyph]');
  if (svg !== null) return `download:${svg.getAttribute('data-glyph') ?? ''}`;
  if (right.querySelector('.cc-check') !== null) return 'check';
  // 前进箭头 / 播放键都是普通 Icon：用 viewBox 内的 path 数量 + 宽度区分
  const icon = right.querySelector('svg:not([data-glyph])');
  if (icon === null) return 'blank';
  return `icon:${icon.getAttribute('width') ?? ''}`;
}

/* ═══════════════════════════════════════════════════════════════════════════
 * 1. Kotlin 原文：五态 when 的顺序、running 的派生、四态 label / action
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('ComicChaptersScreen.kt:905-946 —— 右列 when 链的原文', () => {
  it('分支顺序是 selecting → external/textMode → (downloaded → paused → running → else)', () => {
    const start = KT_LF.indexOf('                when {\n                    selecting ->');
    expect(start, '缺少右列 when 起点').toBeGreaterThanOrEqual(0);
    const block = KT_LF.slice(start, start + 2400);
    const order = [
      'selecting -> if (canSelect) CheckCircleSpec',
      'external || textMode -> WenkuIcon(WenkuSymbol.Forward, size = 18.dp, tint = textMuted)',
      'downloaded -> tr("已下载")',
      'paused -> tr("继续")',
      'running -> tr("暂停")',
      'else -> tr("下载")',
    ];
    let previous = -1;
    for (const marker of order) {
      const at = block.indexOf(marker);
      expect(at, `缺少分支：${marker}`).toBeGreaterThan(previous);
      previous = at;
    }
  });

  it('`running` 是独立派生值，不是「downloading 即运行」', () => {
    expect(KT_LF).toContain('val running = downloading && !paused && !downloaded');
  });

  it('action 的四档：downloaded → null / paused → onResume / running → onPause / else → onDownload', () => {
    expect(KT_LF).toContain('downloaded -> null');
    expect(KT_LF).toContain('paused -> onResume');
    expect(KT_LF).toContain('running -> onPause');
    expect(KT_LF).toContain('else -> onDownload');
  });

  it('图标尺寸与 Kotlin 逐值一致：Forward 18dp / Play 26dp / DownloadGlyph 26dp', () => {
    expect(KT_LF).toContain('WenkuSymbol.Forward, size = 18.dp');
    expect(KT_LF).toContain('if (isPaused) WenkuIcon(WenkuSymbol.Play, size = 26.dp, tint = MintPrimary)');
    expect(KT_LF).toContain('else DownloadGlyph(running, downloaded, progress, Modifier.size(26.dp),');
  });

  it('「取消下载」只挂在 running / paused 两档', () => {
    expect(KT_LF).toContain('if (running || paused) customActions = listOf(');
    expect(KT_LF).toContain('CustomAccessibilityAction(tr("取消下载")) { onCancel(); true }');
  });

  it('在线头部两段计数：源名 · 当前源共 N 话 · 已读 N 话（L480 / L486）', () => {
    expect(KT_LF).toContain('append("${sourceName ?: book?.sourceId.orEmpty()} · 当前源共 ${chapters.size} 话 · ")');
    expect(KT_LF).toContain('{ append("已读 $readCount 话") }');
    // TS 侧逐字同构（信息行只有这两段，没有第三种写法）
    expect(infoRowLabelOf('漫画源', null, 12, 3)).toEqual({
      base: '漫画源 · 当前源共 12 话 · ',
      accent: '已读 3 话',
    });
    // 源名为空时回落到 book.sourceId（Kotlin 的 `?: book?.sourceId.orEmpty()`）
    expect(
      infoRowLabelOf(null, { sourceId: 'src-x' } as Parameters<typeof infoRowLabelOf>[1], 4, 0),
    ).toEqual({ base: 'src-x · 当前源共 4 话 · ', accent: '已读 0 话' });
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 2. 真实渲染：五个状态各落到哪一格
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('右列五态：渲染结果与 Kotlin 分支一一对应', () => {
  it('① selecting → 勾选框（CheckCircleSpec）', () => {
    const { host } = renderCard({ selecting: true });
    expect(glyphOf(host)).toBe('check');
  });

  it('② external → Forward 箭头 18dp（不是空白、不是下载图标）', () => {
    const { host } = renderCard({ external: true });
    expect(glyphOf(host)).toBe('icon:18');
    // Kotlin 那一档没有 label（`when` 覆盖不到），且不可点 → aria-hidden
    expect(host.querySelector('.cc-chapter-card__right')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('② textMode → 同一支 Forward 箭头（`external || textMode` 是一条分支）', () => {
    const { host } = renderCard({ textMode: true });
    expect(glyphOf(host)).toBe('icon:18');
  });

  it('③ downloading（running，无进度）→ DownloadGlyph 的 running 姿态', () => {
    const { host } = renderCard({ downloading: true });
    expect(glyphOf(host)).toBe('download:running');
  });

  it('③ downloading 且进度已知 → 同一个字形，且带进度语义', () => {
    const { host, right } = renderCard({ downloading: true, downloadProgress: 0.42 });
    expect(glyphOf(host)).toBe('download:running');
    expect(right().getAttribute('role')).toBe('progressbar');
    expect(right().getAttribute('aria-valuenow')).toBe('0.42');
  });

  it('④ downloaded → DownloadGlyph 的 completed 姿态（勾形），不是 20px 下载图标', () => {
    const { host } = renderCard({ downloaded: true });
    expect(glyphOf(host)).toBe('download:completed');
  });

  it('⑤ paused → Play 26dp（上一轮审计记录的「paused 档缺失」回归钉子）', () => {
    const { host } = renderCard({ paused: true, downloading: true });
    expect(glyphOf(host)).toBe('icon:26');
  });

  it('⑥ 其余 → DownloadGlyph 的 idle 姿态（可下载）', () => {
    const { host } = renderCard({});
    expect(glyphOf(host)).toBe('download:idle');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 3. 交叉组合：只有「顺序正确」才成立的那几组
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('分支短路顺序（顺序写反就会在此红）', () => {
  it('selecting 胜过一切：external + downloaded + paused 同时成立仍是勾选框', () => {
    const { host } = renderCard({
      selecting: true,
      external: true,
      downloaded: true,
      paused: true,
      downloading: true,
    });
    expect(glyphOf(host)).toBe('check');
  });

  it('external 胜过 downloaded（上一轮「站外/文本模式渲染成空白」的回归钉子）', () => {
    for (const patch of [
      { external: true, downloaded: true },
      { textMode: true, downloaded: true },
      { external: true, downloading: true },
      { textMode: true, paused: true },
    ] as const) {
      const { host } = renderCard(patch);
      expect(glyphOf(host), JSON.stringify(patch)).toBe('icon:18');
    }
  });

  it('downloaded 胜过 paused（下完的章节不会因为残留在 paused 里显示 Play）', () => {
    const { host } = renderCard({ downloaded: true, paused: true, downloading: true });
    expect(glyphOf(host)).toBe('download:completed');
  });

  it('paused 胜过 running（`running = downloading && !paused && !downloaded`）', () => {
    const { host } = renderCard({ paused: true, downloading: true });
    expect(glyphOf(host)).toBe('icon:26');
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 4. 点按行为：`action` 的四档一条不差
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('右列点击 → Kotlin 的 `action`（L916-921）', () => {
  it('check → onClick（选中/取消选中），不触发下载', () => {
    const { right, calls } = renderCard({ selecting: true });
    act(() => right().click());
    expect(calls.onClick).toHaveBeenCalledTimes(1);
    expect(calls.onDownload).not.toHaveBeenCalled();
  });

  it('downloadable → onDownload', () => {
    const { right, calls } = renderCard({});
    act(() => right().click());
    expect(calls.onDownload).toHaveBeenCalledTimes(1);
  });

  it('downloading → onPause（不是 onCancel：取消是那条独立的无障碍动作）', () => {
    const { right, calls } = renderCard({ downloading: true });
    act(() => right().click());
    expect(calls.onPause).toHaveBeenCalledTimes(1);
    expect(calls.onCancel).not.toHaveBeenCalled();
  });

  it('paused → onResume', () => {
    const { right, calls } = renderCard({ paused: true });
    act(() => right().click());
    expect(calls.onResume).toHaveBeenCalledTimes(1);
  });

  it('downloaded / external 两档 action == null → 点击不触发任何回调', () => {
    for (const patch of [{ downloaded: true }, { external: true }] as const) {
      const { right, calls } = renderCard(patch);
      act(() => right().click());
      expect(calls.onDownload, JSON.stringify(patch)).not.toHaveBeenCalled();
      expect(calls.onPause, JSON.stringify(patch)).not.toHaveBeenCalled();
      expect(calls.onResume, JSON.stringify(patch)).not.toHaveBeenCalled();
      // Kotlin 这两档没有 `pullOutClickable`；Web 侧对应 pointer-events:none + tabIndex -1
      expect(right().tabIndex).toBe(-1);
    }
  });

  it('`canSelect === false` 时勾选框不渲染、右列整体不可点（Kotlin L899/L906 两处都看 canSelect）', () => {
    const { host, right, calls } = renderCard({ selecting: true }, { canSelect: false });
    expect(right().querySelector('.cc-check')).toBeNull();
    expect(glyphOf(host)).toBe('blank');
    expect(right().tabIndex).toBe(-1);
    act(() => right().click());
    expect(calls.onClick).not.toHaveBeenCalled();
  });
});

/* ═══════════════════════════════════════════════════════════════════════════
 * 5. 「取消下载」自定义无障碍动作 + 读屏名
 * ═══════════════════════════════════════════════════════════════════════════ */

describe('CustomAccessibilityAction("取消下载") 只在 running / paused 出现', () => {
  it('running 与 paused 各有一个隐藏的「取消下载」按钮', () => {
    for (const patch of [{ downloading: true }, { paused: true, downloading: true }] as const) {
      const { host } = renderCard(patch);
      const cancel = host.querySelectorAll('.cc-chapter-card__cancel');
      expect(cancel, JSON.stringify(patch)).toHaveLength(1);
      expect(cancel[0]?.getAttribute('aria-label')).toBe('取消下载');
    }
  });

  it('其余四态都没有那条动作', () => {
    for (const patch of [
      {},
      { downloaded: true },
      { external: true },
      { selecting: true },
    ] as const) {
      const { host } = renderCard(patch);
      expect(host.querySelectorAll('.cc-chapter-card__cancel'), JSON.stringify(patch)).toHaveLength(0);
    }
  });

  it('隐藏按钮点击走 onCancel（不是 onPause）', () => {
    const { host, calls } = renderCard({ downloading: true });
    const cancel = host.querySelector<HTMLButtonElement>('.cc-chapter-card__cancel');
    act(() => cancel?.click());
    expect(calls.onCancel).toHaveBeenCalledTimes(1);
    expect(calls.onPause).not.toHaveBeenCalled();
  });
});

describe('右列的可读名（Kotlin L910-915 的四态 label + L926 contentDescription）', () => {
  it('中文：已下载 / 继续 / 暂停 / 下载', () => {
    expect(renderCard({ downloaded: true }).right().getAttribute('aria-label')).toBe('已下载');
    expect(renderCard({ paused: true }).right().getAttribute('aria-label')).toBe('继续');
    expect(renderCard({ downloading: true }).right().getAttribute('aria-label')).toBe('暂停');
    expect(renderCard({}).right().getAttribute('aria-label')).toBe('下载');
  });

  it('多选态读 AnimatedSelectionMark 的 contentDescription（已选中 / 未选中）', () => {
    expect(
      renderCard({ selecting: true, checked: true }).right().getAttribute('aria-label'),
    ).toBe('已选中');
    expect(
      renderCard({ selecting: true, checked: false }).right().getAttribute('aria-label'),
    ).toBe('未选中');
  });

  it('英文界面下四态跟着语言走（label 在渲染期过 tr()）', () => {
    setAppLanguage('en');
    try {
      expect(renderCard({ downloaded: true }).right().getAttribute('aria-label')).toBe('Downloaded');
      expect(renderCard({ paused: true }).right().getAttribute('aria-label')).toBe('Continue');
      expect(renderCard({ downloading: true }).right().getAttribute('aria-label')).toBe('Pause');
      expect(renderCard({}).right().getAttribute('aria-label')).toBe('Download');
    } finally {
      setAppLanguage('zh');
    }
  });
});

/**
 * `NovelBookUi.kt:299-411` 的 `NovelDetailSheet` 对拍：Kotlin 原文（经
 * `tests/helpers/androidReference()` 读）＋ 真实导出组件的渲染结果。
 *
 * 这是账本里最后一条 `named`：`NovelDetailSheet` 在
 * `src/ui/pages/LibraryPage.tsx:1473` 有同名导出，但 `tests/` 里没有任何断言碰到它。
 *
 * 断言口径（底部操作行的 `when (state)` 分支表，Kotlin L352-399）：
 *   • `Pending, is Downloading` 合流：状态文本 + **仅当 transfer 存在**时的暂停 + 取消。
 *     Pending 的文本是 `准备整本文件…`，Downloading 走 `downloadStatusLabel(transfer)`。
 *   • `is Paused`：只有一个「继续整本下载」（没有取消、没有暂停）。
 *   • `is Success`：`hasLocal` → 「打开书架里的小说」且回调是 `read`；
 *     否则「整本下载到书架」且回调是 `download`。两者都**不**出现「阅读已下载版本」。
 *   • `Error`：先出 `state.message`（error 色），再出「重试整本下载」（enabled = !loading）。
 *   • 额外按钮 `阅读已下载版本` 的条件是 `hasLocal && state !is Success`（L397）。
 *
 * 一处**实测差异**（本文件用「现状」钉住，避免测试说谎）：Kotlin 的 Downloading 行文本是
 * `downloadStatusLabel(transfer)`（`下载中 · N%` / `校验入库…` / `下载中`），
 * 而 TS 侧 `NovelDownloadActions` 写的是 `整本下载 N%`。Kotlin 那一侧的取值口径由
 * `NovelDownloadPanel.kt:56-64` 单独对拍，渲染侧只钉当前实现，见最后一个 describe。
 */

import { readFileSync } from 'node:fs';

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DownloadState } from '@core/download/downloadState';
import { createSearchBook } from '@core/source/searchBook';
import { NovelDetailSheet } from '@ui/pages/LibraryPage';

import { androidReference } from '../helpers/androidReference';

const KT_RAW = readFileSync(androidReference('app/src/main/java/com/example/library/NovelBookUi.kt'), 'utf8');
/** 仓库里的 Kotlin 是 CRLF；统一成 LF 后再做多行锚点，锚点只差换行符不会假失败。 */
const KT = KT_RAW.replace(/\r\n/g, '\n');
const PANEL_KT = readFileSync(
  androidReference('app/src/main/java/com/example/library/NovelDownloadPanel.kt'),
  'utf8',
).replace(/\r\n/g, '\n');

/* ───────────── jsdom 挂载（同 shelfRegionHeading.test.tsx） ───────────── */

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
  unmountAll();
});

/** 一个用例里挂第二份时先把前一份拆掉：两份都 portal 到 `body`，查询范围会撞车。 */
function unmountAll(): void {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount());
    host.remove();
  }
}

/* ───────────── 夹具 ───────────── */

/** 假书：`createSearchBook` 只填必填项，`cover: null` 让 `useSourceCover` 不发请求。 */
const BOOK = createSearchBook({
  id: 'kt-book-1',
  sourceId: 'kt-source-1',
  title: '对拍用的假书',
  author: '假作者',
});

const SOURCE_NAME = '对拍源';

interface SheetCallbacks {
  onDismiss: () => void;
  onDownload: () => void;
  onRead: () => void;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
}

function renderSheet(
  state: DownloadState,
  hasLocal: boolean,
  overrides: { loading?: boolean; error?: string | null } = {},
): { actions: HTMLElement; cb: SheetCallbacks } {
  const cb: SheetCallbacks = {
    onDismiss: vi.fn(),
    onDownload: vi.fn(),
    onRead: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onCancel: vi.fn(),
  };
  // 组件走 `createPortal(…, document.body)`，所以查询范围是 body 而不是挂载容器；
  // 前一份先拆掉，保证 body 里同时只有这一个 sheet。
  unmountAll();
  mount(
    <NovelDetailSheet
      book={BOOK}
      sourceName={SOURCE_NAME}
      loading={overrides.loading ?? false}
      error={overrides.error ?? null}
      state={state}
      hasLocal={hasLocal}
      onDismiss={cb.onDismiss}
      onDownload={cb.onDownload}
      onRead={cb.onRead}
      onPause={cb.onPause}
      onResume={cb.onResume}
      onCancel={cb.onCancel}
    />,
  );
  const actions = document.body.querySelector<HTMLElement>('.lib-sheet__actions');
  if (actions === null) throw new Error('没有渲染出 .lib-sheet__actions');
  return { actions, cb };
}

function buttons(actions: HTMLElement): HTMLButtonElement[] {
  return [...actions.querySelectorAll<HTMLButtonElement>('button')];
}

function labels(actions: HTMLElement): string[] {
  return buttons(actions).map((button) => (button.textContent ?? '').trim());
}

const DOWNLOAD_LABEL = '整本下载到书架';
const OPEN_LOCAL_LABEL = '打开书架里的小说';
const EXTRA_LOCAL_LABEL = '阅读已下载版本';
const RETRY_LABEL = '重试整本下载';
const RESUME_LABEL = '继续整本下载';
const PAUSE_LABEL = '暂停';
const CANCEL_LABEL = '取消';
const PENDING_TEXT = '准备整本文件…';

/* ───────────── Kotlin 原文 ───────────── */

describe('NovelBookUi.kt:299-304：NovelDetailSheet 的签名', () => {
  it('参数表：book / sourceName / imageLoader / loading / error / state / hasLocal …', () => {
    expect(KT).toContain('fun NovelDetailSheet(book: SearchBook, sourceName: String, imageLoader: ImageLoader, loading: Boolean,');
    expect(KT).toContain('    error: String?, state: DownloadState, hasLocal: Boolean = false, onDismiss: () -> Unit, onDownload: (close: (() -> Unit) -> Unit) -> Unit,');
    expect(KT).toContain('    onRead: () -> Unit, onPause: () -> Unit, onResume: () -> Unit, onCancel: () -> Unit,');
    expect(KT).toContain('    flightKey: String? = null) {');
  });

  it('底部操作行的 when 分支顺序就是 Pending/Downloading → Paused → Success → else', () => {
    const body = KT.slice(KT.indexOf('fun NovelDetailSheet('));
    const pendingAt = body.indexOf('DownloadState.Pending, is DownloadState.Downloading -> {');
    const pausedAt = body.indexOf('is DownloadState.Paused -> WenkuTextButton(');
    const successAt = body.indexOf('is DownloadState.Success -> WenkuTextButton(');
    const elseAt = body.indexOf('else -> {\n                            if (state is DownloadState.Error) {');
    const extraAt = body.indexOf('if (hasLocal && state !is DownloadState.Success) {');
    expect(pendingAt).toBeGreaterThan(0);
    expect(pausedAt).toBeGreaterThan(pendingAt);
    expect(successAt).toBeGreaterThan(pausedAt);
    expect(elseAt).toBeGreaterThan(successAt);
    expect(extraAt).toBeGreaterThan(elseAt);
  });

  it('Kotlin 的字面量：Pending 文案、暂停/取消、继续、开本地/下载、重试、阅读已下载版本', () => {
    expect(KT).toContain('if (transfer == null) tr("准备整本文件…") else downloadStatusLabel(transfer)');
    expect(KT).toContain('AppIconButton(\n                                        Icons.Default.Pause,\n                                        "暂停",');
    // 暂停只在 transfer 存在时渲染
    expect(KT).toContain('if (transfer != null) {\n                                    val known = transfer.totalBytes > 0 || transfer.progress > 0f');
    expect(KT).toContain('WenkuIconButton(Icons.Default.Close, "取消", onClick = onCancel)');
    expect(KT).toContain('com.example.i18n.tr("继续整本下载"), onResume, Modifier.fillMaxWidth(),');
    expect(KT).toContain('if (hasLocal) tr("打开书架里的小说") else tr("整本下载到书架"),');
    expect(KT).toContain('if (hasLocal) read else download,');
    expect(KT).toContain('Text(state.message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)');
    expect(KT).toContain('if (state is DownloadState.Error) tr("重试整本下载") else tr("整本下载到书架"),');
    expect(KT).toContain('WenkuTextButton(tr("阅读已下载版本"), read, Modifier.fillMaxWidth(), wenkuSymbol = WenkuSymbol.Book)');
  });

  it('Downloading 的状态文本口径来自 NovelDownloadPanel.kt:56-64 downloadStatusLabel', () => {
    expect(PANEL_KT).toContain('internal fun downloadStatusLabel(state: DownloadState): String = when (state) {');
    expect(PANEL_KT).toContain('    DownloadState.Pending -> tr("准备下载")');
    expect(PANEL_KT).toContain('    is DownloadState.Downloading -> if (state.progress >= 1f) tr("校验入库…")');
    expect(PANEL_KT).toContain('else if (state.totalBytes > 0 || state.progress > 0) "${tr("下载中")} · ${(state.progress * 100).toInt()}%" else tr("下载中")');
  });
});

/* ───────────── 渲染：Pending / Downloading ───────────── */

describe('Pending：准备整本文件… + 取消，没有暂停', () => {
  it('只有一个「取消」，文案是 Preparing 那句', () => {
    const { actions } = renderSheet({ kind: 'Pending' }, false);
    expect(actions.textContent).toContain(PENDING_TEXT);
    expect(labels(actions)).toEqual([CANCEL_LABEL]);
    // 没有 transfer ⇒ 没有暂停（Kotlin `if (transfer != null)`）
    expect(labels(actions)).not.toContain(PAUSE_LABEL);
    expect(actions.querySelector('.lib-progress-track')).not.toBeNull();
  });

  it('取消回调是 onCancel', () => {
    const { actions, cb } = renderSheet({ kind: 'Pending' }, false);
    act(() => {
      buttons(actions)[0]!.click();
    });
    expect(cb.onCancel).toHaveBeenCalledTimes(1);
    expect(cb.onResume).not.toHaveBeenCalled();
    expect(cb.onDownload).not.toHaveBeenCalled();
  });
});

describe('Downloading：状态文本 + 暂停 + 取消', () => {
  it('进度 42%：暂停在前、取消在后，进度条宽度 42%', () => {
    const { actions } = renderSheet(
      { kind: 'Downloading', downloadedBytes: 42, totalBytes: 100, progress: 0.42 },
      false,
    );
    const row = labels(actions);
    expect(row).toEqual([PAUSE_LABEL, CANCEL_LABEL]);
    expect(actions.textContent).toContain('42%');
    const fill = actions.querySelector<HTMLElement>('.lib-progress-track__fill');
    expect(fill?.style.width).toBe('42%');
  });

  it('暂停 → onPause，取消 → onCancel，互不串台', () => {
    const { actions, cb } = renderSheet(
      { kind: 'Downloading', downloadedBytes: 1, totalBytes: 10, progress: 0.1 },
      false,
    );
    const [pause, cancel] = buttons(actions);
    act(() => {
      pause!.click();
    });
    expect(cb.onPause).toHaveBeenCalledTimes(1);
    expect(cb.onCancel).not.toHaveBeenCalled();
    act(() => {
      cancel!.click();
    });
    expect(cb.onCancel).toHaveBeenCalledTimes(1);
    expect(cb.onPause).toHaveBeenCalledTimes(1);
  });

  it('进度越界时宽度被夹到 0–100%', () => {
    const over = renderSheet({ kind: 'Downloading', downloadedBytes: 5, totalBytes: 1, progress: 1.7 }, false);
    expect(over.actions.querySelector<HTMLElement>('.lib-progress-track__fill')?.style.width).toBe('100%');
    const under = renderSheet({ kind: 'Downloading', downloadedBytes: 0, totalBytes: 1, progress: -0.2 }, false);
    expect(under.actions.querySelector<HTMLElement>('.lib-progress-track__fill')?.style.width).toBe('0%');
  });
});

/* ───────────── 渲染：Paused ───────────── */

describe('Paused：只出「继续整本下载」', () => {
  it('没有取消、没有暂停、没有下载按钮', () => {
    const { actions } = renderSheet({ kind: 'Paused', downloadedBytes: 30, totalBytes: 100 }, false);
    expect(labels(actions)).toEqual([RESUME_LABEL]);
    expect(actions.textContent).not.toContain(PENDING_TEXT);
  });

  it('点击走 onResume', () => {
    const { actions, cb } = renderSheet({ kind: 'Paused', downloadedBytes: 30, totalBytes: 100 }, true);
    act(() => {
      buttons(actions)[0]!.click();
    });
    expect(cb.onResume).toHaveBeenCalledTimes(1);
    expect(cb.onRead).not.toHaveBeenCalled();
    expect(cb.onDownload).not.toHaveBeenCalled();
  });
});

/* ───────────── 渲染：Success ───────────── */

describe('Success：hasLocal 决定「开本地」还是「去下载」', () => {
  it('hasLocal → 打开书架里的小说，点击是 onRead（不是 onDownload）', () => {
    const { actions, cb } = renderSheet({ kind: 'Success', path: '/books/kt-book-1.epub' }, true);
    expect(labels(actions)).toEqual([OPEN_LOCAL_LABEL]);
    act(() => {
      buttons(actions)[0]!.click();
    });
    expect(cb.onRead).toHaveBeenCalledTimes(1);
    expect(cb.onDownload).not.toHaveBeenCalled();
  });

  it('没有 hasLocal → 整本下载到书架，点击是 onDownload', () => {
    const { actions, cb } = renderSheet({ kind: 'Success', path: '/books/kt-book-1.epub' }, false);
    expect(labels(actions)).toEqual([DOWNLOAD_LABEL]);
    act(() => {
      buttons(actions)[0]!.click();
    });
    expect(cb.onDownload).toHaveBeenCalledTimes(1);
    expect(cb.onRead).not.toHaveBeenCalled();
  });

  it('Success 时即使 hasLocal 也没有「阅读已下载版本」（L397 的 state !is Success）', () => {
    const withLocal = renderSheet({ kind: 'Success', path: '/x.epub' }, true);
    expect(labels(withLocal.actions)).not.toContain(EXTRA_LOCAL_LABEL);
    const withoutLocal = renderSheet({ kind: 'Success', path: '/x.epub' }, false);
    expect(labels(withoutLocal.actions)).not.toContain(EXTRA_LOCAL_LABEL);
  });
});

/* ───────────── 渲染：Error / Idle ───────────── */

describe('Error：message + 重试整本下载', () => {
  it('message 原样显示，按钮文案变成重试', () => {
    const { actions } = renderSheet(
      { kind: 'Error', message: '源站 503：线路不可用' },
      false,
      { error: '详情加载失败' },
    );
    expect(actions.querySelector('.lib-detail__error')?.textContent).toBe('源站 503：线路不可用');
    expect(labels(actions)).toEqual([RETRY_LABEL]);
    // 详情区的 error 与操作行的 state.message 是两条不同来源，不能互相覆盖
    expect(actions.textContent).not.toContain('详情加载失败');
  });

  it('重试走 onDownload；loading 时按钮 disabled', () => {
    const idle = renderSheet({ kind: 'Error', message: 'x' }, false);
    act(() => {
      buttons(idle.actions)[0]!.click();
    });
    expect(idle.cb.onDownload).toHaveBeenCalledTimes(1);

    const busy = renderSheet({ kind: 'Error', message: 'x' }, false, { loading: true });
    expect(buttons(busy.actions)[0]!.disabled).toBe(true);
  });

  it('Idle：没有 message，按钮是「整本下载到书架」，loading 时 disabled', () => {
    const { actions, cb } = renderSheet({ kind: 'Idle' }, false);
    expect(actions.querySelector('.lib-detail__error')).toBeNull();
    expect(labels(actions)).toEqual([DOWNLOAD_LABEL]);
    act(() => {
      buttons(actions)[0]!.click();
    });
    expect(cb.onDownload).toHaveBeenCalledTimes(1);

    const busy = renderSheet({ kind: 'Idle' }, false, { loading: true });
    expect(buttons(busy.actions)[0]!.disabled).toBe(true);
  });
});

/* ───────────── 额外按钮的条件 ───────────── */

describe('「阅读已下载版本」只在 hasLocal && state != Success 时出现', () => {
  const cases: { name: string; state: DownloadState; shown: boolean }[] = [
    { name: 'Idle', state: { kind: 'Idle' }, shown: true },
    { name: 'Pending', state: { kind: 'Pending' }, shown: true },
    {
      name: 'Downloading',
      state: { kind: 'Downloading', downloadedBytes: 1, totalBytes: 4, progress: 0.25 },
      shown: true,
    },
    { name: 'Paused', state: { kind: 'Paused', downloadedBytes: 1, totalBytes: 4 }, shown: true },
    { name: 'Error', state: { kind: 'Error', message: 'boom' }, shown: true },
    { name: 'Success', state: { kind: 'Success', path: '/x.epub' }, shown: false },
  ];

  for (const entry of cases) {
    it(`${entry.name}：hasLocal=true 时额外按钮出现 = ${String(entry.shown)}`, () => {
      const { actions } = renderSheet(entry.state, true);
      const shownLabels = labels(actions);
      expect(shownLabels.includes(EXTRA_LOCAL_LABEL)).toBe(entry.shown);
      if (entry.shown) expect(shownLabels.at(-1)).toBe(EXTRA_LOCAL_LABEL);
    });

    it(`${entry.name}：没有 hasLocal 时它不出现`, () => {
      const { actions } = renderSheet(entry.state, false);
      expect(labels(actions)).not.toContain(EXTRA_LOCAL_LABEL);
    });
  }

  it('「阅读已下载版本」点击走 onRead（Kotlin 的 `read`）', () => {
    const { actions, cb } = renderSheet({ kind: 'Error', message: 'boom' }, true);
    const extra = buttons(actions).find((button) => (button.textContent ?? '').includes(EXTRA_LOCAL_LABEL));
    expect(extra).toBeDefined();
    act(() => {
      extra!.click();
    });
    expect(cb.onRead).toHaveBeenCalledTimes(1);
    expect(cb.onDownload).not.toHaveBeenCalled();
  });
});

/* ───────────── Downloading 文本：Kotlin 口径 vs 当前实现 ───────────── */

describe('Downloading 的状态文本只钉当前实现（与 Kotlin downloadStatusLabel 有实测差异）', () => {
  it('当前实现是「整本下载 N%」，Kotlin 侧是 downloadStatusLabel（下载中 · N% / 校验入库…）', () => {
    const { actions } = renderSheet(
      { kind: 'Downloading', downloadedBytes: 428, totalBytes: 1000, progress: 0.428 },
      false,
    );
    // 现状：截断百分比、前缀「整本下载」
    expect(actions.textContent).toContain('整本下载 42%');
    // Kotlin 那一侧的口径（若哪天 TS 换成 downloadStatusLabel，这条会变成 下载中 · 42%）
    expect(PANEL_KT).toContain('"${tr("下载中")} · ${(state.progress * 100).toInt()}%"');
  });

  it('progress >= 1 时 Kotlin 显示「校验入库…」，当前实现显示「整本下载 100%」', () => {
    const { actions } = renderSheet(
      { kind: 'Downloading', downloadedBytes: 1000, totalBytes: 1000, progress: 1 },
      false,
    );
    expect(actions.textContent).toContain('整本下载 100%');
    expect(PANEL_KT).toContain('if (state.progress >= 1f) tr("校验入库…")');
  });
});

/* ───────────── 外壳：sheet 语义 ───────────── */

describe('外壳沿用 Kotlin 的 sheet 语义', () => {
  it('dialog 语义 + aria-label 是书名，遮罩挂在 body 下（portal）', () => {
    const { actions } = renderSheet({ kind: 'Idle' }, false);
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-label')).toBe(BOOK.title);
    expect(dialog?.contains(actions)).toBe(true);
    // 遮罩直接在 body 下：`.lib-sheet-backdrop--novel-detail` 的有意第 120 层
    expect(document.body.querySelector('.lib-sheet-backdrop--novel-detail')?.parentElement).toBe(document.body);
  });

  it('Esc 关闭：Kotlin 的 PullOutBottomSheet onDismissRequest', () => {
    const { cb } = renderSheet({ kind: 'Idle' }, false);
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(cb.onDismiss).toHaveBeenCalledTimes(1);
  });
});

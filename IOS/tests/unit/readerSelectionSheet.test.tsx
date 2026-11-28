/**
 * readerSelectionSheet.test.tsx —— `ReaderSelectionSheet` 的行为回归（jsdom）。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/reader/ReaderSelection.kt`
 * L96-235（Android 1.6.9），逐段对应：
 *
 *   (a) L118-120 `excerpt = value.text.substring(start, end)` —— 换 `selection`
 *       （Kotlin 的 `remember(selection)` 键）后，`excerpt` 必须**重算**：旧实现把
 *       `excerpt` 存进 state 后用 `||` 回落，换成折叠选区仍在用上一段文字，
 *       四个动作全部保持可点（不该可点）；
 *   (b) L191-192 `readOnly = true, maxLines = 7` —— 只读但可拖手柄；失焦读到的
 *       「折叠成 0-0」是浏览器噪音，不得把按钮当场灰掉（Kotlin 的 `value.selection`
 *       只在用户真拖手柄时变）；
 *   (c) L194 / L201 / L202 / L219 四个 `enabled = excerpt.isNotBlank()`；
 *       L224 / L227 再叠 `!working`；
 *   (d) L197-201 「复制」= `setPrimaryClip(book, excerpt)` + `close = true`；
 *   (e) L194 「查词」= `exit { onDictionary(excerpt) }`：先退场、后退场回调里才切面板；
 *   (f) L217-219 「保存」= `exit { onMark(sourceOffset + start, …) }`；
 *   (g) L232 唯一的错误文案是「无法生成摘录图片」，且批注失败**没有**面板内文案。
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：`react-dom/client` + `act`。
 * 摘录图片走 `@platform/readerExcerptCard` 的端口替身（jsdom 没有 2D Canvas）。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { setAppLanguage, AppLanguage } from '@core/i18n';
import type { ReaderMarkPayload, ReaderTextSelection } from '@ui/reader/readerSelection';
import { ReaderSelectionSheet } from '@ui/components/reader/ReaderSelectionSheet';

/** jsdom 没有 2D Canvas：把 PNG 渲染端口换成可控替身（不是被测对象）。 */
const excerptCard = vi.hoisted(() => ({
  renderExcerptCardPng: vi.fn(async (_input: { excerpt: string; accentArgb: number }) =>
    new Uint8Array([1, 2, 3]),
  ),
}));
vi.mock('@platform/readerExcerptCard', () => excerptCard);

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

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

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  flags.IS_REACT_ACT_ENVIRONMENT = false;
  excerptCard.renderExcerptCardPng.mockClear();
  setAppLanguage(AppLanguage.ZH);
});

/** 面板通过 `ReaderSheet` portal 到 `document.body`，从 body 上取。 */
function sheet(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-testid="reader-selection-sheet"]');
  if (found === null) throw new Error('selection sheet not mounted');
  return found;
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(sheet().querySelectorAll<HTMLButtonElement>('button')).find(
    (node) => node.textContent?.trim() === label,
  );
  if (found === undefined) throw new Error(`button not found: ${label}`);
  return found;
}

function maybeButton(label: string): HTMLButtonElement | null {
  return (
    Array.from(sheet().querySelectorAll<HTMLButtonElement>('button')).find(
      (node) => node.textContent?.trim() === label,
    ) ?? null
  );
}

function field(): HTMLTextAreaElement {
  const found = sheet().querySelector<HTMLTextAreaElement>('textarea');
  if (found === null) throw new Error('selection textarea not found');
  return found;
}

function rangeText(): string | null {
  return document.querySelector<HTMLElement>('[data-testid="reader-selection-range"]')?.textContent ?? null;
}

interface Props {
  selection: ReaderTextSelection;
  onMark?: ((payload: ReaderMarkPayload) => Promise<void>) | null;
  onDictionary?: (word: string) => void;
  onDismiss?: () => void;
  copyText?: (label: string, text: string) => Promise<void>;
  saveImage?: (fileName: string, bytes: Uint8Array) => Promise<void>;
  shareImage?: (fileName: string, bytes: Uint8Array, title: string) => Promise<void>;
}

function sheetElement(overrides: Props): React.ReactElement {
  const selection = overrides.selection;
  return (
    <ReaderSelectionSheet
      selection={selection}
      book="书名"
      chapter="第一章"
      onDismiss={overrides.onDismiss ?? (() => undefined)}
      onDictionary={overrides.onDictionary ?? (() => undefined)}
      onMark={'onMark' in overrides ? (overrides.onMark ?? null) : null}
      copyText={overrides.copyText ?? (async () => undefined)}
      saveImage={overrides.saveImage ?? (async () => undefined)}
      shareImage={overrides.shareImage ?? (async () => undefined)}
    />
  );
}

/** 「alpha beta gamma」里 `beta` 的窗口：Kotlin 的 start/end 是相对 passage 的。 */
const PASSAGE = 'alpha beta gamma';
const BETA: ReaderTextSelection = { passage: PASSAGE, start: 6, end: 10, sourceOffset: 500 };

describe('ReaderSelectionSheet（ReaderSelection.kt:96-235）', () => {
  it('打开即按 TextFieldValue 的选区定位：只读 7 行 + 三个动作可点', async () => {
    await mount(sheetElement({ selection: BETA }));

    expect(field().readOnly).toBe(true);
    expect(field().rows).toBe(7);
    expect(field().value).toBe(PASSAGE);
    // L118-119 `value.selection.min/max` + `onSelect` 同步之后 DOM 的选区。
    expect(rangeText()).toBe('6-10');
    expect(field().selectionStart).toBe(6);
    expect(field().selectionEnd).toBe(10);
    expect(sheet().textContent).toContain('正文选段');
    expect(button('查词').disabled).toBe(false);
    expect(button('复制').disabled).toBe(false);
  });

  it('L108-110 `remember(selection)`：换选段后 excerpt 重算，折叠选区把四个动作全灰掉', async () => {
    const first = await mount(sheetElement({ selection: BETA, onMark: async () => undefined }));
    expect(button('添加批注').disabled).toBe(false);

    // 换成折叠选区（start == end）：Kotlin 里 excerpt 为空 → isNotBlank() == false。
    await act(async () => {
      first.root.render(sheetElement({ selection: { ...BETA, start: 4, end: 4 }, onMark: async () => undefined }));
    });

    expect(rangeText()).toBe('4-4');
    expect(button('查词').disabled).toBe(true);
    expect(button('复制').disabled).toBe(true);
    expect(button('添加批注').disabled).toBe(true);

    // 换回来也要能复活（不是一次性的单向损失）。
    await act(async () => {
      first.root.render(sheetElement({ selection: BETA, onMark: async () => undefined }));
    });
    expect(rangeText()).toBe('6-10');
    expect(button('复制').disabled).toBe(false);
  });

  it('L194 / L201 / L202 全部走 isNotBlank：空白选段灰掉，BOM 选段仍然可点', async () => {
    const blank = { passage: 'a   b', start: 1, end: 4, sourceOffset: 0 };
    const first = await mount(sheetElement({ selection: blank, onMark: async () => undefined }));
    expect(button('查词').disabled).toBe(true);
    expect(button('复制').disabled).toBe(true);
    expect(button('添加批注').disabled).toBe(true);

    // `trim()` 会把这一个 BOM 当空白；Kotlin 的 `isBlank()` 不会。
    await act(async () => {
      first.root.render(
        sheetElement({ selection: { passage: '\uFEFF', start: 0, end: 1, sourceOffset: 0 }, onMark: async () => undefined }),
      );
    });
    expect(button('复制').disabled).toBe(false);
    await act(async () => {
      button('添加批注').click();
    });
    expect(sheet().textContent).toContain('范围批注');
    expect(button('保存').disabled).toBe(false);
  });

  it('L197-201「复制」：把 (book, excerpt) 交给剪贴板端口，然后关面板', async () => {
    const copyText = vi.fn(async () => undefined);
    const onDismiss = vi.fn();
    await mount(sheetElement({ selection: BETA, copyText, onDismiss }));

    await act(async () => {
      button('复制').click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(copyText).toHaveBeenCalledTimes(1);
    // `ClipData.newPlainText(book, excerpt)`：标签是书名，内容是选中段（不含上下文）。
    expect(copyText.mock.calls[0]).toEqual(['书名', 'beta']);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('L194「查词」：先退场，退场回调里才 onDictionary(excerpt)', async () => {
    const events: string[] = [];
    const onDictionary = vi.fn((word: string) => events.push(`dictionary:${word}`));
    const onDismiss = vi.fn(() => events.push('dismiss'));
    await mount(sheetElement({ selection: BETA, onDictionary, onDismiss }));

    await act(async () => {
      button('查词').click();
    });
    // 退场动画（`WENKU_SHEET_EXIT_MS`）播完之后才该写 dictionaryPassage。
    expect(onDictionary).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(events).toEqual(['dismiss', 'dictionary:beta']);
  });

  it('L217-219「保存」：exit 后把 sourceOffset + start/end 与现算 excerpt 交给 onMark', async () => {
    const onMark = vi.fn(async (_payload: ReaderMarkPayload) => undefined);
    await mount(sheetElement({ selection: BETA, onMark }));

    await act(async () => {
      button('添加批注').click();
    });
    // 笔记走受控 textarea：用原生 setter + input 事件模拟用户输入。
    await act(async () => {
      const note = sheet().querySelector<HTMLTextAreaElement>('textarea[rows="5"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(note, '  我的笔记  ');
      note?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      button('下划线').click();
    });
    await act(async () => {
      button('保存').click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(onMark).toHaveBeenCalledTimes(1);
    // 笔记原样落库（Kotlin 只 `take(1200)`，不 trim）；`下划线` 置 `underline = true`。
    expect(onMark.mock.calls[0]?.[0]).toEqual({
      start: 506,
      end: 510,
      excerpt: 'beta',
      note: '  我的笔记  ',
      underline: true,
    });
  });

  it('L206-221 批注编辑区：标题切到「范围批注」，笔记上限 1200', async () => {
    await mount(sheetElement({ selection: BETA, onMark: async () => undefined }));

    expect(maybeButton('保存')).toBeNull();
    await act(async () => {
      button('添加批注').click();
    });
    expect(sheet().textContent).toContain('范围批注');
    const note = sheet().querySelector<HTMLTextAreaElement>('textarea[rows="5"]');
    expect(note?.value).toBe('');

    // L207 `note = it.take(1200)`：超过就截断，不是拒绝输入。
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(note, 'x'.repeat(1300));
      note?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(sheet().querySelector<HTMLTextAreaElement>('textarea[rows="5"]')?.value).toHaveLength(1200);
  });

  it('onMark === null 时整块批注 UI 不出现（L202 / L206 的 `onMark != null`）', async () => {
    await mount(sheetElement({ selection: BETA, onMark: null }));

    expect(maybeButton('添加批注')).toBeNull();
    expect(maybeButton('保存')).toBeNull();
    expect(sheet().textContent).not.toContain('笔记（可选）');
    // 其余四个动作照旧（Kotlin 只把批注这一路摘掉）。
    expect(button('查词').disabled).toBe(false);
    expect(button('分享摘录图片').disabled).toBe(false);
  });

  it('L223-231 图片两键：`isNotBlank() && !working`；进行中的按钮一起灰、出现进度圈', async () => {
    let release: (() => void) | null = null;
    const saveImage = vi.fn(
      (_fileName: string, _bytes: Uint8Array) =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    await mount(sheetElement({ selection: BETA, saveImage }));

    await act(async () => {
      button('保存摘录图片').click();
    });
    // 渲染 PNG 是微任务：等一轮。
    await act(async () => {
      await Promise.resolve();
    });

    expect(button('分享摘录图片').disabled).toBe(true);
    expect(button('保存摘录图片').disabled).toBe(true);
    expect(sheet().querySelector('[role="progressbar"]')).not.toBeNull();
    // 文字动作不受 working 影响（Kotlin L194 / L201 没有 `!working`）。
    expect(button('查词').disabled).toBe(false);
    expect(button('复制').disabled).toBe(false);

    await act(async () => {
      release?.();
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(saveImage).toHaveBeenCalledTimes(1);
    // `saveFile.launch("Ciallo-reading-moment.png")` 的文件名。
    expect(saveImage.mock.calls[0]?.[0]).toBe('Ciallo-reading-moment.png');
  });

  it('L149-178 分享分支：exit 之后才调用分享端口（不阻塞退场）', async () => {
    const shareImage = vi.fn((_fileName: string, _bytes: Uint8Array, _title: string) => Promise.resolve());
    await mount(sheetElement({ selection: BETA, shareImage }));

    await act(async () => {
      button('分享摘录图片').click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(shareImage).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(shareImage).toHaveBeenCalledTimes(1);
    expect(shareImage.mock.calls[0]?.[0]).toBe('Ciallo-reading-moment.png');
    expect(shareImage.mock.calls[0]?.[2]).toBe('导出阅读时刻');
  });

  it('L232 唯一的错误文案是「无法生成摘录图片」', async () => {
    excerptCard.renderExcerptCardPng.mockRejectedValueOnce(new Error('boom'));
    await mount(sheetElement({ selection: BETA }));

    await act(async () => {
      button('分享摘录图片').click();
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const alerts = sheet().querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toBe('无法生成摘录图片');
    // 失败不关面板（Kotlin `catch { error = true }` 不动 `close`）。
    expect(document.querySelector('[data-testid="reader-selection-sheet"]')).not.toBeNull();
    expect(button('分享摘录图片').disabled).toBe(false);
  });

  it('批注失败：面板里没有第二条错误文案（Kotlin 的 afterExit 没有 catch）', async () => {
    const onMark = vi.fn(async () => {
      throw new Error('落库失败');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await mount(sheetElement({ selection: BETA, onMark }));

    await act(async () => {
      button('添加批注').click();
    });
    await act(async () => {
      button('保存').click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(onMark).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('无法保存批注');
    expect(document.body.textContent).not.toContain('请重试');
    warn.mockRestore();
  });

  it('L121-124 / L179-180 关闭键：先 onDismiss，再执行 exit 里挂的动作（不多不少一次）', async () => {
    const onDismiss = vi.fn();
    await mount(sheetElement({ selection: BETA, onDismiss }));

    await act(async () => {
      sheet().querySelector<HTMLButtonElement>('button[aria-label="关闭"]')?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

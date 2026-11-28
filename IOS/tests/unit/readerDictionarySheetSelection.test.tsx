/**
 * readerDictionarySheetSelection.test.tsx — `ReaderDictionarySheet` 的 Select 页选区回归。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/reader/ReaderDictionarySheet.kt`
 *   L186-198 `DictionaryPane.Select`：
 *     · `OutlinedTextField(selectedText, { selectedText = it }, readOnly = true, maxLines = 10)`
 *       —— `selectedText` 是 `TextFieldValue`，选区就是它的 `selection: TextRange`；
 *     · `WenkuPillButton("查询选中文字", …, enabled = !selectedText.selection.collapsed)`
 *       —— **选区折叠时按钮必须是禁用的**；
 *     · 点击时 `query = selectedText.text.substring(start, end).trim().take(120)`
 *       —— **只查被选中的那一段**，不是整段正文。
 *
 * 修复前的 iOS 行为（本次回归的对象）：
 *   按钮永远可点，点击后把 `selectedText`（整篇 passage）整段塞进 query，
 *   即使屏幕上根本没有选区。运行日志见 audit-reader-dictionary-runtime.log。
 *
 * 覆盖：
 *   (a) Select 页初始无选区 → 「查询选中文字」禁用（collapsed 的 real TextRange）；
 *   (b) 触摸路径（`pointerup`）+ 键盘路径（`keyup`）都能记到 textarea 的真实选区；
 *   (c) 点击后 query 只有选中词（`beta`），且 fake store 只收到这个词 —— 不含整段正文；
 *   (d) 正文变化后旧选区作废，按钮重新禁用（不点旧词）；
 *   (e) 键盘全选（Ctrl/Meta+A）→ 整段（trim 后）。
 *
 * 全程 jsdom + 内存 store，不联网、不碰平台端口。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReaderDictionaryStore } from '@core/data/readerDictionaryStore';
import { ReaderDictionarySheet } from '@ui/components/reader/ReaderDictionarySheet';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

afterEach(async () => {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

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

/** `ReaderDictionaryStore` 的离线替身：一份启用的词典，释义回显被查的词。 */
function fakeStore(): {
  readonly store: ReaderDictionaryStore;
  readonly lookup: ReturnType<typeof vi.fn>;
} {
  const lookup = vi.fn(async (query: string) => [
    { dictionary: '测试词典', word: query, definition: `${query} 的释义` },
  ]);
  const store = {
    list: async () => [{ id: 'dict-1', name: '测试词典', enabled: true }],
    lookup,
    enable: async () => [{ id: 'dict-1', name: '测试词典', enabled: true }],
    remove: async () => [],
    import: async () => [],
  } as unknown as ReaderDictionaryStore;
  return { store, lookup };
}

function sheet(
  store: ReaderDictionaryStore,
  passage: string,
  extra: Partial<Parameters<typeof ReaderDictionarySheet>[0]> = {},
): React.ReactElement {
  return (
    <ReaderDictionarySheet
      store={store}
      passage={passage}
      pickFiles={async () => []}
      openExternal={async () => undefined}
      onDismiss={() => undefined}
      {...extra}
    />
  );
}

function panel(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[data-testid="reader-dictionary-sheet"]');
  if (found === null) throw new Error('dictionary sheet not mounted');
  return found;
}

function buttonWithText(text: string): HTMLButtonElement {
  const found = Array.from(panel().querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === text,
  );
  if (found === undefined) throw new Error(`button not found: ${text}`);
  return found;
}

/** 进入 Select 页（Lookup 页的「从正文选词」）。 */
async function openSelect(): Promise<HTMLTextAreaElement> {
  await act(async () => {
    buttonWithText('从正文选词').click();
  });
  const field = panel().querySelector<HTMLTextAreaElement>('textarea');
  if (field === null) throw new Error('select textarea not found');
  return field;
}

/** 让 store.list() 的 promise 落地、并等 debounce 查词跑完（180ms + 余量）。 */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 260));
  });
}

function lookupInput(): HTMLInputElement {
  const found = panel().querySelector<HTMLInputElement>('input');
  if (found === null) throw new Error('query input not found');
  return found;
}

describe('ReaderDictionarySheet Select 页（ReaderDictionarySheet.kt:186-198）', () => {
  it('无选区时「查询选中文字」禁用，且不会用整段正文查词', async () => {
    const { store, lookup } = fakeStore();
    await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    const field = await openSelect();
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe('alpha beta gamma');

    // (a) 没有选区 = collapsed 的 TextRange。
    expect(buttonWithText('查询选中文字').disabled).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('触摸/键盘选区只查被选中的词（beta），不是整段正文', async () => {
    const { store, lookup } = fakeStore();
    await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    const field = await openSelect();
    const start = field.value.indexOf('beta');
    const end = start + 'beta'.length;

    // (b) 触摸路径：拖手柄结束后 WebView 落选区，再补发 pointerup。
    await act(async () => {
      field.focus();
      field.setSelectionRange(start, end);
      field.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(buttonWithText('查询选中文字').disabled).toBe(false);

    // (c) 点按钮即取该选区：query 只有 beta，store 也只会收到 beta。
    await act(async () => {
      buttonWithText('查询选中文字').click();
    });
    await settle();

    expect(lookupInput().value).toBe('beta');
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]?.[0]).toBe('beta');
    expect(panel().textContent).toContain('beta 的释义');
  });

  it('键盘路径（Shift+方向键 → keyup）同样记录选区', async () => {
    const { store, lookup } = fakeStore();
    await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    const field = await openSelect();
    await act(async () => {
      field.focus();
      field.setSelectionRange(6, 10); // beta
      field.dispatchEvent(
        new KeyboardEvent('keyup', { key: 'ArrowRight', shiftKey: true, bubbles: true }),
      );
    });

    await act(async () => {
      buttonWithText('查询选中文字').click();
    });
    await settle();

    expect(lookupInput().value).toBe('beta');
    expect(lookup.mock.calls[0]?.[0]).toBe('beta');
  });

  it('正文变化后旧选区作废：按钮回到禁用，点不了旧词', async () => {
    const { store, lookup } = fakeStore();
    const first = await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    const field = await openSelect();
    await act(async () => {
      field.focus();
      field.setSelectionRange(6, 10);
      field.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(buttonWithText('查询选中文字').disabled).toBe(false);

    // (d) 换正文：Kotlin `remember(passage)` 会重建 TextFieldValue（选区归零）。
    await act(async () => {
      first.root.render(sheet(store, '完全不同的另一段正文'));
    });

    const next = panel().querySelector<HTMLTextAreaElement>('textarea');
    expect(next?.value).toBe('完全不同的另一段正文');
    expect(buttonWithText('查询选中文字').disabled).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('键盘全选（Ctrl/Meta+A）后查询整段（trim）', async () => {
    const { store, lookup } = fakeStore();
    await mount(sheet(store, '  alpha beta  '));
    await settle();

    const field = await openSelect();
    await act(async () => {
      field.focus();
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }));
    });
    expect(buttonWithText('查询选中文字').disabled).toBe(false);

    await act(async () => {
      buttonWithText('查询选中文字').click();
    });
    await settle();

    expect(lookupInput().value).toBe('alpha beta');
    expect(lookup.mock.calls[0]?.[0]).toBe('alpha beta');
  });

  it('失焦导致的「选区折叠」不清掉快照：点按钮仍查到选中的词', async () => {
    const { store, lookup } = fakeStore();
    await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    const field = await openSelect();
    await act(async () => {
      field.focus();
      field.setSelectionRange(6, 10); // beta
      field.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(buttonWithText('查询选中文字').disabled).toBe(false);

    // 部分内核在按钮拿到焦点后先发一次 0-0 的选区事件；失焦期间的折叠不算取消选区。
    await act(async () => {
      field.blur();
      field.setSelectionRange(0, 0);
      field.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
    });
    expect(buttonWithText('查询选中文字').disabled).toBe(false);

    await act(async () => {
      buttonWithText('查询选中文字').click();
    });
    await settle();
    expect(lookup.mock.calls[0]?.[0]).toBe('beta');
  });

  it('离开 Select 页再进来时选区重置（不残留上一次的 range）', async () => {
    const { store } = fakeStore();
    await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    const field = await openSelect();
    await act(async () => {
      field.focus();
      field.setSelectionRange(6, 10);
      field.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    await act(async () => {
      panel().querySelector<HTMLButtonElement>('button[aria-label="返回"]')?.click();
    });

    const again = await openSelect();
    expect(again.value).toBe('alpha beta gamma');
    expect(buttonWithText('查询选中文字').disabled).toBe(true);
  });
});

/* ═════════════ 空白集：面板壳必须用 Kotlin 的 `Char.isWhitespace()` ═════════════ */

/**
 * `ReaderDictionarySheet.kt` 的五处判据全部按 `Char.isWhitespace()`
 * （= Java `Character.isWhitespace || isSpaceChar`）：
 *
 *   L95  `if (query.isBlank() || dictionaries.none { it.enabled } || busy) return@LaunchedEffect`
 *   L152 `enabled = passage.isNotBlank()`（「从正文选词」）
 *   L162 `query.isBlank() -> Unit`（结果区 idle）
 *   L176 `if (query.isNotBlank())`（「用有道在线查词」的可见性）
 *   L179 `.appendQueryParameter("q", query.trim())`
 *
 * 与 JS `trim()` / `/\s/` **两个方向都有差**，所以两侧各钉一个字符：
 *   · `\uFEFF`（BOM）：JS 当空白 → `'\uFEFF'.trim() === ''`；Kotlin **不** →
 *     `"\uFEFF".isBlank() == false`，Android 上会亮有道按钮、会照常查词；
 *   · `\u001C`（文件分隔符）：Kotlin 当空白 → `"\u001C".isBlank() == true`；JS **不** →
 *     `'\u001C'.trim() === '\u001C'`，Android 上不亮按钮、不查词。
 *
 * 修复前面板壳写的是 `query.trim() !== ''` / `selectionText.trim() === ''`：
 * 只含 BOM 的查询被误判成空（按钮消失、查词不触发），只含 `\u001C` 的查询被误判成非空
 * （多画一个按钮、拿分隔符去查词）。这两条用例在改回 JS `trim()` 时会立刻变红。
 */
describe('空白集与 Kotlin 同口径（ReaderDictionarySheet.kt:95 / 152 / 176）', () => {
  /** 受控 `<input type="search">` 的「用户输入」：原生 setter + input 事件。 */
  async function typeQuery(value: string): Promise<void> {
    await act(async () => {
      const input = lookupInput();
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  /** L176 `if (query.isNotBlank())` 才画的那个按钮。 */
  function onlineButton(): HTMLButtonElement | null {
    return (
      Array.from(panel().querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent?.includes('用有道在线查词') === true,
      ) ?? null
    );
  }

  it('只含一个 BOM 的查询不是空：有道按钮在，且照常查词（JS trim 会判成空）', async () => {
    const { store, lookup } = fakeStore();
    await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    // 空查询：L176 不画按钮。
    expect(onlineButton()).toBeNull();

    // JS `'\uFEFF'.trim() === ''` —— 用 trim 判空就不会出现这个按钮。
    await typeQuery('\uFEFF');
    expect(lookupInput().value).toBe('\uFEFF');
    expect(onlineButton()).not.toBeNull();

    // L95 的防抖：Kotlin 认为它不空白，所以真的会去查；查的就是原串（不 trim 掉 BOM）。
    await settle();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]?.[0]).toBe('\uFEFF');
  });

  it('只含 \\u001C 的查询是空：不画有道按钮，也不查词（JS trim 会当成非空）', async () => {
    const { store, lookup } = fakeStore();
    await mount(sheet(store, 'alpha beta gamma'));
    await settle();

    // JS `'\u001C'.trim() === '\u001C'` —— 用 trim 判空就会误画按钮、误查词。
    await typeQuery('\u001C');
    expect(lookupInput().value).toBe('\u001C');
    expect(onlineButton()).toBeNull();

    await settle();
    expect(lookup).not.toHaveBeenCalled();
  });

  it('L152 passage 只含 BOM → 「从正文选词」可用（`isNotBlank()` 为真）；JS trim 会禁用', async () => {
    const { store } = fakeStore();
    await mount(sheet(store, '\uFEFF'));
    await settle();

    expect(buttonWithText('从正文选词').disabled).toBe(false);
  });

  it('L152 passage 只含 \\u001C → 「从正文选词」禁用（`isNotBlank()` 为假）；JS trim 会启用', async () => {
    const { store } = fakeStore();
    await mount(sheet(store, '\u001C\u001D\u001E\u001F'));
    await settle();

    expect(buttonWithText('从正文选词').disabled).toBe(true);
  });

  it('普通空白与空串仍然禁用「从正文选词」（常规路径不回退）', async () => {
    const { store } = fakeStore();
    await mount(sheet(store, ' \n\t\u3000'));
    await settle();

    expect(buttonWithText('从正文选词').disabled).toBe(true);
  });
});

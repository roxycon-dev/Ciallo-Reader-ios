/**
 * comicSourceImportSheet.test.tsx — 本地 Venera 漫画源 JS 批量导入的 UI 回归。
 *
 * 权威源：`novel-reader/app/src/main/java/com/example/ui/source/ComicSourceImportSheet.kt`
 * L32-96 + `SourceManagementScreen.kt` L566-597 + `source/SourceViewModel.kt` L55-107。
 *
 * 覆盖 1.6.9 这一功能的**界面半场**（逻辑半场由 `tests/parity/importedComicSourcesParity.test.ts`
 * 与 `@core/ui/comicSourceImportSheet` 负责）：
 *
 *   (a) 平台未注入 `comicSourceImportIo` 时，「导入漫画源 JS 文件」这一行**不出现**；
 *       注入后出现，且点它会走**独立的**多选 JS 选择器（不碰 JSON 那条单文件路径）；
 *   (b) 选完文件先进入忙态（「正在识别 JS 文件…」），识别完成后换候选列表；
 *   (c) 默认勾选 = 没装过 ∩ 不在现有源里 ∩ 能解析出 id（Kotlin L39-42 的三条过滤）；
 *   (d) 详情行三级分支：解析失败红字（无勾选框）/ 替换现有版本 x → y / key · version；
 *   (e) 底部按钮的计数与「导入所选（n）」文案，点下去把**勾选集合**交给 install；
 *   (f) 安装完成后面板关闭、候选被清空。
 *
 * 仓库没有 `@testing-library/react`，沿用 tests/unit 既有写法：`react-dom/client` + `act`。
 *
 * ⚠️ 文件选择：jsdom 不能真的跑系统文件选择器，所以对隐藏的 `<input type="file">` 用
 * `Object.defineProperty` 挂一个假 `files` 再派发原生 `change` —— React 的 `onChange`
 * 监听在 root 上，等价于用户选完文件。`event.target.value = ''` 在 file input 上合法，
 * 不需要额外桩。
 */

import { act } from 'react';
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  importedSourceId,
  type ImportedSourceCandidate,
  type ImportedSourceDefinition,
} from '@core/source/js/importedComicSources';
import { ComicSourceImportSheet } from '@ui/components/source/ComicSourceImportSheet';
import {
  NULL_SOURCE_IO,
  SourceManagementPage,
  type ComicSourceImportIo,
} from '@ui/pages/SourceManagementPage';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const previousFlags = flags.IS_REACT_ACT_ENVIRONMENT;

afterEach(() => {
  if (previousFlags === undefined) delete flags.IS_REACT_ACT_ENVIRONMENT;
  else flags.IS_REACT_ACT_ENVIRONMENT = previousFlags;
});

/* ── helpers ── */

interface Mounted {
  readonly host: HTMLDivElement;
  readonly root: Root;
}

const mounted: Mounted[] = [];

async function mount(node: ReactNode): Promise<Mounted> {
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

async function unmountAll(): Promise<void> {
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
}

afterEach(async () => {
  await unmountAll();
});

/** 让 rAF / 微任务 / 0ms 定时器都跑完（`WenkuActionSheet` 的入场用 rAF）。 */
async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function definition(key: string, name: string, version: string): ImportedSourceDefinition {
  return {
    key,
    name,
    version,
    className: 'Src',
    script: 'class Src extends ComicSource {}',
    hasAccount: false,
    hasSearch: true,
  };
}

function candidate(over: Partial<ImportedSourceCandidate>): ImportedSourceCandidate {
  return {
    fileName: 'file.js',
    definition: null,
    error: null,
    installedVersion: null,
    ...over,
  };
}

/** 给隐藏的 file input 挂假 `files` 并派发原生 `change`。 */
async function chooseFiles(host: HTMLElement, testId: string, files: readonly File[]): Promise<void> {
  const input = host.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  expect(input).not.toBeNull();
  Object.defineProperty(input as HTMLInputElement, 'files', {
    value: files,
    configurable: true,
  });
  await act(async () => {
    (input as HTMLInputElement).dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function optionLabels(host: HTMLElement): readonly (string | null)[] {
  return [...host.querySelectorAll('.source-mgmt-modal-option')].map((el) => el.textContent);
}

function clickButtonByText(host: HTMLElement, text: string): void {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find(
    (el) => el.textContent?.trim() === text,
  );
  expect(button, `找不到按钮：${text}`).not.toBeUndefined();
  act(() => {
    (button as HTMLButtonElement).click();
  });
}

/* ── (a) 注入契约决定这一行是否出现 ── */

describe('导入方式面板里的「导入漫画源 JS 文件」（SourceManagementScreen.kt L566-574）', () => {
  it('未注入 comicSourceImportIo 时整行不渲染，其余三条 JSON 路径照旧', async () => {
    const m = await mount(<SourceManagementPage io={NULL_SOURCE_IO} />);
    await flush();
    clickButtonByText(m.host, '导入 JSON 书源');
    await flush();

    const labels = optionLabels(m.host);
    expect(labels).not.toContain('导入漫画源 JS 文件');
    // 既有三条路径必须原样保留。
    expect(labels).toContain('导入小说书源 JSON 文件');
    expect(labels).toContain('粘贴 JSON 配置');
    expect(labels).toContain('网络导入书源');
    // 独立的 JS 选择器也不该挂载。
    expect(m.host.querySelector('[data-testid="comic-source-file-input"]')).toBeNull();
  });

  it('注入后出现在第一位，并走独立的多选 JS 选择器', async () => {
    const inspect = vi.fn(async () => ({ candidates: [], overflow: 0 }));
    const io: ComicSourceImportIo = { inspect, install: vi.fn(async () => ({ installed: 0, failed: 0 })) };
    const m = await mount(<SourceManagementPage io={NULL_SOURCE_IO} comicSourceImportIo={io} />);
    await flush();
    clickButtonByText(m.host, '导入 JSON 书源');
    await flush();

    const labels = optionLabels(m.host);
    expect(labels[0]).toBe('导入漫画源 JS 文件');
    // JSON 的三条路径一个不少。
    expect(labels).toContain('导入小说书源 JSON 文件');
    expect(labels).toContain('粘贴 JSON 配置');
    expect(labels).toContain('网络导入书源');

    const input = m.host.querySelector<HTMLInputElement>('[data-testid="comic-source-file-input"]');
    expect(input?.multiple).toBe(true);
    // JSON 那条单文件选择器还在，且不带 multiple（两条路径互不影响）。
    const jsonInput = m.host.querySelector<HTMLInputElement>('input[aria-label="选择书源文件"]');
    expect(jsonInput?.multiple).toBe(false);
  });
});

/* ── (b)(f) 忙态 → 候选 → 安装完成 ── */

describe('SourceManagementPage × ComicSourceImportSheet 的整条导入链', () => {
  it('先忙态「正在识别 JS 文件…」，识别完成后换成候选；安装后关闭面板', async () => {
    const alpha = candidate({ fileName: 'alpha.js', definition: definition('alpha', 'Alpha 漫画', '2.0.0') });
    let resolveInspect: ((value: { candidates: readonly ImportedSourceCandidate[]; overflow: number }) => void) | null =
      null;
    const inspect = vi.fn(
      (_files: readonly File[]) =>
        new Promise<{ candidates: readonly ImportedSourceCandidate[]; overflow: number }>((resolve) => {
          resolveInspect = resolve;
        }),
    );
    const install = vi.fn(
      async (_candidates: readonly ImportedSourceCandidate[], _selected: ReadonlySet<string>) => ({
        installed: 1,
        failed: 0,
      }),
    );
    const m = await mount(
      <SourceManagementPage
        io={NULL_SOURCE_IO}
        comicSourceImportIo={{ inspect, install } as ComicSourceImportIo}
      />,
    );
    await flush();

    clickButtonByText(m.host, '导入 JSON 书源');
    await flush();
    clickButtonByText(m.host, '导入漫画源 JS 文件');
    await flush();

    const files = [new File(['class A extends ComicSource {}'], 'alpha.js', { type: 'text/javascript' })];
    await chooseFiles(m.host, 'comic-source-file-input', files);
    await flush();

    expect(inspect).toHaveBeenCalledTimes(1);
    expect(inspect.mock.calls[0]?.[0]).toHaveLength(1);

    // 忙态：只显示进度，没有列表、没有底部按钮。
    const sheet = m.host.querySelector('[data-testid="comic-source-import-sheet"]');
    expect(sheet).not.toBeNull();
    expect(sheet?.textContent).toContain('正在识别 JS 文件…');
    expect(m.host.querySelector('[data-testid="comic-source-import-install"]')).toBeNull();
    expect(m.host.querySelectorAll('.comic-import__row')).toHaveLength(0);

    // 识别完成 → 候选列表 + 底部按钮。
    await act(async () => {
      resolveInspect?.({ candidates: [alpha], overflow: 0 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    expect(m.host.querySelectorAll('.comic-import__row')).toHaveLength(1);
    expect(m.host.querySelector('.comic-import__name')?.textContent).toBe('Alpha 漫画');
    // 新源只有一条，默认勾上 → 计数为 1。
    expect(m.host.querySelector('.comic-import__submit')?.textContent).toContain('导入所选（1）');

    // 点「导入所选（1）」→ 把勾选集合（= 默认勾选）交给 install。
    clickButtonByText(m.host, '导入所选（1）');
    await flush();

    expect(install).toHaveBeenCalledTimes(1);
    expect(install.mock.calls[0]?.[1]).toEqual(new Set([importedSourceId('alpha')]));
    // Android L100 `_comicImport.value = null`：装完面板整个消失。
    expect(m.host.querySelector('[data-testid="comic-source-import-sheet"]')).toBeNull();
  });
});

/* ── (c)(d)(e) 面板本体的默认勾选 / 三级详情 / 计数 ── */

describe('ComicSourceImportSheet 的默认勾选与详情行（ComicSourceImportSheet.kt L39-80）', () => {
  function render(preview: {
    candidates: readonly ImportedSourceCandidate[];
    busy: boolean;
    overflow: number;
  }, existing: ReadonlyMap<string, string | null>, onInstall = vi.fn(), onDismiss = vi.fn()) {
    return {
      node: (
        <ComicSourceImportSheet
          preview={preview}
          existing={existing}
          onDismiss={onDismiss}
          onInstall={onInstall}
        />
      ),
      onInstall,
      onDismiss,
    };
  }

  it('默认勾选排除「已装的」与「已被现有源占用的」id，详情行走三级分支', async () => {
    const fresh = candidate({
      fileName: 'fresh.js',
      definition: definition('fresh', '全新源', '1.2.0'),
    });
    const upgrade = candidate({
      fileName: 'upgrade.js',
      definition: definition('upgrade', '升级源', '2.0.0'),
      installedVersion: '1.0.0',
    });
    const taken = candidate({
      fileName: 'taken.js',
      definition: definition('taken', '重名源', '3.0.0'),
    });
    const broken = candidate({ fileName: 'broken.js', error: '书源脚本无效' });

    // `taken` 的 id 已被一个非本批的现有源占用（`existing` 键集合）。
    const existing = new Map<string, string | null>([[importedSourceId('taken'), null]]);
    const { node, onInstall } = render(
      { candidates: [fresh, upgrade, taken, broken], busy: false, overflow: 0 },
      existing,
    );
    const m = await mount(node);
    await flush();

    // L52-53 信任提示逐字。
    expect(m.host.querySelector('.comic-import__notice')?.textContent).toBe(
      '仅安装你信任的 Venera 兼容脚本。',
    );

    const names = [...m.host.querySelectorAll('.comic-import__name')].map((el) => el.textContent);
    expect(names).toEqual(['全新源', '升级源', '重名源', 'broken.js']);

    const details = [...m.host.querySelectorAll('.comic-import__detail')];
    expect(details[0]?.textContent).toBe('fresh · 1.2.0');
    expect(details[1]?.textContent).toBe('替换现有版本 1.0.0 → 2.0.0');
    expect(details[2]?.textContent).toBe('taken · 3.0.0');
    // 解析失败 → 红字 error 皮肤（Kotlin `colorScheme.error`）。
    expect(details[3]?.textContent).toBe('书源脚本无效');
    expect(details[3]?.className).toContain('comic-import__detail--error');

    // 只有「能解析出 id」的行才画勾选框 → 4 行里 3 个。
    const boxes = [...m.host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(3);
    // 默认勾选只留 fresh：upgrade 已装、taken 被占用。
    expect(boxes.map((b) => b.checked)).toEqual([true, false, false]);
    expect(m.host.querySelector('.comic-import__submit')?.textContent).toContain('导入所选（1）');

    // 勾一个已被占用的源 → 计数变 2；再全部取消 → 按钮禁用。
    await act(async () => {
      boxes[2]?.click();
    });
    expect(m.host.querySelector('.comic-import__submit')?.textContent).toContain('导入所选（2）');

    await act(async () => {
      boxes[0]?.click();
      boxes[2]?.click();
    });
    const submit = m.host.querySelector<HTMLButtonElement>('[data-testid="comic-source-import-install"]');
    expect(submit?.disabled).toBe(true);
    expect(submit?.textContent).toContain('导入所选（0）');
    expect(onInstall).not.toHaveBeenCalled();
  });

  it('溢出提示只在 overflow > 0 时出现（L81-84）', async () => {
    const one = candidate({ fileName: 'a.js', definition: definition('a', '源 A', '1.0.0') });

    const clean = render({ candidates: [one], busy: false, overflow: 0 }, new Map());
    const m1 = await mount(clean.node);
    await flush();
    expect(m1.host.querySelector('.comic-import__overflow')).toBeNull();
    await act(async () => {
      m1.root.unmount();
    });

    const overflowed = render({ candidates: [one], busy: false, overflow: 3 }, new Map());
    const m2 = await mount(overflowed.node);
    await flush();
    expect(m2.host.querySelector('.comic-import__overflow')?.textContent).toBe(
      '每次最多导入 20 个，另有 3 个未检查',
    );
  });

  it('忙态不渲染列表与底部按钮，安装中显示「正在导入漫画源…」（L44-49 / L88）', async () => {
    const one = candidate({ fileName: 'a.js', definition: definition('a', '源 A', '1.0.0') });
    const { node } = render({ candidates: [one], busy: true, overflow: 0 }, new Map());
    const m = await mount(node);
    await flush();

    expect(m.host.querySelector('.comic-import__busy-text')?.textContent).toBe('正在导入漫画源…');
    expect(m.host.querySelectorAll('.comic-import__row')).toHaveLength(0);
    expect(m.host.querySelector('[data-testid="comic-source-import-install"]')).toBeNull();
    // 忙态关闭按钮被禁用（`dismissEnabled = !preview.busy`）。
    expect(
      m.host.querySelector<HTMLButtonElement>('[data-testid="wenku-action-sheet-close"]')?.disabled,
    ).toBe(true);
  });
});

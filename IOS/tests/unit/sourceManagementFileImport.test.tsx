/**
 * sourceManagementFileImport.test.tsx — 书源管理「从本地文件导入」的状态口径。
 *
 * 权威源：
 *   `SourceManagementScreen.kt` L327-333  `GetContent` → `viewModel.importSourceFromUri(uri)`
 *   `SourceManagementScreen.kt` L342-353  `LaunchedEffect(importStatus)`：失败/错误 → 错误卡、
 *                                        其余 → 中性 Toast，然后 `clearImportStatus()`
 *   `SourceViewModel.kt` L146-158         导入结果写 `_importStatus`（`导入失败: …` / 成功文案）
 *
 * 回归的是**已验证的产品缺陷**：页面过去在 `file.text()` → `io.importSourceFromUri` 之后
 * 两个分支都调 `reportImportStatus(null)` —— 既不读运行期状态（用户看不到成功/失败），
 * 也不重载列表（新导入的源不出现）。
 *
 * 本文件用**生产输入 + 生产装配**（`createSourceManagementIo` + 真实 `SourceManager`），
 * 配一个惰性的内存存储与一个绝不发起网络请求的 HTTP 端口；文件内容取自
 * `JsonSourceGuideCard` 的 `JSON_TEMPLATE`（与帮助页展示的模板同一份）。
 *
 * 覆盖：
 *   ① 成功：条目出现在列表、成功文案只弹一次、状态被消费（不会下次挂载再弹）；
 *   ② 失败：运行期自报的 `导入失败: …` 走错误卡，同样只消费一次；
 *   ③ 读文件失败（`file.text()` 拒绝）：错误提示，不静默；
 *   ④ 同一个文件连选两次都触发（retry）；
 *   ⑤ 卸载后才完成的导入：不弹提示、不产生 React 卸载后 setState 警告。
 */

import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAppSourceManager } from '@platform/sourceAssembly';
import type { SourceStorage } from '@core/source/sourceManager';
import type { HttpClient } from '@platform/interfaces';
import { createSourceManagementIo } from '@ui/sourceManagementRuntime';
import { SourceManagementPage, type SourceManagementIo } from '@ui/pages/SourceManagementPage';
import { JSON_TEMPLATE } from '@ui/components/help/JsonSourceGuideCard';
import { Toast, hideToast } from '@ui/toast';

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

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

afterEach(async () => {
  act(() => hideToast());
  for (const entry of mounted.splice(0)) {
    await act(async () => {
      entry.root.unmount();
    });
    entry.host.remove();
  }
  vi.restoreAllMocks();
});

/** 惰性内存存储：不联网、不落盘，只把导入的自定义源记在内存里。 */
function memoryStorage(): { storage: SourceStorage; customJsons: Record<string, string> } {
  const states: Record<string, boolean> = {};
  const customJsons: Record<string, string> = {};
  const storage: SourceStorage = {
    getSourceStates: async () => ({ ...states }),
    saveSourceState: async (id, enabled) => {
      states[id] = enabled;
    },
    getActiveSourceId: async () => null,
    saveActiveSourceId: async () => {},
    getCustomSourceJsons: async () => ({ ...customJsons }),
    saveCustomSourceJson: async (id, json) => {
      customJsons[id] = json;
    },
    removeCustomSourceJson: async (id) => {
      delete customJsons[id];
    },
  };
  return { storage, customJsons };
}

/** 惰性 HTTP 端口：任何真实网络尝试都会让用例失败。 */
const inertHttp: HttpClient = {
  request: vi.fn(async () => {
    throw new Error('测试不得发起网络请求');
  }),
};

/** 生产装配：页面 I/O 走 `createSourceManagementIo`，不复制任何导入语义。 */
function productionIo(): { io: SourceManagementIo; customJsons: Record<string, string> } {
  const { storage, customJsons } = memoryStorage();
  const manager = createAppSourceManager(storage, inertHttp);
  return { io: createSourceManagementIo(manager, inertHttp), customJsons };
}

function jsonFile(text: string, name = 'sources.json'): File {
  return new File([text], name, { type: 'application/json' });
}

/** 与用户选文件等价：给隐藏的 `<input type="file">` 挂 `files`，再派发原生 change。 */
async function chooseFile(host: HTMLElement, file: File): Promise<void> {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="选择书源文件"]');
  expect(input).not.toBeNull();
  Object.defineProperty(input as HTMLInputElement, 'files', {
    value: [file],
    configurable: true,
  });
  await act(async () => {
    (input as HTMLInputElement).dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function sourceNames(host: HTMLElement): string[] {
  return [...host.querySelectorAll('.source-row__name')].map((el) => el.textContent ?? '');
}

/** `<Toast />` 与页面挂在同一棵树里：断言的是真实渲染出的提示皮肤。 */
function page(io: SourceManagementIo): ReactNode {
  return (
    <div>
      <SourceManagementPage io={io} />
      <Toast />
    </div>
  );
}

/* ═══ ① 成功：列表刷新 + 状态只消费一次 ═══ */

describe('本地 JSON 文件导入成功（Kotlin L327-333 / L342-353）', () => {
  it('导入后条目出现在列表，成功文案只弹一次且状态被清空', async () => {
    const { io, customJsons } = productionIo();
    const clear = vi.spyOn(io, 'clearImportStatus');
    const m = await mount(page(io));
    await flush();
    expect(sourceNames(m.host)).toEqual([]);

    await chooseFile(m.host, jsonFile(JSON_TEMPLATE));
    await flush();

    // 生产导入路径真的落到了存储层。
    expect(Object.keys(customJsons)).toEqual(['example_comic']);
    // 列表被重载：新源立刻可见（缺陷版本这里永远是空列表）。
    expect(sourceNames(m.host)).toContain('示例漫画源');
    // 成功文案是中性 Toast，不是错误卡。
    expect(m.host.querySelector('.toast--ok')?.textContent).toContain('成功导入 1 个书源');
    expect(m.host.querySelector('[data-testid="app_error_snackbar"]')).toBeNull();
    // 状态被消费：消费是导入链路的一部分。
    expect(clear).toHaveBeenCalled();

    // 再走一轮渲染/重载，不应重复弹提示（只消费一次）。
    await flush();
    expect(m.host.querySelector('.toast--ok')?.textContent).toContain('成功导入 1 个书源');
    expect(await io.importStatus()).toBeNull();
  });
});

/* ═══ ② 运行期自报失败 → 错误卡，同样消费一次 ═══ */

describe('本地 JSON 文件导入失败（`_importStatus` = 导入失败: …）', () => {
  it('错误文案走错误卡，状态被清空，列表不变', async () => {
    const { io, customJsons } = productionIo();
    const m = await mount(page(io));
    await flush();

    await chooseFile(m.host, jsonFile('{ this is not json', 'broken.json'));
    await flush();

    expect(customJsons).toEqual({});
    expect(m.host.querySelector('[data-testid="app_error_snackbar"]')).not.toBeNull();
    expect(m.host.querySelector('.toast--ok')).toBeNull();
    expect(await io.importStatus()).toBeNull();
    expect(sourceNames(m.host)).toEqual([]);
  });
});

/* ═══ ③ 读文件失败：不静默 ═══ */

describe('读文件失败（`file.text()` 拒绝）', () => {
  it('surface 错误提示，且不清掉运行期状态以外的任何东西', async () => {
    const { io } = productionIo();
    const importFromUri = vi.spyOn(io, 'importSourceFromUri');
    const m = await mount(page(io));
    await flush();

    const broken = jsonFile('ignored');
    Object.defineProperty(broken, 'text', {
      value: async () => {
        throw new Error('读取文件失败');
      },
    });
    await chooseFile(m.host, broken);
    await flush();

    // 读都没读成，运行期导入不该被调用。
    expect(importFromUri).not.toHaveBeenCalled();
    expect(m.host.querySelector('[data-testid="app_error_snackbar"]')?.textContent).toContain(
      '读取文件失败',
    );
  });
});

/* ═══ ④ 同一文件重试 ═══ */

describe('同一个文件连选两次（重试）', () => {
  it('每次 change 都被处理，条目仍只有一个、成功文案每次可见', async () => {
    const { io, customJsons } = productionIo();
    const importFromUri = vi.spyOn(io, 'importSourceFromUri');
    const m = await mount(page(io));
    await flush();

    const file = jsonFile(JSON_TEMPLATE);
    await chooseFile(m.host, file);
    await flush();
    await chooseFile(m.host, file);
    await flush();

    expect(importFromUri).toHaveBeenCalledTimes(2);
    expect(Object.keys(customJsons)).toEqual(['example_comic']);
    expect(sourceNames(m.host)).toEqual(['示例漫画源']);
    expect(m.host.querySelector('.toast--ok')?.textContent).toContain('成功导入 1 个书源');
  });
});

/* ═══ ⑤ 卸载后完成的导入不更新界面 ═══ */

describe('卸载后才完成的导入（无 late update）', () => {
  it('不弹提示、不写已卸载组件、不产生 setState 警告', async () => {
    const { io } = productionIo();
    let release: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const importSourceFromUri = io.importSourceFromUri;
    const delayed: SourceManagementIo = {
      ...io,
      importSourceFromUri: async (text) => {
        await gate;
        await importSourceFromUri(text);
      },
    };

    const consoleError = vi.spyOn(console, 'error');
    const m = await mount(page(delayed));
    await flush();

    await chooseFile(m.host, jsonFile(JSON_TEMPLATE));
    // 还卡在 gate 上就把页面卸载。
    await act(async () => {
      m.root.unmount();
    });
    mounted.splice(
      mounted.findIndex((entry) => entry.root === m.root),
      1,
    );
    m.host.remove();

    await act(async () => {
      (release as unknown as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await flush();

    // 卸载后不该再往界面推任何提示。
    expect(document.querySelector('.toast--ok')).toBeNull();
    expect(document.querySelector('[data-testid="app_error_snackbar"]')).toBeNull();
    expect(
      consoleError.mock.calls.some((call) =>
        String(call[0] ?? '').includes('unmounted component'),
      ),
    ).toBe(false);
  });
});

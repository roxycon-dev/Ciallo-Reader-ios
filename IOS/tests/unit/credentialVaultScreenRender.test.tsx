import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import { CredentialVault, type VaultCredential, type VaultStore } from '@core/data/credentialVault';
import { VaultEditorSheet, VaultRow, type VaultSourceOption } from '@ui/pages/CredentialVaultScreen';

/**
 * `ui/CredentialVaultScreen.kt` 的**组件渲染**门禁（纯逻辑见 `credentialVaultScreen.test.ts`）。
 *
 * 只钉两件最容易写错、且错了界面"看起来正常"的事：
 *   ① `VaultRow` 的密码默认是掩码，点眼睛才显示 —— 写反了等于明文常驻屏幕；
 *   ② `VaultEditorSheet` 的保存按钮在字段不全时是 `disabled` —— 写漏了会提交空账号。
 */

const ENTRY: VaultCredential = {
  sourceId: 'zlibrary',
  sourceName: 'Z-Library',
  username: 'reader@example.com',
  password: 'secret-pw',
  updatedAt: 1,
};

const SOURCES: VaultSourceOption[] = [
  { id: 'zlibrary', name: 'Z-Library', requiresLogin: true },
  { id: 'picacg', name: 'Picacg', requiresLogin: true },
];

/** 组件需要 `CredentialVault` 实例；这里给一个不会被调用的最小实现。 */
function stubVault(): CredentialVault {
  const store: VaultStore = {
    async get() { return null; },
    async set() {},
    async remove() {},
  };
  return new CredentialVault(store, () => 1);
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => { root.unmount(); });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  host.remove();
});

function render(element: ReactElement): HTMLElement {
  act(() => { root.render(element); });
  return host;
}

describe('VaultRow', () => {
  it('默认显示掩码，不显示明文密码', () => {
    const container = render(<VaultRow entry={ENTRY} onEdit={() => {}} onDelete={() => {}} onCopy={() => {}} />);
    expect(container.textContent).toContain('••••••••');
    expect(container.textContent).not.toContain('secret-pw');
  });

  it('点眼睛后显示明文，再点回到掩码', () => {
    const container = render(<VaultRow entry={ENTRY} onEdit={() => {}} onDelete={() => {}} onCopy={() => {}} />);
    const toggle = container.querySelector('button[aria-label]');
    expect(toggle).not.toBeNull();
    act(() => { (toggle as HTMLButtonElement).click(); });
    expect(container.textContent).toContain('secret-pw');
    act(() => { (container.querySelector('button[aria-label]') as HTMLButtonElement).click(); });
    expect(container.textContent).toContain('••••••••');
  });

  it('sourceName 为空时回退显示 sourceId（Kotlin L207 `ifBlank`）', () => {
    const container = render(
      <VaultRow entry={{ ...ENTRY, sourceName: '  ' }} onEdit={() => {}} onDelete={() => {}} onCopy={() => {}} />,
    );
    expect(container.textContent).toContain('zlibrary');
  });

  it('复制账号 / 复制密码分别把对应文本交给注入的剪贴板', () => {
    const copied: string[] = [];
    const container = render(
      <VaultRow entry={ENTRY} onEdit={() => {}} onDelete={() => {}} onCopy={(_label, text) => copied.push(text)} />,
    );
    const buttons = container.querySelectorAll('button');
    // 顺序：眼睛、复制账号、复制密码、编辑、删除
    act(() => { (buttons[1] as HTMLButtonElement).click(); });
    act(() => { (buttons[2] as HTMLButtonElement).click(); });
    expect(copied).toEqual(['reader@example.com', 'secret-pw']);
  });
});

describe('VaultEditorSheet', () => {
  const base = { sources: SOURCES, onDismiss: () => {}, onSave: () => {} };

  it('三个字段初始为空时保存按钮 disabled（Kotlin L250）', () => {
    const container = render(<VaultEditorSheet {...base} initial={null} />);
    const save = [...container.querySelectorAll('button')].find((b) => b.textContent === '保存');
    expect(save).toBeDefined();
    expect((save as HTMLButtonElement).disabled).toBe(true);
  });

  it('编辑已有账号时字段预填、保存可用，且**不显示选源**（源不可换）', () => {
    const container = render(<VaultEditorSheet {...base} initial={ENTRY} />);
    const inputs = container.querySelectorAll('input');
    expect((inputs[0] as HTMLInputElement).value).toBe('reader@example.com');
    expect((inputs[1] as HTMLInputElement).value).toBe('secret-pw');
    expect(container.querySelector('select')).toBeNull();
    const save = [...container.querySelectorAll('button')].find((b) => b.textContent === '保存');
    expect((save as HTMLButtonElement).disabled).toBe(false);
  });

  it('新增时显示选源下拉，且默认选中第一个（Kotlin L245）', () => {
    const container = render(<VaultEditorSheet {...base} initial={null} />);
    const select = container.querySelector('select') as HTMLSelectElement | null;
    expect(select).not.toBeNull();
    expect(select?.value).toBe('zlibrary');
    expect(select?.options).toHaveLength(SOURCES.length);
  });

  it('给了 onDelete 才渲染删除按钮（编辑态才有）', () => {
    const withDelete = render(<VaultEditorSheet {...base} initial={ENTRY} onDelete={() => {}} />);
    expect([...withDelete.querySelectorAll('button')].some((b) => b.textContent === '删除')).toBe(true);
    act(() => { root.unmount(); });
    root = createRoot(host);
    const noDelete = render(<VaultEditorSheet {...base} initial={ENTRY} />);
    expect([...noDelete.querySelectorAll('button')].some((b) => b.textContent === '删除')).toBe(false);
  });
});

describe('CredentialVault 实例只需满足页面契约', () => {
  it('stubVault 提供 list/save/delete 三个方法（页面实际调用的就是这三个）', () => {
    const vault = stubVault();
    expect(typeof vault.list).toBe('function');
    expect(typeof vault.save).toBe('function');
    expect(typeof vault.delete).toBe('function');
  });
});

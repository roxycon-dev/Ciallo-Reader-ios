// @vitest-environment jsdom
/**
 * privacyDialogStates.test.tsx — B/D 项：密码对话框的**渲染**状态与错误分类。
 *
 * 权威（`tests/reference/android/.../ui/privacy/PrivacyWindows.kt`）：
 *   L184-189 `val status = when { error != null -> error; !busy -> "";
 *              stage == CONFIRM -> "正在保存…"; else -> "正在验证…" }`
 *   L177 关闭键 `enabled = !busy`
 *   L201 退格键 `enabled = !busy && entered.isNotEmpty()`
 *   L207 数字键 `enabled = !busy && entered.length < 6`
 *   L97-108 `pinResult { onPinSet(…) }`：异常 → false → `reset("密码保存失败，请重试")`
 *   L117-119 `!pinResult { onPinVerified(pin) }` → `reset("密码错误，请重试")`
 *   L195 `onAccepted`（只在成功路径跑）
 *
 * 这些之前**没有一条**被 DOM 级断言覆盖：`privacy-flow.spec.ts` 是 e2e（不进门禁），
 * `privacyWindows.test.ts` 只测纯常量。所以「密码框里冒出安全存储原始异常」
 * 与「没有任何忙态文案」两个缺陷都逃过了。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  PIN_CLOSE_CONTENT_DESCRIPTION,
  PIN_ERROR_SAVE_FAILED,
  PIN_STATUS_SAVING,
  PIN_STATUS_VERIFYING,
  PIN_SUBTITLE,
  PrivacyPinOverlay,
} from '@ui/components/privacy/PrivacyWindows';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  flags.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  document.body.innerHTML = '';
  flags.IS_REACT_ACT_ENVIRONMENT = false;
});

/** 按键（真实 DOM 点击，与 Kotlin 的 `PinKey(onClick)` 等价）。 */
async function press(digit: string): Promise<void> {
  const button = [...host.querySelectorAll('button')].find(
    (candidate) => (candidate.textContent ?? '').trim() === digit && !candidate.disabled,
  );
  expect(button, `找不到可用键位 ${digit}`).toBeDefined();
  await act(async () => {
    (button as HTMLButtonElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

async function type(pin: string): Promise<void> {
  for (const digit of pin) await press(digit);
}

function statusText(): string {
  return host.querySelector('.privacy-windows-pin-error-slot')?.textContent ?? '';
}

function keyButtons(): HTMLButtonElement[] {
  return [...host.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => button.className.includes('privacy-windows-pin-key'),
  );
}

interface RenderOptions {
  mode?: 'SETUP' | 'CONFIRM' | 'VERIFY' | 'CHANGE_OLD' | 'CHANGE_NEW';
  onPinSet?: (pin: string) => Promise<void> | void;
  onPinVerified?: (pin: string) => Promise<boolean> | boolean;
  onAccepted?: () => void;
  onDismiss?: () => void;
}

async function render(options: RenderOptions = {}): Promise<void> {
  await act(async () => {
    root.render(
      <PrivacyPinOverlay
        mode={options.mode ?? 'VERIFY'}
        onPinSet={options.onPinSet ?? (() => undefined)}
        onPinVerified={options.onPinVerified ?? (() => false)}
        onDismiss={options.onDismiss ?? (() => undefined)}
        {...(options.onAccepted ? { onAccepted: options.onAccepted } : {})}
      />,
    );
  });
}

describe('PrivacyWindows.kt L174：副标题不分模式（所有 PinEntryMode 同一句）', () => {
  it.each(['SETUP', 'CONFIRM', 'VERIFY', 'CHANGE_OLD', 'CHANGE_NEW'] as const)(
    '%s 模式显示「6 位数字密码」',
    async (mode) => {
      await render({ mode });
      expect(host.querySelector('.privacy-windows-pin-subtitle')?.textContent).toBe(PIN_SUBTITLE);
      // 反证：不存在分模式的那句「6 位数字 · 开启后受保护分类需要密码查看」
      expect(host.textContent).not.toContain('开启后受保护分类需要密码查看');
    },
  );
});

describe('PrivacyWindows.kt L177：关闭键（此前完全缺失）', () => {
  it('渲染出「关闭面板」按钮，点击走 onDismiss', async () => {
    const onDismiss = vi.fn();
    await render({ onDismiss });
    const close = host.querySelector<HTMLButtonElement>(`button[aria-label="${PIN_CLOSE_CONTENT_DESCRIPTION}"]`);
    expect(close, 'PIN 对话框必须有「关闭面板」按钮（Kotlin L177）').not.toBeNull();
    await act(async () => {
      close?.click();
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('PrivacyWindows.kt L184-189：状态行的四段 when', () => {
  it('空闲 → 空串；输满待提交的几百毫秒里显示「正在验证…」', async () => {
    let release: ((ok: boolean) => void) | null = null;
    const pending = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    await render({ onPinVerified: () => pending });
    expect(statusText()).toBe('');
    await type('123456');
    // PBKDF2 还没回来 —— Kotlin 的 busy=true、stage=VERIFY → 「正在验证…」
    expect(statusText()).toBe(PIN_STATUS_VERIFYING);
    await act(async () => {
      release?.(false);
      await pending;
    });
  });

  it('SETUP → CONFIRM 提交时显示「正在保存…」（不是「正在验证…」）', async () => {
    let release: (() => void) | null = null;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await render({ mode: 'SETUP', onPinSet: () => pending });
    // SETUP 第一次输入只进 CONFIRM，不提交（Kotlin L215-219）
    await type('123456');
    expect(statusText()).toBe('');
    expect(host.querySelector('.privacy-windows-pin-title')?.textContent).toBe('再次输入以确认');
    // 确认一致 → onPinSet 挂起 → busy && stage===CONFIRM
    await type('123456');
    expect(statusText()).toBe(PIN_STATUS_SAVING);
    await act(async () => {
      release?.();
      await pending;
    });
  });

  it('错误文案优先于忙态文案（`error != null` 是第一支）', async () => {
    await render({ onPinVerified: () => false });
    await type('000000');
    expect(statusText()).toBe('密码错误，请重试');
    expect(statusText()).not.toBe(PIN_STATUS_VERIFYING);
  });
});

describe('PrivacyWindows.kt L97-108 / L117-119：两类失败不许串台', () => {
  it('onPinSet 抛异常 → 「密码保存失败，请重试」，原始 message 不上屏', async () => {
    const raw = 'Keychain unavailable: errSecInteractionNotAllowed';
    await render({
      mode: 'SETUP',
      onPinSet: () => Promise.reject(new Error(raw)),
    });
    await type('123456');
    await type('123456');
    expect(statusText()).toBe(PIN_ERROR_SAVE_FAILED);
    // 关键回归点：以前这里直接把 `error.message` 糊进密码框
    expect(host.textContent).not.toContain('Keychain unavailable');
    expect(host.textContent).not.toContain('安全存储暂时不可用');
  });

  it('onPinSet 返回 false（宿主自己折成 false 的路径）→ 同一句文案', async () => {
    await render({
      mode: 'SETUP',
      // `SettingsPage.tsx:2474` 就是这么做的：抛错让上面折成 false。
      onPinSet: () => Promise.reject(new Error('密码设置失败，请重新验证原密码')),
    });
    await type('123456');
    await type('123456');
    expect(statusText()).toBe(PIN_ERROR_SAVE_FAILED);
    expect(host.textContent).not.toContain('密码设置失败，请重新验证原密码');
  });

  it('保存失败后退回 SETUP（首次）/ CHANGE_NEW（改密）并清空输入', async () => {
    await render({ mode: 'SETUP', onPinSet: () => Promise.reject(new Error('io')) });
    await type('123456');
    await type('123456');
    expect(host.querySelector('.privacy-windows-pin-title')?.textContent).toBe('设置隐私密码');
    expect(host.querySelectorAll('.privacy-windows-pin-dots__dot[style*="rgb(220, 38, 38)"]').length)
      .toBeGreaterThan(0);
  });

  it('onPinVerified 抛异常与返回 false 是**同一类**（都吃「密码错误，请重试」）', async () => {
    await render({ onPinVerified: () => Promise.reject(new Error('Keychain locked')) });
    await type('123456');
    // 等一拍让 catch 落地
    await act(async () => {
      await Promise.resolve();
    });
    expect(statusText()).toBe('密码错误，请重试');
    expect(host.textContent).not.toContain('Keychain locked');
  });
});

describe('PrivacyWindows.kt L201 / L207：忙态与长度同时关门（不是只看 locked）', () => {
  it('busy 期间 6 个数字键与退格键全部禁用；失败后恢复', async () => {
    let release: ((ok: boolean) => void) | null = null;
    const pending = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    await render({ onPinVerified: () => pending });
    await type('123456');
    // busy=true → 全部键位（含退格）都禁用：Kotlin `!busy && …`
    for (const button of keyButtons()) {
      expect(button.disabled, `键位 ${button.textContent} 在 busy 期间必须禁用`).toBe(true);
    }
    await act(async () => {
      release?.(false);
      await pending;
    });
    // 失败后 entered 被清空、busy=false → 数字键恢复
    expect(keyButtons().some((button) => !button.disabled)).toBe(true);
  });

  it('空输入时退格键禁用（`!busy && entered.isNotEmpty()`）', async () => {
    await render();
    const backspace = host.querySelector<HTMLButtonElement>(
      `button[aria-label="删除"]`,
    );
    expect(backspace, '退格键必须存在').not.toBeNull();
    expect(backspace?.disabled).toBe(true);
    await press('1');
    expect(
      host.querySelector<HTMLButtonElement>('button[aria-label="删除"]')?.disabled,
    ).toBe(false);
  });
});

describe('PrivacyWindows.kt L195：成功路径跑 onAccepted，取消不跑', () => {
  it('SETUP 保存成功 → onAccepted + onDismiss（Kotlin L101-105 `accepted()`）', async () => {
    const onAccepted = vi.fn();
    const onDismiss = vi.fn();
    const saved: string[] = [];
    await render({
      mode: 'SETUP',
      onPinSet: (pin) => {
        saved.push(pin);
      },
      onAccepted,
      onDismiss,
    });
    await type('123456');
    await type('123456');
    await act(async () => {
      await Promise.resolve();
    });
    expect(saved).toEqual(['123456']);
    expect(onAccepted, '保存成功必须通知宿主（Kotlin accepted()）').toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('保存失败 → 不跑 onAccepted（停在 SETUP 等重试）', async () => {
    const onAccepted = vi.fn();
    const onDismiss = vi.fn();
    await render({
      mode: 'SETUP',
      onPinSet: () => Promise.reject(new Error('io')),
      onAccepted,
      onDismiss,
    });
    await type('123456');
    await type('123456');
    expect(onAccepted).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(statusText()).toBe(PIN_ERROR_SAVE_FAILED);
  });

  it('验证通过 → onAccepted + onDismiss，且不重复提交同一位 PIN', async () => {
    const onAccepted = vi.fn();
    const onDismiss = vi.fn();
    const verified: string[] = [];
    await render({
      onPinVerified: (pin) => {
        verified.push(pin);
        return true;
      },
      onAccepted,
      onDismiss,
    });
    await type('123456');
    await act(async () => {
      await Promise.resolve();
    });
    expect(verified).toEqual(['123456']);
    expect(onAccepted).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('验证失败 → 既不 accepted 也不 dismiss', async () => {
    const onAccepted = vi.fn();
    const onDismiss = vi.fn();
    await render({ onPinVerified: () => false, onAccepted, onDismiss });
    await type('000000');
    expect(onAccepted).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(statusText()).toBe('密码错误，请重试');
  });
});

describe('PrivacyWindows.kt L333：错误时圆点变 error 色并抖动', () => {
  it('错误态 6 个圆点全部是 error 色', async () => {
    await render({ onPinVerified: () => false });
    await type('000000');
    const dots = [...host.querySelectorAll<HTMLElement>('.privacy-windows-pin-dots__dot')];
    expect(dots).toHaveLength(6);
    for (const dot of dots) {
      expect(dot.style.background).toContain('rgb(220, 38, 38)');
    }
  });
});

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { SourceDialogs, showSourceInput } from '@ui/sourceDialogs';

const flags = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }, previous = flags.IS_REACT_ACT_ENVIRONMENT;
afterEach(() => { if (previous === undefined) delete flags.IS_REACT_ACT_ENVIRONMENT; else flags.IS_REACT_ACT_ENVIRONMENT = previous; });
describe('source input lifetime', () => {
  it('removes only a cancelled Worker prompt and keeps another source prompt usable', async () => {
    flags.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host); const root = createRoot(host), controller = new AbortController();
    let first!: Promise<string>, second!: Promise<string>;
    try {
      await act(async () => { root.render(<SourceDialogs />); first = showSourceInput('第一书源', null); second = showSourceInput('已取消书源', null, controller.signal); });
      const input = host.querySelector('input');
      expect(document.activeElement).toBe(input);
      const rejected = expect(second).rejects.toMatchObject({ name: 'AbortError' }); await act(async () => controller.abort()); await rejected;
      expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('第一书源');
      expect(document.activeElement).toBe(input);
      await act(async () => host.querySelector<HTMLButtonElement>('button[type="button"]')!.click()); expect(await first).toBe(''); expect(host.querySelector('[role="dialog"]')).toBeNull();
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
  it('never queues an already cancelled request', async () => {
    const controller = new AbortController(); controller.abort(); await expect(showSourceInput('取消', null, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('focuses a newly mounted prompt once and never steals focus back after the user leaves', async () => {
    flags.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div'); document.body.append(host);
    const outside = document.createElement('button'); document.body.append(outside);
    const root = createRoot(host), controller = new AbortController();
    let first!: Promise<string>, second!: Promise<string>;
    try {
      await act(async () => { root.render(<SourceDialogs />); first = showSourceInput('第一书源', null, controller.signal); });
      const firstInput = host.querySelector('input')!;
      expect(document.activeElement).toBe(firstInput);

      // 用户主动移走焦点后，同一请求内的输入重渲染不得抢回焦点。
      outside.focus();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(firstInput, '验证码');
        firstInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(firstInput.value).toBe('验证码');
      expect(document.activeElement).toBe(outside);

      // 活动请求被取消 → 下一请求真实挂载，焦点跟随新对话框（替换是合法的）。
      const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
      await act(async () => { controller.abort(); second = showSourceInput('第二书源', null); });
      await rejected;
      const secondInput = host.querySelector('input')!;
      expect(secondInput).not.toBe(firstInput);
      expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('第二书源');
      expect(document.activeElement).toBe(secondInput);
      await act(async () => host.querySelector<HTMLButtonElement>('button[type="button"]')!.click());
      expect(await second).toBe('');
      expect(document.activeElement).not.toBe(secondInput);
    } finally { await act(async () => root.unmount()); host.remove(); outside.remove(); }
  });
});

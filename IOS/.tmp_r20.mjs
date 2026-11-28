import { readFileSync, writeFileSync } from 'node:fs';
const f = 'tests/unit/deviceTransferPage.test.tsx';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const beforeStart = s.indexOf('    /*' + eol + '     * `WenkuTextMotion.kt:105 TEXT_FOLD_MS = 780`');
if (beforeStart === -1) throw new Error('wait block start missing');
const beforeEnd = s.indexOf("    expect(host.querySelector('[role=\"status\"]')?.textContent).toBe('正在结束当前操作');");
if (beforeEnd === -1) throw new Error('assert missing');

const replacement = [
  '    /*',
  '     * `WenkuTextMotion.kt:105 TEXT_FOLD_MS = 780` —— 折变期间每个字符是独立 `<span>`，',
  '     * 时钟由 `requestAnimationFrame` 按 `performance.now()` 推进（`useLinearClock`）。',
  '     *',
  '     * 这里**轮询到终值**而不是「等一个固定时长」：折变的 `restartKey` 只要变化',
  '     * （`fold.token` 递增）时钟就会从 0 重来，固定等待在慢环境里会读到中间态',
  '     * （实测过一次：读到「迁在结束操」——7 个字符位里旧字还没翻完）。',
  '     */',
  '    const statusText = (): string => host.querySelector(\'[role="status"]\')?.textContent ?? \'\';',
  '    for (let waited = 0; waited < 3000; waited += 100) {',
  '      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });',
  "      if (statusText() === '正在结束当前操作') break;",
  '    }',
  "    expect(statusText()).toBe('正在结束当前操作');",
].join(eol);

s = s.slice(0, beforeStart) + replacement + s.slice(beforeEnd + "    expect(host.querySelector('[role=\"status\"]')?.textContent).toBe('正在结束当前操作');".length);
writeFileSync(f, s, 'utf8');
console.log('patched');

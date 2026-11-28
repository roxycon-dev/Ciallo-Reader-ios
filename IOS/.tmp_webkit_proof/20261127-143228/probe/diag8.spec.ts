import { expect, test } from '@playwright/test';

/**
 * Minimal, app-independent WebKit experiment: does a `position: fixed` element with
 * `z-index: auto` establish a stacking context that traps high-z descendants?
 */
test('fixed z-auto stacking context in webkit', async ({ page }) => {
  await page.setContent(`<!doctype html><html><body style="margin:0">
    <div id="outer" style="position:absolute;z-index:400;left:0;top:0;width:200px;height:200px;background:blue"></div>
    <div id="host" style="position:fixed;inset:0;z-index:auto"></div>
    <div id="host2" style="position:fixed;inset:0;z-index:auto;overflow:auto"></div>
    <div id="host3" style="position:absolute;inset:0;z-index:auto"></div>
  </body></html>`);

  const probe = async (hostId: string, innerZ: number) =>
    page.evaluate(([id, z]) => {
      const host = document.getElementById(id as string);
      if (host === null) return 'missing';
      const inner = document.createElement('div');
      inner.id = 'inner';
      inner.style.cssText = `position:fixed;left:0;top:0;width:100px;height:100px;background:red;z-index:${String(z)};pointer-events:none`;
      host.appendChild(inner);
      const hit = document.elementFromPoint(50, 50);
      const result = hit === inner ? 'inner-wins' : 'outer-wins';
      inner.remove();
      return result;
    }, [hostId, innerZ] as const);

  const results = {
    fixedHostZAuto_inner500: await probe('host', 500),
    fixedHostZAuto_inner9999: await probe('host', 9999),
    fixedOverflowHost_inner500: await probe('host2', 500),
    absoluteHost_inner500: await probe('host3', 500),
  };
  console.log('WEBKIT-FIXED=' + JSON.stringify(results, null, 2));
  expect(results.fixedHostZAuto_inner500).toBe('outer-wins');
});

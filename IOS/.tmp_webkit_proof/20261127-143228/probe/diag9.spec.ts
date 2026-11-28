import { expect, test } from '@playwright/test';

/**
 * Minimal WebKit experiment, corrected: markers must NOT be pointer-events:none
 * (elementFromPoint skips such elements).
 */
test('fixed z-auto stacking context in webkit (corrected)', async ({ page }) => {
  await page.setContent(`<!doctype html><html><body style="margin:0">
    <div id="outer" style="position:absolute;z-index:400;left:0;top:0;width:200px;height:200px;background:blue"></div>
    <div id="fixedHost" style="position:fixed;inset:0;z-index:auto"></div>
    <div id="absHost" style="position:absolute;inset:0;z-index:auto"></div>
  </body></html>`);

  const probe = async (hostId: string, innerZ: number) =>
    page.evaluate(([id, z]) => {
      const host = document.getElementById(id as string);
      if (host === null) return 'missing';
      const inner = document.createElement('div');
      inner.id = 'inner';
      inner.style.cssText = `position:fixed;left:0;top:0;width:100px;height:100px;background:red;z-index:${String(z)}`;
      host.appendChild(inner);
      const hit = document.elementFromPoint(50, 50);
      const result = hit === inner ? 'inner-wins' : `outer-wins(${String(hit?.id ?? '?')})`;
      inner.remove();
      return result;
    }, [hostId, innerZ] as const);

  const results = {
    fixedHost_inner500: await probe('fixedHost', 500),
    fixedHost_inner9999: await probe('fixedHost', 9999),
    absHost_inner500: await probe('absHost', 500),
    absHost_inner9999: await probe('absHost', 9999),
  };
  console.log('WEBKIT-FIXED2=' + JSON.stringify(results, null, 2));
  expect(results.absHost_inner500).toBe('inner-wins');
});

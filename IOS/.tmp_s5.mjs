import { readFileSync, writeFileSync } from 'node:fs';
const f = 'scripts/capture-all.mjs';
let s = readFileSync(f, 'utf8');
const eol = s.includes('\r\n') ? '\r\n' : '\n';

const before = [
  '  /* 核实真的落库（`count` 只说明装了几个 File）。 */',
  '  const books = await page.evaluate(async () => {',
  "    const mod = await import('/src/ui/state/appStore.ts');",
  '    const store = mod.useAppStore;',
  "    if (!store.getState().libraryReady) await store.getState().loadLibrary();",
  '    return (store.getState().books ?? []).map((b) => b.title);',
  '  });',
  "  return { imported: books.length, titles: books, reason: books.length === 0 ? '导入后书库仍为空' : undefined };",
].join(eol);
if (!s.includes(before)) throw new Error('verify anchor missing');

/**
 * ⚠️ 不能用 `import('/src/ui/state/appStore.ts')` 核实落库。
 *
 * Vite dev 下模块图按 URL 缓存，`import()` 的**求值时机**与页面自己的实例可能不同
 * （实测：DOM 里已经有「正在阅读」卡片与「默认 10」计数，而 `import()` 拿到的
 * `books` 仍是 `[]`）。核实必须看**页面本身**呈现了什么。
 *
 * 判据：空态容器 `.hp-empty` 消失 且 出现书架卡片 / 「我的书架」区块。
 * 这两个都是**用户可见**的事实，比读内部 store 更接近验收口径。
 */
const after = [
  '  /*',
  '   * 核实真的落库 —— 用 **DOM**，不用 `import()` 读 store。',
  '   *',
  '   * 原因：Vite dev 下 `import(\'/src/ui/state/appStore.ts\')` 的求值实例与页面自身',
  '   * 的那个可能不同（实测 DOM 里已有「正在阅读」卡片与「默认 10」计数，',
  '   * 而 `import()` 拿到的 `books` 仍是 `[]`）。核实要看**用户可见**的事实。',
  '   */',
  '  const visible = await page.evaluate(() => {',
  "    const empty = document.querySelector('.hp-empty');",
  "    const shelfCards = document.querySelectorAll('.hp-book-card').length;",
  "    const section = document.querySelector('.home-shelf, .home-collection');",
  '    return {',
  '      emptyState: empty !== null,',
  '      shelfCards,',
  '      hasCollection: section !== null,',
  '    };',
  '  });',
  '  const landed = !visible.emptyState && (visible.shelfCards > 0 || visible.hasCollection);',
  '  return {',
  '    imported: landed ? injected.count : 0,',
  '    visible,',
  "    reason: landed ? undefined : '导入后页面仍是空态',",
  '  };',
].join(eol);
s = s.replace(before, after);

// 去掉 titles 引用
s = s.replace(/const s = r\.seeded \?\? \{\};\n/g, '');
writeFileSync(f, s, 'utf8');
console.log('verify via DOM');

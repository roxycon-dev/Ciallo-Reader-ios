/**
 * `fix-dark-tabbar.mjs` —— 把 home.css 里**深色档 Dock** 的旧样式改成 Kotlin 值。
 *
 * 旧值（1.6.0 时代）：
 *   `[data-theme='dark'] .glass-tabbar` 用主色渐变 + `--color-surface` 78%，
 *   指示器用 `--wenku-panel`（实心面板色）。
 *
 * Kotlin 1.6.6（`AppBottomTabBar.kt`）：
 *   :313-315  `onDrawSurface = if (isDark) colors.panel.copy(alpha = 0.78f) else …0.70f`
 *             —— **只有 panel 的 alpha 变化，没有任何主色**
 *   :320      `onDrawFront = colors.ink.copy(alpha = 0.12f)` 描边
 *   :349      指示块 `ink.copy(alpha = .07f + .045f * pressure)`
 *   :452-472  `ink = colors.ink`（暗色 = InkDark #F2F2F2）
 *   :506-516  徽标 `colorScheme.error` 底 + Color.White 字
 *
 * 用法：node scripts/fix-dark-tabbar.mjs [--write]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = path.join(root, 'src', 'styles', 'home.css');
const WRITE = process.argv.includes('--write');

let text = fs.readFileSync(file, 'utf8');
const before = text;

/* ── 1. 主块的深色 .glass-tabbar（1209-1224） ── */
text = text.replace(
  `[data-theme='dark'] .glass-tabbar {
  color: #ffffff;
  background:
    linear-gradient(
      180deg,
      rgba(255, 255, 255, 0.12) 0%,
      color-mix(in srgb, var(--color-primary, #059669) 28%, transparent) 22%,
      color-mix(in srgb, var(--color-primary, #059669) 22%, transparent) 62%,
      rgba(0, 0, 0, 0.22) 100%
    ),
    color-mix(in srgb, var(--color-surface, #ffffff) 78%, transparent);
  box-shadow:
    0 12px 32px color-mix(in srgb, var(--color-primary, #059669) 24%, transparent),
    0 4px 12px rgba(0, 0, 0, 0.45),
    0 2px 6px rgba(0, 0, 0, 0.5);
}`,
  `[data-theme='dark'] .glass-tabbar {
  /* Kotlin: AppBottomTabBar.kt:313-315 暗色分支 colors.panel.copy(alpha = 0.78f) ——
     **只有 panel 的 alpha 变**，没有任何主色渐变（旧版这里的 primary 28%/22% 是凭空造的）。 */
  color: var(--wenku-ink);
  background: color-mix(in srgb, var(--wenku-panel) 78%, transparent);
  /* :320 onDrawFront ink@.12 描边 */
  border-color: color-mix(in srgb, var(--wenku-ink) 12%, transparent);
  /* :517-518 consistentShadow（暗色下同一组黑投影） */
  box-shadow:
    0 8px 24px rgba(0, 0, 0, 0.08),
    0 4px 8px rgba(0, 0, 0, 0.12);
}`,
);

/* ── 2. 深色选中/未选中字色 ── */
text = text.replace(
  `[data-theme='dark'] .app-tabbar-item--selected {
  color: #ffffff;
}`,
  `[data-theme='dark'] .app-tabbar-item--selected {
  /* Kotlin: AppBottomTabBar.kt:452-472 \`ink = colors.ink\` → InkDark(#F2F2F2) */
  color: var(--wenku-ink);
}`,
);

text = text.replace(
  `[data-theme='dark'] .app-tabbar-item--unselected {
  color: rgba(255, 255, 255, 0.48);
}`,
  `[data-theme='dark'] .app-tabbar-item--unselected {
  /* Kotlin 1.6.6 无 TAB_UNSELECTED_ALPHA：未选中用 inkSecondary（WenkuTokens.kt:45 #B7B7B7） */
  color: var(--wenku-ink-secondary);
}`,
);

/* ── 3. 深色指示块：旧值 panel（实心）→ ink@.07 ── */
text = text.replace(
  `[data-theme='dark'] .app-tabbar-indicator {
  background: var(--wenku-panel);   /* Kotlin: WenkuTokens.kt:33 PanelLight / :39 PanelDark */
}`,
  `[data-theme='dark'] .app-tabbar-indicator {
  /* Kotlin: AppBottomTabBar.kt:349 \`color = colors.ink.copy(alpha = .07f + .045f * pressure)\`
     —— 指示块是 ink 的 7% 档，不是实心 panel。 */
  background: color-mix(in srgb, var(--wenku-ink) 7%, transparent);
}`,
);

/* ── 4. 尾部的第二组重复深色 Dock（1341-1347）—— 与上面冲突，删掉 ── */
text = text.replace(
  `  [data-theme='dark'] .glass-tabbar {
    background: linear-gradient( 180deg, color-mix(in srgb, var(--wenku-ink) 12%, transparent) 0%, rgba(5, 150, 105, 28%) 22%, rgba(5, 150, 105, 22%) 62%, rgba(0, 0, 0, 0.22) 100% ), rgba(34, 36, 40, 78%)     /* Kotlin: WenkuTokens.kt:44 InkDark(#F2F2F2) 的 alpha 档 */
    box-shadow: 0 12px 32px rgba(5, 150, 105, 24%), 0 4px 12px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.5)
  }
  [data-theme='dark'] .app-tabbar-badge {
    border-color: rgba(34, 36, 40, 78%)
  }
`,
  `  /* 本文件顶部的 \`[data-theme='dark'] .glass-tabbar\` 已是 Kotlin 值；
     这一组旧的重复定义（主色渐变 28%/22%）已删除，避免后者覆盖前者。 */
`,
);

const changed = text !== before;
console.log(changed ? 'OK   已改动' : 'MISS 未匹配到目标片段');
if (WRITE && changed) {
  fs.writeFileSync(file, text, 'utf8');
  console.log('OK   已落盘');
}
if (!WRITE) console.log('（未加 --write，未落盘）');

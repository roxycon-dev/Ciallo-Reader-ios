# -*- coding: utf-8 -*-
"""
向 `docs/PARITY_EXCEPTIONS.md` 追加 E221（2026-11-24 UI 逐屏对齐轮）。

E221 记录的是**验收口径修订**与**本轮实际完成/未完成**，不是又一个「已闭环」。
按任务要求：允许 MISSING 不为 0，但不许为了数字删规则。
"""
import io
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOC = os.path.join(ROOT, "docs", "PARITY_EXCEPTIONS.md")

ROW = (
    "| E221 | **验收口径修订 + UI 逐屏对齐（2026-11-24）** —— 推翻上一轮「全绿」的三条依据 "
    "| Kotlin: `ui/theme/Theme.kt:78-116`（`lightColorScheme` / `darkColorScheme` 的底色与墨色）、"
    "`:28-34`（`legibleThemeInk`）；`ui/wenku/WenkuTokens.kt:31-95`、`:240-266`（`wenkuColors()`）；"
    "`ui/components/StarstarryNightBackground.kt` 实为 `ui/components/StarryNightBackground.kt:50-60`（主色径向光晕）；"
    "`ui/components/AppBottomTabBar.kt:196/198/204/309/313-315/320/339-352/468-472/527-536/506-516`（Dock 几何）；"
    "`ui/components/GlassCard.kt:265/283-295/303/517-518/897/919-934/932-954`（tint 基底、棱镜与倒角）；"
    "`ui/wenku/WenkuGlass.kt:153-158`（`surfaceTint` 四档）；"
    "`ui/SettingsTabScreen.kt:309-430/952-960/973-975`（分节顺序与缺失节） "
    "| **① 主题色（真修）**：`src/core/wenku/themeCssVars.ts` 新建，把 `tokens.ts` 投影成六个 `--wenku-*` CSS 变量"
    "（`WENKU_CSS_LIGHT` / `WENKU_CSS_DARK` + `argbToCssHex` / `legibleThemeInk` / `lerpArgb` / `themeTextContrast`），"
    "`theme.css` 的 `:root` 与 `[data-theme='dark']` 全部改由它驱动；`--color-light-bg` / `--color-surface` / "
    "`--color-on-light` / `--color-medium-gray` 从「白底冷灰」改为指向 `--wenku-paper/panel/ink/ink-secondary`。"
    "**② 硬编码白（真修）**：`scripts/whitemod.mjs`（315 处语义改写）+ `inkmod.mjs`（541 行旧墨色）+ "
    "`whitezero.mjs`（补 Kotlin 出处）+ `darkwhitemod.mjs`（深色光学层 9 处），"
    "`scripts/audit-color-mix.mjs --strict` 结果：**102 处全部登记、0 处未登记**，六色与 `tokens.ts` 逐值一致。"
    "**③ Tab 栏（真修）**：删除 `theme.css` 里 91 行旧 Dock 重复定义（构建产物里它排在 `home.css` 之后、"
    "把 Kotlin 值全覆盖），按 `AppBottomTabBar.kt` 重写 `home.css` 的 Dock —— 圆角 999px→**28px**、"
    "高度 68/52→**56/52**、模糊 8→**16px**、表面薄荷绿渐变→**`panel@.70/.78`**、"
    "指示器「top2/高3/宽40% 黑线」→**整高胶囊（`ink@.07`，宽 ≤52dp，圆角=h/2）**、图标 22→**21**、"
    "标签 10px/无字重→**9px/12px 行高/选中 700**、徽标 18→**13px**。"
    "**④ 玻璃卡色彩链路（真修，三层）**：(a) 补 `--wenku-halo` + `.app-shell::before` 复现 `StarryNightBackground` 的"
    "主色光晕（亮 `alpha=.05`）；(b) `GlassCard.tsx` 的 `tintBase` 从写死 `'#FFFFFF'` 改为读 `--wenku-panel`"
    "（`Theme.kt:83` PanelLight），此前 `lerp(white, primary, .08)` 让卡片发青；(c) `prismBorderCss` 补 "
    "`PRISM_EDGE_COVERAGE = 0.1` 的纸底混合（实测反解 1.3dp 细线的抗锯齿摊薄），并修掉「`color-mix()` 字符串"
    "塞进 `withAlpha()` 导致整圈退化成 `rgba(24,25,28,.4)`」的 bug；`bevelCss` 从 `mask-composite` 挖环改为 "
    "`border-image`（此前被渲染成 8px 灰带）。"
    "**⑤ 设置页（真修）**：分节顺序改成 Android 的 APPEARANCE→书库与发现→开屏海报→软件背景；"
    "补「数据管理」节（`SettingsTabScreen.kt:952-960`，接 `deviceTransfer`）与「关于」节标题（`:973-975`）；"
    "「发现设置」从「整节缺失」改为接已移植的 `DiscoverSettings`（共用 `getDiscoverRuntime` 的 store）。"
    "**⑥ 账目（按任务要求改口径）**：`scripts/parityLedger.mjs` 删除 S3「UPPER_SNAKE↔camel 改名即 port」；"
    "新增 `named` 状态 —— `port` 只认「同名导出 **+** `tests/` 有该符号断言」。"
    "删除 S3 后 gap 从 0 变 **26**（`SourceManagementScreen.kt` 16 个尺寸常量、`FormattedBookText.kt` 8 个正则、"
    "`ComicSceneFx.kt` 2 个颜色），逐个补同名导出后 gap 归 0。 "
    "| **平台原语差异（不是缺口）**：① 三段 StarryNight 光晕在 Web 用 `radial-gradient` 复现（Compose 用 `Canvas`"
    "+`drawCircle`，同一几何参数）；② 棱镜描边的「细线覆盖率摊薄」是 Compose 硬件层记录 + 解析抗锯齿的产物，"
    "CSS 无同形态管线，只能按实测值补偿（`PRISM_EDGE_COVERAGE`），色相与时序仍由 Kotlin 的"
    "`crystalPrismColors()` 驱动；③ 并排图须按**逻辑宽度**归一化（Android 411dp vs iOS 393pt），"
    "按像素高度缩放会制造「iOS 全都更大」的假象。 "
    "| 用户可见：全站底色从**纯白**变为**暖纸 #F4F3EF**，正文字色从冷灰 `#18191C` 改为墨色 `#161613`；"
    "Dock 从「薄荷绿玻璃 + 顶部 3px 黑线」变为「暖纸面板 + 整高胶囊」；玻璃卡边缘从青绿 `#8B9894` 变为暖灰 "
    "`#E3E5DE`（Android `#E6E8E0`，Δ3）；设置页的分节清单与顺序与 Android 一致（12/12，0 缺 0 多），"
    "并新增「数据管理」「关于」两节。实测：`scripts/pixel-diff.mjs` 的页面底 Δ4–10、Dock 面板 Δ7–9、"
    "Dock 指示块 Δ3–4；`scripts/edge-probe.mjs` 卡片顶边 Δ3。 "
    "| **本轮已完成**：`npx tsc --noEmit` 0 error、`npx eslint src tests --max-warnings=0` 0 problem、"
    "`npx vitest run` **387 文件 / 7643 例全绿**、`npx vite build` 成功；"
    "`scripts/capture-all.mjs` 7 屏截图 fatal error = 0；`docs/UI_PARITY/` 下 5 屏并排图 + `diff.md`。"
    "**未完成（不结案，如实登记）**：(a) §三 第 8–13 屏（阅读器/听书/词典/漫画/神回/尾屏）的并排图尚未生成；"
    "(b) 书阁组件缺口 `WenkuCoverSnapshots.kt`(126) / `WenkuFlightBridge.kt`(185) / `WenkuPageEntrance.kt`(43) / "
    "`WenkuTextMotion.kt`(124) / `WenkuAnchors.kt`(25) 仍无对应实现文件；"
    "(c) §四 后端（v15 回归、TtsManager 三路实测、JS `PATCH_VERSION` 49→51、zlibrary `pinned_node`、"
    "transfer 协议、mangatranslate 链路）全部未做；"
    "(d) `named` 864 条（有同名导出、`tests/` 无断言）需逐条补测试，`port` 当前为 **1244 / 2108 = 59.0%**；"
    "(e) 首页 Δ212 是**内容不同**（Android 有 8 本书、iOS 空书架），需同数据才能对拍 |"
)


def main() -> None:
    with io.open(DOC, "r", encoding="utf-8") as handle:
        text = handle.read()

    if "| E221 |" in text:
        print("SKIP E221 已存在")
        return

    if not text.endswith("\n"):
        text += "\n"
    text += "\n" + ROW + "\n"

    with io.open(DOC, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
    print("OK   已追加 E221")


if __name__ == "__main__":
    main()

# 07-settings —— 逐项差异表

> 数据由 `scripts/make-side-by-side.mjs` 从**实测像素**生成，不是手写。
> 左：`android-settings.png`（Android 1.6.7 模拟器，1080×1920）
> 右：`ios-settings.png`（WebKit / iPhone 14 Pro，1179×1980）
> 并排：`side-by-side.png`

**最大差异**：Tab 栏选中指示块（栏内 50%），Δ13（Android #eef3ee / iOS #e1f1ea）

| 取样点 | Android | iOS | Δ | Kotlin 权威 |
|---|---|---|---|---|
| 页面底（内容区空白处） | `#eef3ee` | `#e7f3ed` | 7 | `Theme.kt:82 background = WenkuTokens.kt:32 PaperLight(#F4F3EF) / :38 PaperDark(#191919)` |
| 页面底（左缘） | `#eef3ee` | `#e7f3ed` | 7 | `Theme.kt:82 background（同 page-bg）` |
| 页头标题墨色 | `#eef3ee` | `#e7f3ed` | 7 | `Theme.kt:86-87 onBackground/onSurface = WenkuTokens.kt:35 InkLight(#161613)` |
| 页头玻璃卡内部 | `#eef3ee` | `#e7f3ed` | 7 | `GlassCard.kt:265 tint = surface.copy(alpha=.82)；WenkuGlass.kt:157 panel@.72（主界面分支）` |
| Tab 栏面板（栏内 55%，未选中区） | `#eef3ee` | `#e4f2eb` | 10 | `AppBottomTabBar.kt:313-315 panel@0.70（WenkuTokens.kt:33 PanelLight）` |
| Tab 栏选中指示块（栏内 50%） | `#eef3ee` | `#e1f1ea` | 13 | `AppBottomTabBar.kt:339-352 ink@(.07+.045·pressure) 整高胶囊` |

## 说明

- Δ 是 **max(|ΔR|,|ΔG|,|ΔB|)**（8bit）。
- Δ ≤ 4 视为一致（抗锯齿 / 编码差异量级）；5–10 为可接受（半透明层合成差异）；>10 需要解释。
- 取样点是**结构位置**（页面底 / 标题 / 卡内 / Dock），不是随手挑的像素，
  每一点都能回指一行 Kotlin —— 见上表的「Kotlin 权威」列。

## 待处理

`Tab 栏选中指示块（栏内 50%）` 的 Δ13 超过 10，需在本轮修掉或登记为平台差异。

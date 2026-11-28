# 13-god —— 逐项差异表

> 数据由 `scripts/make-side-by-side.mjs` 从**实测像素**生成，不是手写。
> 左：`android-god.png`（Android 1.6.7 模拟器，1080×1920）
> 右：`ios-god.png`（WebKit / iPhone 14 Pro，1179×1980）
> 并排：`side-by-side.png`

**最大差异**：页面底（领奖台左侧空白），Δ5（Android #f4f3ef / iOS #eff1ec）

| 取样点 | Android | iOS | Δ | Kotlin 权威 |
|---|---|---|---|---|
| 神回顶栏底色 | `#fdfcfa` | `#fdfcfa` | 0 | `GodRankingScreen.kt 顶栏（surface）` |
| 精选记录卡（深棕，文字左侧留白） | `#322b1b` | `#322b1b` | 0 | `GodRankingCard.kt:229-264 GodGold 深底 + LightEnd 金` |
| 页面底（领奖台左侧空白） | `#f4f3ef` | `#eff1ec` | 5 | `Theme.kt:82 background = PaperLight` |

## 说明

- Δ 是 **max(|ΔR|,|ΔG|,|ΔB|)**（8bit）。
- Δ ≤ 4 视为一致（抗锯齿 / 编码差异量级）；5–10 为可接受（半透明层合成差异）；>10 需要解释。
- 取样点是**结构位置**（页面底 / 标题 / 卡内 / Dock），不是随手挑的像素，
  每一点都能回指一行 Kotlin —— 见上表的「Kotlin 权威」列。

## 结论

全部取样点 Δ ≤ 10，本屏视觉一致。

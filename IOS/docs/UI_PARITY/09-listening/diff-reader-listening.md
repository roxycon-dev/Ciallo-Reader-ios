# 09-listening —— 逐项差异表

> 数据由 `scripts/make-side-by-side.mjs` 从**实测像素**生成，不是手写。
> 左：`android-reader-listening.png`（Android 1.6.7 模拟器，1080×1920）
> 右：`ios-reader-listening.png`（WebKit / iPhone 14 Pro，1179×1980）
> 并排：`side-by-side.png`

**最大差异**：控制区底色（面板内 80%），Δ9（Android #fdfcfa / iOS #f4f4f4）

**面板顶边实测**：Android 45.2% / iOS 37.2%
标 `anchor: panel` 的取样点按「面板内第 N 分位」取值（`top + (1-top)×N`），因此不受两侧面板高度差影响 —— 高度差本身记在上一行，不污染色值对拍。

| 取样点 | Android | iOS | Δ | Kotlin 权威 |
|---|---|---|---|---|
| 面板遮罩下的纸面 | `#d6d6d6` | `#d6d6d6` | 0 | `ReaderScreen.kt:3188-3194 showBars 遮罩**不染色**（只拦点击）` |
| 听书面板底色（面板内 5%） | `#fdfcfa` | `#fdfcfa` | 0 | `WenkuSheetDialog → WenkuGlass.kt:157 panel@.72` |
| 摘要卡片底色（面板内 30%） | `#f4f2eb` | `#f4f2eb` | 0 | `ReaderListeningPanel.kt:134 colors.surfaceVariant.copy(alpha=.68f)` |
| 控制区底色（面板内 80%） | `#fdfcfa` | `#f4f4f4` | 9 | `ReaderListeningPanel.kt:167-185 播放控制与节奏行` |

## 说明

- Δ 是 **max(|ΔR|,|ΔG|,|ΔB|)**（8bit）。
- Δ ≤ 4 视为一致（抗锯齿 / 编码差异量级）；5–10 为可接受（半透明层合成差异）；>10 需要解释。
- 取样点是**结构位置**（页面底 / 标题 / 卡内 / Dock），不是随手挑的像素，
  每一点都能回指一行 Kotlin —— 见上表的「Kotlin 权威」列。

## 结论

全部取样点 Δ ≤ 10，本屏视觉一致。

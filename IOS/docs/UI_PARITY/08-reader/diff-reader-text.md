# 08-reader —— 逐项差异表

> 数据由 `scripts/make-side-by-side.mjs` 从**实测像素**生成，不是手写。
> 左：`android-reader-text.png`（Android 1.6.7 模拟器，1080×1920）
> 右：`ios-reader-text.png`（WebKit / iPhone 14 Pro，1179×1980）
> 并排：`side-by-side.png`

**最大差异**：纸面（章节标题下方），Δ0（Android #ffffff / iOS #ffffff）

| 取样点 | Android | iOS | Δ | Kotlin 权威 |
|---|---|---|---|---|
| 纸面（章节标题下方） | `#ffffff` | `#ffffff` | 0 | `Theme.kt:82 background = WenkuTokens.kt:32 PaperLight` |
| 正文墨色（字符笔画） | `#ffffff` | `#ffffff` | 0 | `Theme.kt:86-87 onSurface = WenkuTokens.kt:35 InkLight(#161613)` |
| 页脚进度条底色 | `#ffffff` | `#ffffff` | 0 | `ReaderScreen.kt:4182-4200 页脚（bgColor 透明 + 9sp 灰字）` |

## 说明

- Δ 是 **max(|ΔR|,|ΔG|,|ΔB|)**（8bit）。
- Δ ≤ 4 视为一致（抗锯齿 / 编码差异量级）；5–10 为可接受（半透明层合成差异）；>10 需要解释。
- 取样点是**结构位置**（页面底 / 标题 / 卡内 / Dock），不是随手挑的像素，
  每一点都能回指一行 Kotlin —— 见上表的「Kotlin 权威」列。

## 结论

全部取样点 Δ ≤ 10，本屏视觉一致。

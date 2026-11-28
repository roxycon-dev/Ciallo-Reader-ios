# 12-comic —— 逐项差异表

> 数据由 `scripts/make-side-by-side.mjs` 从**实测像素**生成，不是手写。
> 左：`android-comic-reader.png`（Android 1.6.7 模拟器，1080×1920）
> 右：`ios-comic-reader.png`（WebKit / iPhone 14 Pro，1179×1980）
> 并排：`side-by-side.png`

**最大差异**：漫画顶栏底色，Δ1（Android #323130 / iOS #31302f）

| 取样点 | Android | iOS | Δ | Kotlin 权威 |
|---|---|---|---|---|
| 漫画顶栏底色 | `#323130` | `#31302f` | 1 | `ComicReaderScreen.kt 顶栏（dark surface）` |
| 阅读区背景（页面外留白） | `#ffffff` | `#ffffff` | 0 | `ComicReaderScreen.kt:292-305 阅读区底` |
| 漫画底栏 | `#323130` | `#31302f` | 1 | `ComicReaderChrome.kt 底栏分页器底色` |

## 说明

- Δ 是 **max(|ΔR|,|ΔG|,|ΔB|)**（8bit）。
- Δ ≤ 4 视为一致（抗锯齿 / 编码差异量级）；5–10 为可接受（半透明层合成差异）；>10 需要解释。
- 取样点是**结构位置**（页面底 / 标题 / 卡内 / Dock），不是随手挑的像素，
  每一点都能回指一行 Kotlin —— 见上表的「Kotlin 权威」列。

## 结论

全部取样点 Δ ≤ 10，本屏视觉一致。

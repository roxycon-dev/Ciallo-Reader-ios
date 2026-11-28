# 03-home —— 逐项差异表

> 数据由 `scripts/make-side-by-side.mjs` 从**实测像素**生成，不是手写。
> 左：`android-home.png`（Android 1.6.7 模拟器，1080×1920）
> 右：`ios-home.png`（WebKit / iPhone 14 Pro，1179×1980）
> 并排：`side-by-side.png`

**最大差异**：页头卡下方留白，Δ13（Android #ebefea / iOS #def0e8）

**面板顶边实测**：Android 未检出 / iOS 48.2%
标 `anchor: panel` 的取样点按「面板内第 N 分位」取值（`top + (1-top)×N`），因此不受两侧面板高度差影响 —— 高度差本身记在上一行，不污染色值对拍。

| 取样点 | Android | iOS | Δ | Kotlin 权威 |
|---|---|---|---|---|
| 页头玻璃卡内部 | `#ecf3ed` | `#e7f3ed` | 5 | `GlassCard.kt:265 tint = surface@.82；WenkuGlass.kt:157 panel@.72` |
| 页头卡下方留白 | `#ebefea` | `#def0e8` | 13 | `Theme.kt:82 background = PaperLight` |
| 书架区左缘留白 | `#f2f2f2` | `#e9efe9` | 9 | `Theme.kt:82 background` |
| Tab 栏面板（栏内 55%） | `#edf0eb` | `#f8f8f5` | 11 | `AppBottomTabBar.kt:313-315 panel@0.70` |

## 说明

- Δ 是 **max(|ΔR|,|ΔG|,|ΔB|)**（8bit）。
- Δ ≤ 4 视为一致（抗锯齿 / 编码差异量级）；5–10 为可接受（半透明层合成差异）；>10 需要解释。
- 取样点是**结构位置**（页面底 / 标题 / 卡内 / Dock），不是随手挑的像素，
  每一点都能回指一行 Kotlin —— 见上表的「Kotlin 权威」列。

## 待处理

`页头卡下方留白` 的 Δ13 超过 10，需在本轮修掉或登记为平台差异。

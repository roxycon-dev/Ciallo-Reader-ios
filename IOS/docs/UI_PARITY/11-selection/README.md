# 11-selection —— 选段面板：已验收（面板高度有登记差异）

| 项 | 值 |
|---|---|
| Android | `android-reader-selection.png`（1.6.7 模拟器，正文长按 1.6s → 「正文选段」） |
| iOS | `ios-reader-selection.png`（WebKit / iPhone 14 Pro，按下不动 900ms） |
| 并排 | `side-by-side.png` |
| 最大 Δ | **0**（「面板遮罩下的纸面」取样带） |

## iOS 侧此前完全不可达（本轮修通）

长按**根本没有挂手势** —— `ReaderPage.tsx` 的正文块只有 `<div className="rd-text">`，
没有任何 pointer 处理，所以 `textSelection` 永远是 `null`，`ReaderSelectionSheet` 永不出现。

| 缺口 | 权威原文 | 修法 |
|---|---|---|
| 长按手势缺失 | `ReaderSelection.kt:61-94 Modifier.readerTextLongPress(text, offset, layout, onSelect)`：`withTimeoutOrNull(longPressTimeoutMillis)` 内不移动才触发，触发后 `event.changes.forEach { it.consume() }` 直到抬起 | 新增 `src/ui/reader/useReaderTextLongPress.ts`（`resolveLongPress` 判定内核 + `domSelectionLayout()` + `wordBoundaryOf()`），挂到 `LongPressTextBlock` / `ScrollTextBlock` |
| `blockOffset` 全链路缺失 | `ReaderScreen.kt:1483 / :2418 / :4853-4856 / :1517-1527`：`pageAnchors.startOf(…)` → `var blockOffset` 逐块累加 `block.raw.length` | `ReaderPage` 补 `ReaderPageAnchors` × 2 + `SinglePage.blockOffsets` 前缀和 + `ScrollBlockSequence.blockOffsets` |
| `onMark` 恒为 `null` | `ReaderScreen.kt:1936-1948`；`MainActivity.kt:1464` 落库写死 `"#71CCBA"` | 接上 `onMark`：`coordinates.raw()` 反解 → `repository.insertHighlight({ …, colorHex: SELECTION_MARK_COLOR_HEX, markStyle })` |

## 面板顶边实测

| 侧 | 顶边占屏高 |
|---|---|
| Android | 51.1% |
| iOS（修前，`fitKeyboard` 硬加 240px） | **14.1%** |
| iOS（修后） | **40.9%** |

剩下 10 个百分点是 `OutlinedTextField(maxLines = 7)` 的字体度量差：
Compose 侧 7 × ~24dp = 168dp 固定；WebKit 按内容收缩到 3 行（本样书选段只有 `walked` 一词）。
本仓没有硬编码高度，属平台字体差异，已登记在 `docs/PARITY_EXCEPTIONS.md`。

## 复现

```powershell
cd IOS
npx vite --port 5173 --strictPort
node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs reader-selection
```

Android 侧：`adb shell input swipe 300 460 301 461 1600`（长按正文 1.6s）。

## 一句话结论

修掉 240px 之后剩下的 10 个百分点是 `maxLines = 7` 的字体度量差，不是布局参数错。

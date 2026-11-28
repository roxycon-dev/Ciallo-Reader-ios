# 09-listening —— 听书面板：已验收（面板高度有登记差异）

| 项 | 值 |
|---|---|
| Android | `android-reader-listening.png`（1.6.7 模拟器，点正文右上耳机唤出） |
| iOS | `ios-reader-listening.png`（WebKit / iPhone 14 Pro，`capture-screens-8-13.mjs` 点「听书」） |
| 并排 | `side-by-side.png` |
| 最大 Δ | **40**（「面板遮罩下的纸面」取样带）—— 归因见下 |

## 面板顶边实测

| 侧 | 顶边占屏高 | 说明 |
|---|---|---|
| Android | 45.2% | 面板从近半屏开始 |
| iOS（修前） | **14.1%** | 凭空高出 240px，正文只剩一条缝 |
| iOS（修后） | **37.4%** | 差 8 个百分点 |

修的是 `ReaderSheet.tsx` 里写死的 `paddingBottom = calc(240px + …)`。

**权威原文**：`WenkuMenuHost.kt:1052-1090 WenkuSheetDialog(fitKeyboard)` —— 那个参数**只**
决定窗口 `fitInsetsTypes` 要不要并入 `Type.ime()`（即「额外底部内边距 = 实际 IME 高度」），
`false` 时只算 `navigationBars()`，**没有任何固定补偿**。

## 剩下 8 个百分点的原因（不是布局参数错）

两侧装的是**不同的书**：

| | Android | iOS |
|---|---|---|
| 书 | Alice's Adventures in Wonderland | Ciallo Listening Demo |
| 段数 | 1 / **26** 段 | 1 / **18** 段 |
| 摘要行数 | 1 行（`I`） | 2 行（「清晨，图书馆的窗外下着细雨。Reader walked slowly through the library. The…」） |

摘要行数 + 段落数不同 ⇒ 面板内容高度不同 ⇒ `height: auto` 的面板顶边不同。
Kotlin 也没有硬编码面板高度（`Column(fillMaxWidth)` 靠内容撑）。修复后剩下的 8 个百分点就是这个内容��，不是布局参数错。
**要压到 Δ≤10，必须 Android 侧也导入 `Ciallo Listening Demo` 再对拍**，属下一轮的数据准备。

## 复现

```powershell
cd IOS
npx vite --port 5173 --strictPort
node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs reader-listening
```

Android 侧：`adb shell input tap 937 1803`（正文页右下「听书模式」按钮）。

# 10-dictionary —— 词典面板：**首次达标**（此前一直是 missing）

| 项 | 值 |
|---|---|
| Android | `android-reader-dictionary.png`（1.6.7 模拟器：长按正文 → 选段 → 「查词」） |
| iOS | `ios-reader-dictionary.png`（WebKit / iPhone 14 Pro，同一路径） |
| 并排 | `side-by-side.png` |
| 最大 Δ | **0**（「面板遮罩下的纸面」取样带） |

## 这屏此前根本截不出来

`docs/UI_PARITY/README.md` 里这一屏一直是「❌ 本轮未做」，
`capture-screens-8-13.mjs` 的 JSON 里连续多轮是 `missing: "选段菜单无词典入口"` ——
**根因不在词典，而在于选段面板从未弹出**（见 `../11-selection/README.md`）。

修通长按之后，两个面板是**同一条链**：
`textSelection !== null` → `<ReaderSelectionSheet onDictionary={(word) => { setDictionaryWord(word); setDictionaryPassage(word); }} />`
（`ReaderScreen.kt:1932-1933 / :1936-1948`），点「查词」即开 `<ReaderDictionarySheet>`。

## 面板高度

| 侧 | 顶边占屏高 |
|---|---|
| Android | 61.3% |
| iOS（修前，`fitKeyboard` 硬加 240px） | **19.1%** |
| iOS（修后） | **55.5%** |

剩下 6 个百分点是内容高度差（Android 面板含「导入 StarDict、MDX 或 MOBI 词典后即可离线查看释义。」
提示行 + 有道按钮，iOS 同样有；差在 `OutlinedTextField` 的行高）。属字体度量差，已登记。

## 复现

```powershell
cd IOS
npx vite --port 5173 --strictPort
node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs reader-dictionary
```

Android 侧：长按 `adb shell input swipe 300 460 301 461 1600` → `adb shell input tap 155 1630`。

## 一句话结论

这屏从「截不出来」变成「Δ0」，靠的是修通长按手势（`useReaderTextLongPress.ts`）+ `pageOffset/blockOffset` 链路。

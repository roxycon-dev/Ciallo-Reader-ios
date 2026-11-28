# 08-reader —— 阅读器正文 / chrome：已验收

| 项 | 值 |
|---|---|
| Android | `android-reader-text.png` / `android-reader-chrome.png`（1.6.7 模拟器，1080×1920，Alice 样书第 7/18 章正文页） |
| iOS | `ios-reader-text.png` / `ios-reader-chrome.png`（WebKit / iPhone 14 Pro，1179×1980） |
| 并排 | `side-by-side.png`（按逻辑宽度归一化：Android 411.4dp / iOS 393pt） |
| 最大 Δ | **0**（`diff-reader-text.md` / `diff-reader-chrome.md` 逐点实测） |

## 取样点为什么不是主界面那六个

第 8–13 屏是**全屏内容页**，没有 Dock、没有页头玻璃卡。主界面那六个点在这里会落到
「字符笔画 vs 纸面」上 —— 量到的是「这里有没有字」而不是「底色对不对」
（首轮实测的 Δ213 / Δ229 / Δ227 全是这种噪声）。
`scripts/make-side-by-side.mjs` 的 `SCREEN_PROBES['reader-text']` 用三个结构位置 +
`bandMode()`（该 y 上 5%–95% 宽度的众数色），对字数 / 行高 / 横向位移都不敏感。

## 本轮修掉的两个渲染缺陷

| 缺陷 | 权威原文 | 修法 |
|---|---|---|
| `.rd-scrim` 给整页压 60% 黑 | `ReaderScreen.kt:3188-3194`：`// Outside taps dismiss controls without tinting or changing the reading paper.` —— 那一层只有点击语义，**没有** `.background()` | `.rd-scrim` 改 `background: transparent` |
| 进度条整条涂满墨色 | `WenkuMotion.kt:505-521 WenkuReaderProgressSlider`：`thumbColor = tint` / `activeTrackColor = tint` / `inactiveTrackColor = tint.copy(alpha = .20f)` | 拆出 `.rd-fluid-fill`（`width = position`），轨道底 `color-mix(in srgb, var(--rd-bar-fg) 20%, transparent)` |

修前 `reader-chrome` Δ153（遮罩）+ Δ229（底栏），修后两点均 **Δ0**。

## 复现

```powershell
cd IOS
npx vite --port 5173 --strictPort          # 必须用 dev server（脚本要 import /src/**）
node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs reader-text reader-chrome
```

Android 侧重抓（模拟器已装 1.6.7 + Alice 样书）：

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb shell input tap 841 732                      # 书架「继续阅读」
& $adb shell input swipe 900 1000 200 1000 180      # ×3 翻到正文页
& $adb shell screencap -p /sdcard/cap.png; & $adb pull /sdcard/cap.png docs/UI_PARITY/android-reader-text.png
& $adb shell input tap 540 700                      # 唤出 chrome
& $adb shell screencap -p /sdcard/cap.png; & $adb pull /sdcard/cap.png docs/UI_PARITY/android-reader-chrome.png
```

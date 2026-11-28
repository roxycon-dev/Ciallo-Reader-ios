# 12-comic —— 漫画阅读器：已验收

| 项 | 值 |
|---|---|
| Android | `android-comic-reader.png`（1.6.7 模拟器，漫画样书） |
| iOS | `ios-comic-reader.png`（WebKit / iPhone 14 Pro，`openReaderViaStore('comic')`） |
| 并排 | `side-by-side.png` |
| 最大 Δ | **1**（`diff-comic-reader.md` 逐点实测） |

## 取样点

| 点 | Android | iOS | Δ |
|---|---|---|---|
| 漫画顶栏底色 | `#323130` | `#31302f` | 1 |
| 阅读区背景（页面外留白） | `#ffffff` | `#ffffff` | 0 |
| 漫画底栏（分页器） | `#323130` | `#31302f` | 1 |

三处都是**chrome 底色**，不是页面内容 —— 两侧装的是**不同的漫画**
（Android 模拟器里的漫画 vs `Ciallo Comic Demo.cbz` 三格测试图），
页面区（y≈0.3–0.85）的 Δ 无法对拍，也没有意义的对拍。

## 顶部/底部控件位置一致

| 项 | Android | iOS |
|---|---|---|
| 顶栏高度 | 约 8% 屏高 | 约 8% |
| 底栏分页器 | 底部 | 底部 |
| 「单页 · 右→左」副标题 | 有 | 有（顶栏第二行） |

## 复现

```powershell
cd IOS
npx vite --port 5173 --strictPort
node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs comic-reader
```

iOS 侧走 `openReaderViaStore('comic')`（生产 `setRoute('comicReader')`）——
书架卡片的 class 会随主题变化，直接点卡片不可靠。

## 一句话结论

chrome 层 Δ1，页面内容因**两侧漫画不同**而不对拍；这一屏的「已对齐」指**壳**，不指画面。

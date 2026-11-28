# 13-god —— 神回排行榜：已验收

| 项 | 值 |
|---|---|
| Android | `android-god.png`（1.6.7 模拟器：统计 → 神回「查看全部」） |
| iOS | `ios-god.png`（WebKit / iPhone 14 Pro，生产 API 造数据后 `setRoute('godRanking')`） |
| 并排 | `side-by-side.png` |
| 最大 Δ | **5**（「页面底（领奖台左侧空白）」取样带） |

**上一版 README 写的「未完成」已结案，但当时写的判据是错的（2026-11-28 更正）。**
原文说「统计页的空态判据是『有没有阅读记录』，不是『有没有神回』」—— 两头都不对。
整页的判据是**持久化累计计数器** `totalReadTimeSeconds == 0L`（`StatisticsScreen.kt:182`，
`Long`）：来源是 `MainViewModel.kt:436-437` 的 `MutableStateFlow(prefs.totalReadTimeSeconds)`，
唯一写入点是 `recordTime` 的 `:1147-1150`（`totalRecordedSeconds() + legacyUnattributed`），
**只增不减**。阅读记录条数不是判据，神回条数也不是；神回卡片有自己的
`preview.isEmpty()`（`GodRankingCard.kt:106`），全屏排行榜的判据是
`ranked.isEmpty()`（`:235`）。

所以当时「只写 `saveGodMoment()` 统计页还是空态」的真实原因是**计数器仍是 0**
（那一轮没走过一次 `recordTime`），不是「缺阅读记录」。`addReadingTime` 只是顺手把
计数器抬起来，`saveGodMoment` 管条目 —— 两步仍然都要写，但理由是上面这条：

| 当时的尝试 | 为什么失败 | 本页现在的做法 |
|---|---|---|
| ① 直接 `setRoute('godRanking')` | 页面在 DB 未就绪时崩溃 | 先 `loadLibrary()` 再 `setRoute` |
| ② 只 `saveGodMoment()` | 统计页仍是空态（计数器 `totalReadTimeSeconds` 仍是 0） | **两条都写**：`bookRepository.addReadingTime(bookId, title, [{ date, seconds: 600 }])` + `saveGodMoment({ … })` |

`capture-screens-8-13.mjs` 的「屏 13」段现在就是这么做的（两步都走**生产写入 API**，
不直接改 IndexedDB），成功后 `setRoute('godRanking')` 并截图。

## 这一屏的真缺陷：卡片顺序（已修，并由测试钉住）

1.6.9 的统计页网格顺序是 period(`StatisticsScreen.kt:195`) → calendar(`:208`) →
trend(`:218`) → god(`:228`) → 本周明细标题(`:244`)。iOS 曾把 `GodRankingCard` 放在
period 与 calendar 之间（1.6.4 的顺序），于是「阅读总览 → 神回 → 日历」与 Android 的
「阅读总览 → 日历 → 趋势 → 神回」不同，第 13 屏的滚动距离永远差一段。

顺序现在由 `tests/unit/statisticsPageGodEmptyState.test.tsx` 钉住：

- `:246` 直接对 Kotlin 原文断言五个 `item(key = …)` 的行号恰好是 195 / 208 / 218 / 228 / 244；
- `:347` 真挂载 `StatisticsPage`，断言 `.statistics-list` 的**顶层**子节点顺序是
  period → calendar → trend → god → weekly-header → weekly。

同一文件的 `:204` / `:235` / `:324` 三条把判据本身也钉住了：整页只看计数器、
神回卡片只看 `preview.isEmpty()`、「计数器 0 但有阅读记录仍是整页空态」。

## 取样点

| 点 | Android | iOS | Δ |
|---|---|---|---|
| 神回顶栏底色 | `#fdfcfa` | `#fdfcfa` | 0 |
| 精选记录卡（深棕） | `#322b1b` | `#322b1b` | 0 |
| 页面底（领奖台左侧空白） | `#f4f3ef` | `#eff1ec` | 5 |

「精选记录卡」取 `[0.12, 0.35]` —— 卡片内**文字左侧的留白**。
取 `[0.5, 0.30]` 会落在「值得重读的，」那行大字上，两侧字宽不同 ⇒ 假差异 Δ199。

## 数据内容不同（不影响底色对拍）

| | Android | iOS |
|---|---|---|
| 神回条目 | 「月刊少女野崎君 第4话」5.0★ | 「第一次读完这一章」5.0★ |
| 封面 | 漫画封面图 | 占位星芒 |

卡片底色、金调、领奖台结构一致；条目文案与封面来自各自库里的数据。

## 复现

```powershell
cd IOS
npx vite --port 5173 --strictPort
node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs god
```

Android 侧：统计 Tab → 滚到底 → 神回「查看全部」。

## 一句话结论

这屏从「待补」变成「Δ5」，靠的是两条生产写入 API 都到位：`addReadingTime` 抬起整页空态
判据（`totalReadTimeSeconds`）、`saveGodMoment` 造出条目；而「卡片在哪一格」由
`tests/unit/statisticsPageGodEmptyState.test.tsx:246` / `:347` 两处顺序断言守住。

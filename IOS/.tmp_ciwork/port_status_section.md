
---

## 2026-11-28 第十轮：八道门禁全部实跑 + 9 项「被下游当事实引用」的接线逐条回树

本轮只做**记录**：不改源码、不改测试、不碰 git、不出包、不跑全量 e2e。写权限只有两份文档
（`docs/PORT_STATUS.md` 与本轮同步的那一份 `docs/ANDROID_IOS_UPDATES.md`），只追加不重写。
下面每一条都给出**文件:行**与**能复现它的命令或测试名**；给不出的一律写「未验证」。

实测窗口 `04:43–04:53`（UTC+8，Windows，Node `v24.16.0` / npm `11.13.0`，工作目录 `IOS/`）。
本轮与兄弟 agent 并行：`src/` 在窗口内仍有改动（`ttsMediaSession.ts` 04:25、`ttsManager.ts` 04:29、
`CacheManagementPage.tsx` 04:52、`ShelfSelectionState.ts` 04:52、`ShelfSelectionHost.tsx` 04:53），
所以下面所有数字都带时刻，别跨窗口复用。

### 1. 七条命令的逐字结果（本机实跑）

| 命令 | 退出码 | 逐字结果 |
|---|---|---|
| `npx tsc --noEmit` | **0** | 无任何输出（空） |
| `npx eslint src tests --max-warnings=0` | **0** | 无任何输出（空） |
| `npx vitest run` | **0** | `Test Files  604 passed (604)` / `Tests  11417 passed (11417)` / `Start at  04:44:10` / `Duration  289.31s (environment 66%, tests 24%, import 6%, transform 3%)` |
| `npx vite build` | **0** | `vite v8.3.2` / `✓ 979 modules transformed.` / `dist/index.html  9.54 kB │ gzip: 2.34 kB` / `✓ built in 1.48s`；整条命令墙钟 **2.53 s** |
| `node scripts/parityLedger.mjs` | **0** | 见 §2 |
| `node scripts/parityMatrix.mjs` | **0** | `rows=503 PORTED=282 EQUIVALENT=221 ADAPTED=0 MISSING=0` |
| `node scripts/audit-color-mix.mjs --strict` | **0** | `total color-mix() 折叠点：627` / `总计：101 处（已登记 101 / 未登记 0）` / `OK —— theme.css 的 --wenku-* 与 tokens.ts 单点导出一致（亮/暗各 6 项）` / `[audit] 全部通过` |
| `node scripts/android-baseline.mjs verify` | **0** | stdout `Android 1.6.9 a9c3baa454 · verified 511 reference files`；stderr `note: manifest omits androidVersionCode; app/build.gradle.kts at the pin says 270. Re-run refresh to pin it.` |

`vite build` 的告警只有既存的 `[INEFFECTIVE_DYNAMIC_IMPORT]`（多条）与 >500 kB 分块提示，没有新类别。
**`979` 与文档里旧的 `960 模块`** 不是同一次构建，属正常增长，不是矛盾——但引旧数字的地方该换。

### 2. 账本 / 矩阵逐字输出（04:51:53）

```
files            : 503
physical lines   : 138774
non-blank lines  : 128896
top-level decls  : 2127
port             : 2127   （同名导出 + tests/ 有该符号断言）
named            : 0   （有同名导出，tests/ 无断言 → 不计入 port）
files with gap   : 0
files with named : 0

rows=503 PORTED=282 EQUIVALENT=221 ADAPTED=0 MISSING=0
```

`.tmp/parity_gaps.json` 与 `.tmp/parity_named.json` 内容都是 `[]`（各 2 字节）。

### 3. 必须记住的一条：这两条「只读」命令其实会写 5 个文件

任务书把 `parityLedger` / `parityMatrix` 列为只读，**实测不是**。本轮它们改写了：

| 文件 | 本轮跑完的大小 | 头一轮（04:44）与末一轮（04:51）的差 |
|---|---|---|
| `docs/PARITY_LEDGER.md` | 334474 B | 04:44 是 334433 B，**+41 B** |
| `docs/PARITY_MATRIX.md` | 163637 B | 04:44 是 163588 B，**+49 B** |
| `tests/fixtures/parityLedger.json` | 668900 B | 04:44 是 668856 B，**+44 B** |
| `.tmp/parity_gaps.json` / `.tmp/parity_named.json` | 各 2 B（`[]`） | 不变 |

差值的成因**不是脚本不稳定**，而是窗口内 `src/` 被兄弟 agent 改了：账本的 `owners` 由 `src/**`
的标识符出现位置算出，`src` 一变，`iOS 归属` 行就跟着变。同一分钟内连跑两次是**逐字节相同**的
（`ledger_run2.md` == `ledger_run3.md` == 当前 `docs/PARITY_LEDGER.md`，都是 334474 B，
`Compare-Object` 差异 0 行）。三个文件本来就已在工作区脏着（`git status` 里是 ` M`），
本轮**没有** stage、没有 commit、没有 `git add`。下一轮若声称「只读复跑账本」，先承认它会写。

### 4. 逐条核对（每条：结论 → 依据 → 复现方式）

**① 账本结构闭环：`gap 0 / named 0 / port 2127`。**
`node scripts/parityLedger.mjs` 04:51:53 逐字见 §2，`files with gap 0` / `files with named 0` 同时为 0。
`ShelfRegionHeading` 已抽到 `src/ui/components/shelf/ShelfRegionHeading.tsx`（`export function
ShelfRegionHeading` 在 `:76`，`export default` 在 `:102`），两个生产调用点都指向它：
`src/ui/pages/HomePage.tsx:308` 的 import、`:3148`（`01 / PERSONAL COLLECTION / 我的书架`）、
`:3283`（`02 / FAVOURITE COLLECTION / 我喜欢的`，锁定态 `count` 是「已锁定」整句）。
守卫是 `tests/unit/shelfRegionHeading.test.tsx`：**10 例**，其中 `:136` 断言「HomePage 的两个
板块头都走同一个组件（01 书架 / 02 收藏）」。`NovelDetailSheet` 由
`tests/unit/libraryNovelDetailSheet.test.tsx` 真正断言（`:33` 从 `@ui/pages/LibraryPage` 具名
import，**34 例**，覆盖 Pending / Downloading / Paused / Success 四态与 `hasLocal` 分流）。

**② `scripts/parityLedger.mjs` 的 `FILE_MAP` 重复键：230 条 / 184 键 / 46 次覆盖 —— 实测成立。**
我把 HEAD 版与工作区版都按「严格单行正则」量了一遍（同一套正则，`'…': [...]`，两空格缩进）：

| 版本 | 条目 | 唯一键 | 覆盖次数 | 重复键数 |
|---|---|---|---|---|
| `HEAD:IOS/scripts/parityLedger.mjs`（`:48` 起，到 `:266` 的 `};`） | **230** | **184** | **46** | **39** |
| 工作区（`:56` 起，到 `:245` 的 `};`） | **184** | **184** | **0** | **0** |

任务书给的「230 / 184 / 46」三个数字与 HEAD 逐字节对得上；合并后落到 184 键 184 条。
HEAD 上最危险的三连覆盖确实是 `TransferTls.kt`（×3）、`PortableArchive.kt`（×3）、
`SharedWorkLink.kt` / `DetailLink.kt` / `DiscoverScreen.kt` / `Theme.kt`（各 ×3）。
两条新门禁：`tests/parity/parityLedgerFileMap.test.ts`（**8 例**，含「抽到 0 条时键数断言会红」的
负例）与 `tests/parity/parityLedgerSelfCheck.test.ts`（**6 例**，重数 `scan[].decls[].status` 并与
fixture 顶层 `port/named/adapt/gap/files/lines/nonBlank` 逐项对账；不重跑账本本身，避免写 `docs/`）。

**③ 阅读进度：四个夹紧/恢复原语都在，入口章号上限用的是**真实**章数。**
`src/core/reader/readerScreenLogic.ts` 的 `clampScrollOffset`（`:745`，`scrollMaxValue > 0` 才夹，
未测量时保留原值、绝不写 0）、`clampRestoreChapterIndex`（`:795`，`Math.min(max(stored,0), chapterCount-1)`）、
`hasRestorableOffset`（`:801`，`> 0` 才恢复）、`restorePagedLocation`（`:821`，`pageIndexForOffset` +
`charOffsetForPage` 合成一步）。生产侧 `src/ui/pages/ReaderPage.tsx:3506` 的
`const chapterCount = chapters.length` 才是夹紧输入，`:3532-3540` 的 effect 用它收口，并且带
「整表都属于本书」（`chapters[0]?.bookId`）的归属守卫。回归
`tests/unit/readerProgressRestore.test.ts`：**18 例**，含 `:156` 越界偏移落最后一页、`:178`
滚动档越界 px 夹到 maxValue、`:235` 章号越界落末章、`:246` 「不夹的真实后果：取不到正文」、
`:352` 防抖 1.5 s / `:359` coordinator 400 ms 与 Kotlin 同值。

**④ `.zip` 路由：内容判定优先于扩展名分支。**
`src/platform/localBookImport.ts:200` 先 `await recognizeBookMarkup({ name, bytes })`，`:220` 才是
`if (kind !== 'epub' && isComicPageArchive(extension)) return importComic(...)` —— 顺序本身即语义，
`:216-219` 的注释把这条钉死（旧写法把漫画分支放在前面，改名成 `.zip` 的 EPUB 会被当成「一页一本」）。
守卫 `tests/unit/localBookZipRouting.test.ts`：**3 例**，`:42` 就是「EPUB 改名 `.zip` 仍按小说导入且
排版完好」，另两例保证普通 ZIP 漫画仍走漫画、`.txt` 里的 HTML 走标记解析。

**⑤ 阅读器面板：空判据换成 Kotlin 空白集，选区模块有符号面审计，几何常量双向钉住。**
`src/ui/reader/readerSelection.ts` 的 `isBlankLikeKotlin`（`:110`）与 `trimLikeKotlin`（`:131`）
共用一张码点表 `isKotlinWhitespaceCode`（`:95-98`：`0x1C–0x1F` 算空白、`0x00A0`/`0x1680`/`0x2000–0x200A`/
`0x2028`/`0x2029`/`0x202F`/`0x205F`/`0x3000` 算空白），**`0xFEFF` 不算** —— 这正是与 JS `trim()`
的两个反向差异。调用点：`src/ui/reader/readerDictionarySheet.ts:28/84/101`、
`src/ui/components/reader/ReaderDictionarySheet.tsx:80/122/214/232/295/333/339`。
三份守卫：`tests/unit/readerDictionaryQuerySemantics.test.ts`（**13 例**，`:105` BOM、
`:114` `\u001C-\u001F`、`:138` 只含 BOM 的查询不是 idle）、`tests/unit/readerSelectionImports.test.ts`
（**5 例**：模块导出面 vs 全仓具名导入、改名后的 `trackFieldSelection` 真被三个入口调用、
被重构孤立的符号不得复活）、`tests/unit/readerSelectionSheetGeometry.test.ts`（**10 例**：
`610dp`/`620dp` 两个上限互不相等、`maxLines 7/5/10` ↔ `rows={7}/{5}/{10}`、内滚落在 `.rdict__list`）。

**⑥ TTS：锁屏媒体会话真接线，六个动作绑、两个动作**故意**不绑；元数据上屏与清空；缓冲文案有源。**
`src/core/data/ttsManager.ts:1727-1741` 的 `startMediaSession()` 只绑 `onPause` / `onStop` /
`onNext` / `onPrevious` / `onSeekForward` / `onSeekBackward`（`MEDIA_SKIP_SECONDS = 15`，`:122`），
`:1718-1725` 写明 `onPlay`（无 `ACTION_PLAY`）与 `onSeek`（无 `onSeekTo` / `ACTION_SEEK_TO`）**刻意不绑**；
`src/platform/web/ttsMediaSession.ts:138-163` 的 `bind()` 对「从没给过的 handler」不写入，
只有真传了 `onPlay` 才绑 `play`，`seekto` 同理（`:155-163`）。幂等靠 `mediaBound`（在 `play()` 之前调一次，
`:1708-1711`），释放走 `releaseMediaSession()`（`:1750-1756`：`setHandlers({})` + `setMetadata(null)`），
元数据由 `syncMediaMetadata()`（`:1768-1776`）按 `title/artist/album` 三元组签名去重后上报，
`:1779-1785` 里副标题取当前段预览（`MEDIA_ARTIST_LIMIT = 40`）。
`src/core/data/ttsManager.ts:1592` 是 `"正在加载下一章"` 的唯一生产写入点（`:1587-1592` 注释说明它只在
`loader != null` 那一支出现），面板侧 `src/ui/reader/readerListeningPanel.ts:141`、
`src/core/data/listeningChapter.ts:48-59` 只消费不自造，文案在 `src/core/i18n/strings.ts:106`。
`src/platform/ios-native/speechClipPlayer.ts` 已改成 `await ready`（`:145-168` 建 `ready` promise、
`:214`/`:262` 两处 `await ready`），`create()` 下一行立刻 `setDataSource` 不再误判 `plugin not bound`
（`:21-22` 的注释与 `:39` 的常量 `SPEECH_PLAYER_PLUGIN_MISSING` 都还在，只是不再抢跑）。
测试：`tests/unit/ttsMediaSessionWiring.test.ts`（**8 例**，`:187` 断言 Kotlin 无 `onPlay/onSeekTo`、
`:198` 断言真装配后「锁屏上可点的正好六个；play / seekto 不绑」、`:265` stop 时清章+解绑+清元数据、
`:284` 会话内不重绑）、`tests/unit/ttsMediaMetadata.test.ts`（**10 例**，`:249` 绑定即上屏且只报一次、
`:291` stop 清空、`:327-366` 「正在加载下一章」有 loader 才写、没 loader 不写）、
`tests/unit/speechNativeClipPlayer.test.ts`（**7 例**，`:72` 紧跟 `create()` 的 `setDataSource` 也能打开片段）。

**⑦ 导入：docx 样式继承进 run flags、EPUB 缺正文硬失败与越界拒绝、标记嗅探表含 ZIP 本地头回落。**
`src/core/parser/docxParser.ts:217` 的 `applyDocxStyleRunProperties` 用 `:183` 的
`docxStyleChainRunProperties`（`basedOn` 链、深度上限、环终止）把段落样式与 `rStyle` 的 `w:rPr`
内联进 run（`:236`），调用点在 `:468`，注释 `:14`/`:132` 说明「不内联则前缀剥离后继承丢失」。
守卫 `tests/unit/docxStyleAndChaptering.test.ts`：**20 例**（`:107` 段落样式 `w:b` 让 run 变粗、
`:129` 派生样式清位胜出、`:157` run 级 `rStyle` 也解析、`:169` 8 层 `basedOn` 不越界）。
`src/core/parser/epubParser.ts:1243` 对「manifest 有、ZIP 里没有」的 spine 文档抛
`EPUB 缺少正文文件：<href>`（硬失败，不静默跳过中段），`:1234` 对走出压缩包根的 href 抛
`EPUB正文路径越界`（`escapesZipRoot` 在 `:130`，判据是**原始**段里的 `..`，因为
`normalizeZipPath` 会把 `..` 夹在根上、事后看不出来）。守卫 `tests/unit/epubSpinePathGuards.test.ts`：
**6 例**（`:99` 缺文件硬失败并点名 href、`:112` 越界报 `越界`、`:126` 只升到 OPF 目录之上的 `..` 合法）。
`src/core/data/markupBookImporter.ts:413` 的 `recognizeBookMarkup` 先按扩展名白名单，再 1024 字节
魔数（`:419-431`：`BOOKMOBI` / `<fictionbook` / `<!doctype html|html` / `PK`），ZIP 先读中央目录
（`:440-445`），读不出时**回落本地文件头顺序扫描**（`:446-449`，`zipEntryNamesFromLocalHeaders` 在 `:478`，
`:474-476` 说明为什么不只看中央目录：尾部损坏时 Kotlin 的 `ZipFile` 抛、`ZipInputStream` 仍能认出）。
守卫 `tests/unit/markupBookRecognize.test.ts`：**46 例**，表里 `:161-173` 是「EPUB/DOCX 中央目录但名字是
`a.zip`」，另有手搓 `localHeaderZip`（`:50`）覆盖的本地头分支。

**⑧ 统计页：空态判据是持久化计数器，真缺陷是卡片顺序与删除键的祖先关系。**
整页空态判据在 `src/ui/pages/StatisticsPage.tsx:1227` 的 `totalReadTimeSeconds === 0`（不是阅读记录条数，
也不是神回条数）；神回卡片自己的空态是 `preview.length === 0`（`GodRankingBody.tsx:666`）。
权威原文与两处判据由 `tests/unit/statisticsPageGodEmptyState.test.tsx`（**7 例**）钉住：`:204` 找
`if (totalReadTimeSeconds == 0L)`、`:246` 钉 `item(key = …)` 的行号 `[195, 208, 218, 228, 244]`、
`:324` 断言「计数器 0 但有阅读记录仍是整页空态」、`:347` 断言渲染后的**顶层子节点顺序**。
顺序本身也核了：`StatisticsPage.tsx` 的 `.statistics-list`（`:1191` 起）依次是 period `:1187` →
calendar `:1197` → trend `:1203` → god `:1212` → weekly header `:1224`。
删除键不再是禁用行的后代：`:737` 的 `div.stats-sheet-row` 是整个记录行的**兄弟容器**，
`:748` 的行按钮 `disabled={localBook === null && !hasRecordBook}`，`:777` 的
`button.stats-sheet-record-del` 是它的兄弟（`:730-735` 注释写清「真实 WebKit 对 disabled 控件的后代
不派发指针事件」）。样式落位 `src/styles/statistics.css:575` 与 `:578`（与第三节那次的记录一致）。
守卫：`tests/unit/statisticsPageRecordActions.test.tsx`（**9 例**，`:306` 「行内删除是独立控件」、
`:517` 「书已删除、只剩阅读历史」的行不可点但删除键可用且真的落库）。

**⑨ 跨端工具：`actionRequired[]` 真落地、`verify` 两道闸门、CI 八道门禁只留一处 `continue-on-error`。**
`node scripts/parityScope.mjs <pin> <pin> --json` 实跑（04:45）逐字：
`"summary": { "productionFiles": 0, "areas": [], "actionable": 0, "otherChanges": 0 }`、
顶层 `"areas": []` / `"actionRequired": []` / `"otherChanges": []`、退出码 0。
组装在 `scripts/parityScope.mjs:453-464`，放顶层在 `:489`，`actionable` 与之同源在 `:470`；
契约由 `tests/unit/androidBaselineParityScope.test.ts`（**11 例**）钉住：`:119-127` 空区间下五个顶层键
都在且两个是 `[]` 而不是缺字段，`:173` `summary.actionable === actionRequired.length`。
`scripts/android-baseline.mjs` 的 `verify`：`:252-258` 拒绝「快照里有、清单没登记」的多余文件
（`holds N file(s) its manifest does not list (re-run refresh)`，exit 1）；`:177-199` 的 `verifyPin`
在本机有 pin 提交时读 `git show <pin>:app/build.gradle.kts` 交叉核对 `versionName` / `versionCode`，
缺 `androidVersionCode` 只 note 不失败（这也是本轮 stdout/stderr 那两行的来源：清单仍只有
`purpose/androidCommit/androidVersion/files` 四个键）。守卫 `tests/unit/androidBaselineVerify.test.ts`
（**20 例**）：`:359` 多余文件 exit 1、`:417` / `:430` versionCode / versionName 与 pin 不符 exit 1、
`:201` 缺字段时 exit 0 且 stderr 含 `androidVersionCode`、`:263` 反证「CRLF 归一化不是没比对」。
CI 在仓库根 `.github/workflows/ci.yml`：门禁名从 `Gate 1/8` 到 `Gate 8/8` 共 **8** 个标签
（`:120` tsc、`:123` eslint、`:129` vitest、`:134` lock 结构断言、`:171` baseline verify、
`:175` ledger、`:189` matrix、`:193` color-mix `--strict`）；`.github/workflows/*.yml` 里**真正生效**的
`continue-on-error` 只有 **1** 处（`:263`，Playwright e2e）；账本确实从钉住的只读镜像生成
（`:182-187`：`cp -R tests/reference/android/app/src/main/java ../novel-reader/app/src/main/` 再跑
`node scripts/parityLedger.mjs`，并先 `mkdir -p .tmp`）。

### 5. 诚实登记：本轮**不能**证明的（Windows 边界）

| 项 | 状态 | 为什么 |
|---|---|---|
| WKWebView 锁屏面板真的显示元数据 | **未验证** | 只能证明调用到达 `navigator.mediaSession.setMetadata`（`ttsMediaMetadata.test.ts` 假端口 + `ttsMediaSession.ts:111-123`），真实锁屏/控制中心渲染要真机 |
| 真实音频播放（合成片段、`AVAudioPlayer`） | **未验证** | `speechNativeClipPlayer.test.ts` 用的是 mock 插件；`ios/App/App/ReaderSpeechPlayer.swift` 本机无 Swift 工具链 |
| Taptic 触感 | **未验证** | 只到 `@capacitor/haptics` 调用层（旧轮已记），硬件输出需真机 |
| `xcodebuild` / `codesign` / 模拟器 | **未验证** | 本机是 Windows；`ci.yml` 的 `cap-sync` / `ios-build` / `ios-device` 三个 job 只能在 macOS runner 上跑 |
| 整轮 Playwright e2e | **本机未跑** | 本轮任务书不允许；且 `ci.yml:260-263` 明确记了 WKWebView 串行跑全量会 renderer 崩溃，故 CI 里它也不阻塞 |

**仍需刷新的文档（本轮无写权限，只登记）**：`docs/HANDOFF_PROMPT.md:18` 与 `:206` 的验收基线还写着
`292 文件 / 5501 用例`（本轮 604 / 11417）；`:208` 说「CI 里那两处 `continue-on-error`」，实测只剩 1 处
（另一处已被 `ci.yml:342` 的注释说明为已删除）；`docs/NEXT_SESSION_PROMPT.md:5` / `:12` / `:58` / `:92`
仍是 Android 1.6.4 / 497 个 kt / 2108 声明 / 提交 `f603470`（现行 pin 1.6.9 / 503 文件 / 2127 声明）。

### 6. 本轮发现但**没有改**的矛盾（一句话各一条）

1. `tests/parity/parityLedgerFileMap.test.ts:6/8/27` 的注释与 `MIN_KEYS` 说明写「合并后 177 条」，
   实测工作区 `FILE_MAP` 是 **184 条 / 184 唯一键**（`MIN_KEYS = 170` 仍成立，只是注释里的数字旧了）。
2. `docs/HANDOFF_PROMPT.md:18`：`vitest 292 文件 / 5501 用例`，实测 604 / 11417。
3. `docs/HANDOFF_PROMPT.md:208`：「CI 里那两处 `continue-on-error`」，实测 1 处。
4. `docs/NEXT_SESSION_PROMPT.md`：Android 1.6.4 / 497 kt / 2108 声明 / `f603470`，全套过期。
5. `src/ui/pages/StatisticsPage.tsx:740-746` 的注释仍写「本文件没有 `statistics.css` 的写权限，
   等它补上之前用内联样式」，而 `statistics.css:575/578` 早已补上；两处内联样式仍在（同一条替换未清）。
6. 任务书把 `parityLedger` / `parityMatrix` 记为只读，实测会写 5 个文件（§3）。

# Android 与 iOS 更新

iOS 的 Android 参考版本由 `tests/reference/android/manifest.json` 固定。清单记录 Android 的完整 Git 提交、版本号，以及原生源码和 Room schema 的内容摘要。CI 校验快照完整性。参考版本和功能是否通过双端验收分别由清单与下面的验收场景记录。

## 当前状态（2026-12-02 收口）

- **参考 pin 与实际清单。** `tests/reference/android/manifest.json` 现为 `androidCommit 48df76026a211507b390509cd16637daa89f7714` / `androidVersion 1.6.13` / `androidVersionCode 275` / `fileCount 515`（`files[]` 也是 515）。`node scripts/sync-ios-version.mjs --check` exit 0，输出 `iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`（pbxproj 的 Debug/Release 两处都是 275）；`project.pbxproj` 已同步，未再手改。下方 2026-11-28「清单缺 `androidVersionCode`、511 files、pin 说 270」与 2026-11-29「pin 1.6.11 / 272」的旧段已过期，保留为历史记录。
- **1.6.13 最终门（2026-12-02，各只跑一次）。** `npm run typecheck:ci` exit 0；`npm run lint:ci` exit 0；单次定向 `npx vitest run tests/unit/comicCurlHandoff.test.tsx tests/unit/settingsPortableBackupEntry.test.tsx tests/unit/onboardingKotlinParity.test.ts tests/parity/comicHarismCurlParity.test.ts --configLoader native --pool threads` → 4 files / 46 tests passed，exit 0，5.04 s（未重跑此前大套件）。随后 `npx vite build --configLoader native` exit 0（997 modules，`index.html` 9,929 B，SHA-256 `BB9C3984…EEDAF4`；入口 `index-eleQD3y4.js` 2,049,151 B `C3BD8F02…1F03790`；样式 `index-Hj7LDb8g.css` 393,175 B `B108269A…244C971D`），`npx cap copy ios` exit 0；`dist/` 与 `ios/App/App/public/` 三个入口逐字节同哈希，生成树均 ignored（`git status` 无 tracked 变化）。`node scripts/sync-ios-version.mjs --check` exit 0：`iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`；`project.pbxproj` 的 Debug/Release 两处 `MARKETING_VERSION = 1.6.13;` / `CURRENT_PROJECT_VERSION = 275;` 共 4 条命中。本段只覆盖构建产物与 JS 测试；未跑 Xcode/macOS、未安装/启动原生 App、未做真机或同状态截图，不声称原生或像素级一致。上面两条更早的 `index-Da_bYbc7.js` / `index-DUZztlOW.js` 哈希属于各自历史轮次，不是当前 `dist/`。
- **pin 与 latest 的区分。** pin 现在是 `48df76026a` 的 1.6.13 / 275，参考快照就是该提交的 515 份文件。此前 1.6.12 的 FADE 分段曲线与 `fadeZIndex` 仍按行为选带（`92b7f922`）记录；换 pin 只换了参考版本，**不**据此声称像素级或原生逐帧一致。原生版本号继续由 manifest 单向驱动。
- **本轮真实通过（未重跑已绿组）。** 定向 Vitest 只跑一次：`npx vitest run tests/unit/comicCurlGeometry.test.ts tests/unit/comicReaderCore.test.ts tests/unit/comicFadeParity.test.tsx tests/unit/discoverHeaderControls.test.tsx tests/unit/appComicLoaderSheetPreviews.test.ts tests/unit/mobileMangaJaNaiBridge.test.ts --configLoader native --pool threads` → 6 files / 184 tests passed，exit 0，6.84 s。`npm run typecheck:ci` exit 0；`npm run lint:ci` exit 0（首轮曾因 `settingsBackupOwnedAssets.test.ts` 两个未使用声明分别 exit 2 / 1，删除后复跑；这是唯一的二次执行）。此前稳定路径门的 104 tests / 10 files 仍是真通过，未重跑。
- **pin 收口这一轮的实测（2026-12-02，只跑一次、无嵌套 spawn）。** `npx vitest run tests/unit/ttsInterruptionNative.test.ts tests/unit/android161UiWiring.test.ts tests/parity/ciGateInvariants.test.ts --configLoader native --pool threads` → 3 files / 51 tests passed，exit 0，1.31 s。`npx eslint tests/unit/androidBaselineVerify.test.ts tests/unit/androidBaselineReadOnly.test.ts tests/unit/iosVersionSync.test.ts --max-warnings=0` → exit 0。同一时刻 `npx tsc --noEmit` **exit 2**：7 条错误全部在 `src/ui/pages/ComicReaderPage.tsx`（6×TS6133 未使用声明 `gestureRef` / `liveLayerVisible` / `setLiveLayerVisible` / `curlSessionRef` / `texturedFramesRef` / `lastTexturedEpochRef`，1×TS2741 `ComicReaderSurface` 缺 `gestureRef`），属并行会话未收口的改动，不是 pin 改动引入；本轮没有改 `src/**`。上面「typecheck:ci exit 0」是更早那次运行的结果，保留但不再代表当前树。
- **Web 与原生本地产物（哈希一致）。** `npm run build:web` 首次因 Vite 配置打包阶段的嵌套 `spawn EPERM` exit 1；`npx vite build --configLoader native` exit 0，产出 `dist/`（`index.html` 9,752 B，SHA-256 `3D66FEC3…2502542`；主包 `index-Da_bYbc7.js`，`F9925D6C…472D04A`）。`npx cap copy ios` exit 0，`ios/App/App/public/` 与 `dist/` 的 `index.html` 和主包逐字节同哈希；两者分别被 `dist/` 与 `ios/.gitignore` 的 `App/App/public` 忽略，未新增 tracked 变更，无依赖安装。
- **DOUBLE/CURL 双槽纹理收口（封面感知）。** `ComicCurlSurface` 在 `config.mode === 'DOUBLE'` 时**所有** spread（含单槽封面）都走 `WebCurlGl.setSlotTexture`：按阅读顺序写真实位图，LTR 左/右 = 槽 0/1、RTL 反之，缺的邻槽留空由渲染器画纸面，不再把 legacy `front` 贴到左右两半；`setTexture` 仅留给 `SINGLE` 模式。由 `comicCurlSlotTexture.test.ts` + `comicCurlSurfaceSlots.test.tsx` 钉住；单次定向 Vitest 3 files / 80 tests passed，`typecheck:ci` 与 scoped ESLint exit 0。本轮 fresh `vite build --configLoader native` 与 `cap copy ios` 均 exit 0，`index.html` `604D12CA…`、入口 `index-DUZztlOW.js` `58CE48C0…`、`index-Brba4Btx.css` `A5D59739…` 在 `dist/` 与 `ios/App/App/public/` 逐字节同哈希（生成物均 ignored）。仍无 Xcode/native 运行与同状态截图，不声称像素级或原生真机一致。
- **视觉 CLI（本轮未执行）。** `npm run visual:parity -- run --flow onboarding`（其他 flow 同名替换；单步可用 `capture-android` / `capture-ios` / `diff`）。Android 侧需 `adb` + 已启动模拟器，iOS 侧需 `npm run serve:web`；产物在 `.tmp/visual-parity/`。没有本轮截图，不能据此声称像素级一致。
- **仍存的边界。** 本沙箱里直接跑 `node scripts/android-baseline.mjs verify` 会 exit 1：默认 Android checkout 的 `spawnSync git EPERM`（`git rev-parse` 起不来）。同一根因让**任何**由 Vitest 再起 `node` / `git` 的套件都拿不到子进程（`spawnSync` 直接返回 `EPERM`、`status = null`）：`tests/unit/androidBaselineVerify.test.ts`、`tests/unit/androidBaselineReadOnly.test.ts`、`tests/unit/iosVersionSync.test.ts`、`tests/parity/threeEndContract.test.ts` 这四个套件本轮**未执行**，不把它们的旧绿当作本轮结果。`verify` 这条路径**故意不吞**成「没有检出」的绿色跳过，所以本轮改用 `CIALLO_ANDROID_ROOT` 指到不存在的目录跑同一条命令：`Android 1.6.13 48df76026a · verified 515 reference files`，exit 0，stderr 只有 `note: pin cross-check skipped …`；即逐文件 sha256 与「无多余文件」两道判据覆盖 515 份快照，第 3 步 pin↔`build.gradle.kts` 交叉核对按契约跳过。pin 的版本号 / versionCode 另外用**不经过子进程**的两条独立证据核对：`sync-ios-version.mjs --check` 读 manifest 与 pbxproj 后 exit 0（`iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`），以及 `git -C ../novel-reader show 48df76026a:app/build.gradle.kts` 的 `versionName = "1.6.13"` / `versionCode = 275`（本 shell 里可直接跑；这两个值与 manifest 逐字相同）。`android-baseline.mjs check` 也 exit 0（515 hashed + 12 exemptions）。无 Xcode / macOS：Swift 未编译、未做 iOS 原生或真机运行、未做视觉/专有验收，MangaJaNai 模型仍不进默认 Web/IPA 包；不声称可发布。无 Git 写入、无真实用户数据、无外部操作。

## 一次更新

在 `IOS/` 下运行。默认读取同级的 `novel-reader/` Git 仓库，也可用 `CIALLO_ANDROID_ROOT` 指定其他 Android checkout。

```sh
node scripts/android-baseline.mjs status <Android提交或标签>
node scripts/android-baseline.mjs refresh <Android提交或标签>
node scripts/android-baseline.mjs verify
```

先用 `status` 看本次涉及的源码、资源、构建设置和 schema，再按受影响的用户流程切分工作。需要升级参考时，`refresh` 直接从指定 Git 提交读取源码。此时同一提交中可以放入 iOS 行为改动、验收结果和参考清单。

### 两个提交之间要改什么

`status` 只列 Android 文件。判断「这些改动落到 iOS 哪里、跑哪条测试」用 `parityScope`：

```sh
node scripts/parityScope.mjs <from> <to>          # 人读
node scripts/parityScope.mjs <from> <to> --json   # 给脚本用
node scripts/parityScope.mjs <from> <to> --strict # 有未映射/未验证项时退出码 2
```

它按 area 分组列出改动的 Kotlin 文件、iOS 归属实现（来自 `tests/fixtures/parityLedger.json` 的 `owners`），以及读该 Kotlin 原文的确定性测试（来自 `scripts/parityMatrix.mjs` 的 `TEST_COVERED`，未登记时按 `androidReference()` 用法兜底并标 `[discovered]`）。只读本地 Git：不 fetch、不改 index、不动 Android 工作区。`--android-root` 可指向其他 checkout，默认同级 `novel-reader/` 或 `CIALLO_ANDROID_ROOT`。

未映射、声明仍为 `gap`、或没有测试读取的文件单独列在 `ACTION REQUIRED`，`--strict` 下退出码为 2。区间为空时输出 `Nothing to do.`，退出码 0。

```
Android scope: 1d3b5ffe6c → a9c3baa454 (pinned reference a9c3baa454, 1.6.9)
production files changed: 37 · areas: 12 (..., ui/reader, ...)

AREA ui/reader (4)
  M com/example/ui/reader/TouchZones.kt
    iOS:   src/core/reader/touchZones.ts  src/ui/components/reader/TouchZoneEditor.tsx  ...
    test:  tests/parity/enumTablesParity.test.ts  tests/parity/kotlinEnums.test.ts
```

`MISSING`/`PORTED` 这类逐文件账目与四态数字仍由 `node scripts/parityLedger.mjs && node scripts/parityMatrix.mjs` 生成；本命令只读，不写任何文件。

## 双端验收

| 用户场景 | 两端共用的验收输入与结果 | iOS 原生验收 |
| --- | --- | --- |
| 本地导入、书架和续读 | 同一份 TXT 或 EPUB，章节顺序、正文、书签及恢复位置一致 | 强退重开后数据仍在，阅读器定位到同一段 |
| 漫画源批量导入 | 同一批脚本，展示相同的名称、版本和冲突，用户选中才安装 | 重开后保留启用状态，来源隔离，平台拒绝不安全请求 |
| 书源登录与站点验证 | 用同一登录脚本检查注册入口、真实登录状态和重开恢复。站点验证后用阅读请求确认会话可用 | 在原生验证窗口完成验证、取消和过期重试，确认 Cookie 只用于原站 |
| 下载与恢复 | 同样的中断点和损坏输入，已完成内容、重试状态及成品一致 | 真机验证后台、中断和恢复，记录系统调度差异 |
| 备份与互传 | Android 导出在 iOS 恢复，iOS 导出在 Android 恢复，去重与回滚行为一致 | 验证原生文件选择、本地网络权限和错误反馈 |
| 阅读器、书架和设置 | 同一份数据、字体设置、主题、视口和交互状态，核对截图和手势后的页面 | 记录保留的 iOS 设计、系统弹层和无障碍行为 |
| 阅读器触控分区 | 在翻页、滚动、竖排和漫画模式分别编辑并重新打开。空白区沿用该模式手势，显式禁用区拦住滑动。保存时确认面板和操作均可触达 | 检查触屏拖拽、缩放、阅读位置、卷页动画和跨章切换 |

优先复用 `src/core/` 的行为逻辑与场景数据，涉及 SQLite、文件、原生下载或系统服务时通过 `src/platform/` 适配。验收新场景时，尽量用同一份输入同时验证两端。界面测试从用户入口触发并断言可观察结果，书架与阅读器在空态、载入、成功和故障状态各取代表场景。

## Android 1.6.9 交接记录

参考版本为 `a9c3baa4540457888824d46a67454c90a9be9e59`，版本为 1.6.9，构建号为 270。应用启动会补齐 Room 15 对应的 SQLite 字段，旧 EPUB 会在打开时尝试补回排版。书架、底栏和阅读器的主要操作沿用 Android 的布局和控件关系，iOS 保留系统文件选择器和阅读界面的玻璃效果。

`parity/fixtures/readingRoundTrip.txt` 用于 Android 实际导入、WebKit 导入和续读、iOS 模拟器的 SQLite 重开检查。`parity/fixtures/comicSourceOffline.js` 用于 iOS 漫画源预览、安装、离线搜索与移除。原生模拟器检查接入 `native-ios.yml`，由 macOS runner 编译 Swift 并启动应用。每个场景的原生结果以该工作流产物为准。

本地导入的漫画源可离线执行。iOS 17 起，脚本、封面和章节图片接入同一个受限传输。应用内代理逐次解析并校验公网地址，使用已校验的地址建连。URLSession 校验 TLS、处理响应和重定向，受限会话关闭直连回退和原生共享 Cookie，拒绝通过明文 HTTP 发送登录凭据。iOS 16 与浏览器预览仍只开放离线执行。Android 1.6.9 对本地导入源的挑战响应保留原 HTTP 状态和正文，iOS 也采用这条规则。

联网接入前的全量本地验收通过 474 个测试文件、9,663 条用例。WebKit 验收覆盖 TXT 续读、CBZ 阅读、JSON 书源和本地 JS 漫画源。Android 1.6.9 的隔离调试包已在模拟器导入同一份 TXT，重启后书架仍能找到该书。macOS 工作流已加入受限传输检查，要求同一脚本成功通过代理发出公网 HTTPS 请求，并验证原生桥接拒绝回环目的地址。iOS 原生构建与设备验收仍待运行。

受限传输接入后，163 条定向用例、TypeScript、ESLint 和生产 Web 构建通过。WebKit 复验了本地 JS 漫画源与 CBZ 阅读两条流程。

书源管理可从本地导入的漫画源打开账号登录及脚本提供的注册链接，重开后显示已保存的登录状态。内置书阁提供站点验证和粘贴 Cookie 两个入口，使用阅读客户端验证会话后才保存 Cookie 与 User-Agent。WebKit 走通本地漫画源安装、登录及再次打开书源管理，也验证了书阁两种入口的切换和无效 Cookie 的提示。真实书阁验证及内置漫画站的验证结果需在 iOS 上确认。

便携备份以 Android 使用的 HTTP(S) URL 保存导入漫画源的收藏和书架封面。iOS 恢复时重新校验并绑定书源作用域。书源登录和备份阶段通过 164 条定向用例，同时通过 TypeScript、ESLint 和生产 Web 构建。测试覆盖登录态和过期处理、SQLite 导出、导入资源映射及越权地址拒绝。

### 阅读器触控分区

Android 的分区键由 `ReaderScreen.kt` 和 `ComicReaderConfig.kt` 定义。小说按翻页方式或竖排方向分别保存，漫画按阅读模式以及对应的方向、动画保存。旧配置只迁入对应的一组，旧版自动生成的滚动区恢复跟随阅读模式。iOS 的编辑器保留玻璃样式，使用同一面板承载保存和分区工具。

iOS 漫画阅读器与设置仓库共用 `src/core/comic/comicReaderConfig.ts` 中的配置和默认值。旧分区的迁移规则与小说共用 `src/core/reader/touchZones.ts`。修改配置时可用同一组输入核对 JSON 往返、模式切换和清除单个分区的行为。

下次相关源码改变时，Android 可运行 `:app:testDebugUnitTest --tests com.example.ui.TouchZoneSystemTest` 及设备测试 `TouchZoneInteractionDeviceTest`。本次 Android 原生跑过 20 条单元测试和 6 条模拟器设备测试。iOS 的 WebKit 流程复用 `parity/fixtures/readingRoundTrip.txt`，实际编辑并切换仿真翻页、滚动和竖排模式，从竖排选段打开查词与批注。手势测试分别验证可滚动区域、禁用区域、设置动作和现有翻页动画的接管。

本阶段通过 iOS 全量回归 485 个测试文件、9,860 条用例，另对最后一处漫画滚动区翻页调整跑过 1,443 条相关用例。TypeScript、ESLint、生产 Web 构建及小说分区、CBZ 阅读两条 WebKit 端到端流程通过。iOS 设备上的原生触控、缩放和系统返回手势仍待验证。

### 下载记录与恢复

Android 以 `ComicDownloadManager.kt` 和 `DownloadTaskEntity.kt` 定义 `download_tasks` 中的漫画行。iOS 沿用 `format = 'comic'`、章节描述和 `comics_<任务 ID 的 SHA-256>`，把旧 JSON 记录及迁移标记写进同一 SQLite 事务。SQLite 中已有的记录优先，清理旧文件中断后也不会恢复已删除的任务。漫画和小说各由自己的管理器恢复，归档导入、导出及撤销共用同一暂停入口。

相同请求发生网络中断时，iOS 后台下载尝试续用系统返回的断点数据，最多自动重试两次。需要改动下载状态或数据结构时，先核对 Android 的 `DownloadManager.kt`、`ComicDownloadManager.kt`，再运行 iOS 的 `libraryContentServices`、`downloadWorkerPersistence` 和 `nativeBackgroundDownloads` 定向用例。[Apple 的下载恢复文档](https://developer.apple.com/documentation/foundation/pausing-and-resuming-downloads)

Android 1.6.9 模拟器用 `UnifiedDownloadLifecycleDeviceTest` 写入数据，结束进程后验证历史、暂停进度和删除记录后的书架文件，再用 `ComicLocalImporterDeviceTest` 验证续用已经下载的页面。iOS 平台服务测试用同一数据库重建管理器，验证恢复暂停进度、只请求缺失页面、落盘后可读，以及删除任务后保留已下载的书籍。iPhone 后台 URLSession 的断网、系统重启任务和系统终止场景仍待原生验收。

### 备份设置与书号迁移

`PortableSettings.kt` 定义缺段与显式空段的区别，以及漫画单书设置和续读键的迁移规则。iOS 保留接收端缺段对应的设置，只在替换导入时恢复神回展示设置，并按接收端书号重写可识别的漫画配置。iOS 的替换范围仍遵循备份界面的类别选择。例如只替换资源时，字体大小等阅读设置会保留。相关用例在 `portableSettingsParity`、`nativeArchiveSettings` 和 `nativeArchiveExportSettings`。

### 删除书架内容

`BookRepository.kt` 先取得小说、漫画的下载控制，再停止关联写入，最后进入书库事务。iOS 的 `createBookDeletionDownloadGuard` 使用相同顺序，并在删除前将未完成任务暂停，避免网络恢复后重新入队。历史记录与已读统计独立保留。SQLite 事务负责清理书目、章节、批注等关联数据，提交后再清理本地文件。

iOS 的阅读进度、书架和归档共用 `src/core/data/contentMutationGate.ts` 的同一把锁和进度版本号。恢复备份会使旧的延迟写入失效，新的阅读进度可以继续保存。

Android 1.6.9 模拟器验收使用实际 TXT 文件，验证撤销后文件仍在，以及提交后重启时书架和磁盘结果一致。`BackendImportSafetyTest` 验证保留阅读记录和清理书签、划线。iOS WebKit 验收走通单选撤销、两本书到期删除以及未选中的书仍可见。

iOS 的 `shelfDownloadDeletion` 使用真实 SQLite 和应用文件适配器验证等待下载写入、保留历史、失败后重试，以及 SQL 提交后才清理文件。`downloadWorkerPersistence` 同时运行相关和无关的小说任务，验证只停止相关任务。

### 书架分类、导入和 3D 停位

按 `MainActivity.kt` 保持应用会话中的当前书架分类，实现涉及 `appStore.ts` 和书架入口。列表和 3D 仍沿用原有的视图偏好。`ArchiveShelf.kt` 定义 3D 停位的生命周期，书目刷新保持现有停位，重新进入分类时按记住的书定位。循环展示的多个画面副本共享同一本书的语义，读屏只访问当前书及相邻书。

iOS 从书架导入时会在写入书目时应用选中的分类，复用对应 `BookImportBatch.kt` 的批次规则，逐文件处理并汇总失败。导入进度与结果沿用 iOS 玻璃弹层。系统文件选择器的单文件读取错误由原生桥接传入批次结果。

Android 1.6.9 模拟器从指定分类同时选择 TXT 和空文件，实际返回成功一项、失败一项，切到统计页再回来仍显示该分类的书。WebKit 流程使用同一份 TXT 样本，覆盖批次中间有失败、分类归属、3D 增量刷新及阅读后返回原书。该场景纳入 `reading-flow.spec.ts`，Swift 文件选择器和 iPhone 上的 VoiceOver 仍待原生验收。

### Android 1.6.9 实物归档往返

Android 1.6.9 的归档头仍使用协议 schema 13，实际数据行包含 Room 15 的排版、竖排方向、划线位置和样式。iOS 在 `portableFormat.ts` 集中定义归档读写使用的列，旧归档可以缺省这五列，新归档中的值会随书籍和标注一起保存。Android 路径的别名只有在归档清单中有相应文件时才会重新绑定。

Android 模拟器用 `PortableArchive.export` 生成的归档纳入 `parity/fixtures/android169-library.ciallo`。iOS 真实 SQLite 恢复 TXT 和一页本地漫画，并验证竖排、书签、划线定位、分类、阅读记录、整册神回及重复导入。iOS 的归档代码生成回传数据后，Android 1.6.9 模拟器再次导入，书目、漫画图片、标注和历史通过检查。ZIP 文件在测试宿主处理，Swift ZIP 实现和 iPhone 互传尚待验收。

回传时 Android 1.6.9 把本地漫画分配为书号 `5`，保留的神回仍使用发送端的 `local_3`，因此无法按新书号读到该标注。iOS 接收端会同时重新绑定整册神回的书号和锚点，并在导出前检查关联书籍的隐私。Android 基线保留用于复现此差异。

### 漫画神回

Android 以 `ComicReaderScreen.kt` 和 `OnlineComicReaderScreen.kt` 提供阅读器入口，`GodReaderBinding.kt` 负责从当前原始页构造请求。本地漫画整册使用 `local_<书号>` 和书号锚点，在线漫画使用 `书源::漫画` 和书源章节 ID。iOS 使用 `GodMomentRequest` 连接同一个阅读器和 `GodMomentSheet`，在线封面复用阅读器的图片请求与鉴权。统计、排行榜和目录从同一个 SQLite 神回表读取。

封面在设备文档目录保存，SQLite 提交后才显示保存成功。备份包含合成封面。相册原图仅保留在选图设备，接收端可以使用合成封面。PNG 与 Android 合成封面的 JPEG 都可读取。修改标识、保存或图片选择时，核对 `godMomentRepository`、`archiveExporter`、`portableArchiveAndroidRoundTrip` 以及 WebKit 的神回流程。

Android 1.6.9 模拟器实际导入两页 CBZ，从第 2 页打开神回，选择第 1 页后保存，当前阅读页保持为第 2 页。Room 写入的整册锚点和封面路径均已读取验证。iOS 的原生工作流已加入 WKWebView 合成、文档目录落盘、SQLite 回读和图片像素尺寸检查，结果以 macOS runner 为准。

WebKit 验收覆盖 CBZ 的当前页默认选择、修改封面、编辑后读回、相册文件的裁剪和排行榜里的合成封面。在线验收用固定的 MangaDex 响应，通过发现页和目录进入生产阅读器，验证第二页实际像素、保存后的神回章节卡，以及从排行榜打开对应章节。正式站点的登录态和 iPhone 系统相册仍待设备验收。

本地漫画的上一本和下一本按最近阅读排序，在同一阅读路由切换。iOS 只在可访问的书架范围内选择相邻卷。换卷时旧阅读器立即卸载，晚到的翻页回调不会写入新卷。相邻卷排序、锁定分类过滤和切换期间的进度隔离由 `localComicAdjacentVolumes` 验证。

### 小说范围批注

Android 的 `ReaderTextCoordinates.kt` 定义章节原文坐标到显示坐标的换算。iOS 的横排、滚动和竖排使用同一个 `toReaderMark`，读取 Room 兼容的 `startOffset`、`endOffset` 和 `markStyle`。已有精确坐标的批注可以区分重复段落。旧批注只有在选段能唯一匹配正文时才定位。滚动长章分块会保留各块的章节起点，避免跨分块的换行影响定位。

「书签与批注」按 Android 的顺序展示范围批注和书签。点批注回到正文原处，也可以直接删除。选段窗会保留上下文供用户调整范围。iOS 在 SQLite 接受写入后关闭选段窗，换书或恢复归档期间的陈旧写入会被拦截。

Android 1.6.9 模拟器在 TXT 的第二处 `AnchorWord` 保存下划线。Room 中该行的起止坐标为 `40–50`，第一次出现的起点为 `10`。从批注列表点它会回到正文。集中验收入口是 `readerRangeAnchorRegression`、`readerScreenLogic`、`readerAnnotationsSheet` 和 `reader-annotations.spec.ts`。

WebKit 用实际导入的 TXT 验证了竖排选中第二处重复正文、保存下划线与笔记、在横排滚动和覆盖翻页中定位到同一处，以及删除后正文和列表同步更新。iPhone 上的原生选区手柄与键盘交互仍待验证。

### EPUB 正文排版

Android 的 `BookSpanLayout.kt` 定义格式标志到横排样式的转换，`ReaderPagination.kt` 按实际视觉行分页。iOS 的横排滚动、当前页和跨章预览共用 `bookSpanLayout.ts` 的显示坐标及 `bookSpanCss.ts` 的样式转换。分页按同一组样式测宽，缓存键包含样式片段。长段落可逐行分页，分块时保留完整的插图标记，批注下划线与正文删除线也能同时显示。

两端共用 `parity/fixtures/epub-formatting-parity.epub`。Android 1.6.9 模拟器完成实物导入并打开正文，从 Room 读回两章的格式范围。WebKit 的 `epub-formatting.spec.ts` 通过书架导入同一文件，检查横排滚动、覆盖翻页、跨章切换、插图解码和正文的计算样式。两端字体度量由各自排版引擎决定，iPhone 上的精确断页和字体显示仍待实机验收。

### 漫画翻译与恢复

Android 的 `TranslationCoordinator` 和 `ComicReaderCore.kt` 定义逐页翻译状态。iOS 的本地和在线漫画共用 `ReaderTranslationSession`，分页与连续阅读都从预载窗口确定当前页。当前页显示识别、翻译和排版阶段，后台页面静默工作。可重试错误保留原图并提供就地重试，配置问题直接打开翻译设置。阅读器和设置面板订阅同一份 OCR 模型进度及失败原因，模型就绪后继续当前页。

`MangaTranslationRuntime` 将识别结果与译文分开缓存，切换引擎可复用识别结果。部分译文会显示并保留重试入口，备用引擎的结果也会标明切换原因。派生译文缓存按引擎、模型和原文语言区分，AI 的译名表与译文缓存还按书隔离。清理时先结束旧任务，再清理磁盘与句子缓存。

`parity/fixtures/manga-translation-parity.cbz` 用于 Android 1.6.9 模拟器实物导入，以及 iOS 阅读器挂载测试。Android 离线开启自动翻译后，当前页显示 OCR 模型下载失败，点提示可返回翻译设置。iOS 定向测试覆盖失败与恢复、切章取消、部分译文、按书隔离及缓存清理。macOS 原生探针用相同的 Android ONNX 模型、真实 iOS 图像输出和本地假翻译响应验证运行时。原生探针的执行结果以 macOS runner 为准，真机上的模型下载与正式服务联调仍待验收。

### 神回排行榜设置与验收

Android `MainActivity.kt:1265` 提供独立设置页，`:1360` 从排行榜打开设置并定位到神回分区。iOS 共用底栏设置与独立 `settings` 路由的设置组件。排行榜打开独立设置时保留返回栈，修改陈列方式后回到原排行榜。`reading-flow.spec.ts` 从真实导入的漫画创建神回，验证封面、陈列方式的修改和两次返回的目的地。

Android 1.6.9 模拟器实测从排行榜进入设置、选择唱片架和返回。该版本的自动滚动落在相邻的隐私分区，向上滑动后可找到神回样式。iOS 用分区元素作为滚动目标，独立设置的返回按钮保持可见。

从神回排行榜进入在线漫画目录时，两端按书源与漫画 ID 查找收藏，用它补回作者和封面。iOS 沿用收藏隐私限制。`god-moment-online.spec.ts` 用固定来源响应创建收藏和神回，从排行榜跳转后检查实际封面像素、作者和章节位置。单元测试覆盖不同书源使用相同漫画 ID 的情况。

备份设置对拍通过 `applyNativeArchiveSettings` 写入真实 SQLite，断言资源路径、布尔值、整数、浮点数和设备私有字段的最终记录。例外清单保留可直接定位到 Android 1.6.9 源码的行号。

归档分批验收从旧 SQLite 数据库执行应用启动的同一套迁移，再检查 600 章按序往返，排版和书写方向随正文保留。iOS 导入弹窗的三个英文补充文案保存在 `locale.ts`，Android 共用词表继续逐条核对。

WebKit 从竖排正文选段后点击查词，验证词典收到选中的文字。竖排朗读高亮在关闭跟随或打开选段时隐藏，条件与 `ReaderScreen.kt:1510` 一致。

本轮完整测试通过 496 个文件、10,028 条用例，类型检查、ESLint 和生产 Web 构建通过。Android 1.6.9 参考快照通过 511 个文件的完整性核对。

### 3D 书架开书与回程

Android 的 `ArchiveShelf.kt` 和 `WenkuVolumeFlight.kt` 定义起飞条件、书架让位和阅读交接。iOS 的书身和时间轴共用 `core/wenku/volumeRender.ts`。静止槽位的左上角进入同一套绘制几何，入口涵盖点书与点选中书名。漫画、未解码封面和减少动效走直接开书。连点时先记住选书，再检查开书锁。

iOS 解析应用内的本地封面，并把有界快照留给当前飞行和同一本书的回程。覆盖层抵达 `.78` 时保持满屏，等阅读器完成本地加载后再淡出。阅读器的共用返回入口在封面盖住正文后切到书架，同时跳过普通页面入场动画。回程用完即释放快照，分类重新上锁后直接返回。

没有原始封面的 TXT 与 Android 1.6.9 的 `ArchiveShelf.kt:280-295` 一致：`generateShelfCover` 在 `ShelfCoverStore` 里先作为 **`placeholder = true`** 的条目顶上（源码注释：「解码还没回来：先给一张生成封面顶上，真封面到达后由上面的分支替换」），真封面光栅化成功即被 `rasterizeShelfCover` 的结果替换。没有 `coverUrl` 的 TXT 永远等不到这张真封面，于是这条占位条目就是 3D 书身 `art.cover`（`covers.get(volume.id)`）实际用的那张图，起飞时交出去的也是它。iOS 的对应实现先在槽位里找已解码的 `<img>`，找不到就用书架**同一份** `generatedCoverPlan` 生成有界自包含 SVG data URL（`generatedCoverImage`）。两条来源共用同一个封面面和书脊包裹，回程复用同一份请求，因此同一张面图在去程与归位上是逐字节相同的。阅读内容不受影响：生成的只是封面贴图，正文仍由导入的 TXT 提供。

`volume-flight.spec.ts` 保留三条用例：真实 EPUB 的起飞与归位、减少动效不起飞、以及这条无原始封面的 TXT。第三条断言书架上确实没有 `<img>`、画的是印刷封面，起飞贴图是 `data:image/svg+xml`（非 blob），书脊包裹用的与封面面是同一条 URL，SVG 里含书名且能解码成竖版有界位图，正文照常出现，归位沿用同一张面图。前两条另在前进交接点（`.78`）量一次封面面的屏幕矩形，要求四边盖满视口、纵向严格居中；横向中心比视口中心右移 `2 × 缩放`，这是 Android 的既有几何（`ShelfVolumeRender.kt:156` 用未夹取的厚度反解 `ox`，`:325` 的绘制用 `coerceAtLeast(2f)`），不是 iOS 偏差。减少动效那条同时核对书架的 `data-reduce-motion` 与 `matchMedia`，确认偏好真的被两个消费者看到。

更新这条链路时，先对照 Android 的 `ArchiveShelf.kt`、`WenkuVolumeFlight.kt` 和 `MainActivity.kt`。用 `parity/fixtures/volume-flight-parity.epub`（书名「整卷飞行验收」，两章，含 `cover.png`）或 `parity/fixtures/readingRoundTrip.txt`（四行，两章）从文件选择器导入，在 Android 模拟器与 `volume-flight.spec.ts` 检查封面、前进、回程和直接打开的条件。iOS 的整卷飞行用 SVG 绘制：卷身透视由 `planVolumeDraw` 输出的 `matrix` 做 shear/scale，曲面细分比 Android 的逐顶点网格平。**Android 侧现有两段 1.6.9 实测录屏**，都在固定的隔离调试包（`a9c3baa`，versionCode 270）上以 root 采集，仅留在本轮临时目录、未纳入仓库：`volume-flight-android169.mp4` 走上面的 EPUB，`volume-flight-txt-android169.mp4` 走同一份 TXT。两段均为 540×1200、约 6.2 秒（126 和 130 帧），按 0.3／1.6／3.0／4.2／5.2 秒抽样取帧核对可见完整链路：从 3D 书架停位起飞、整卷封面满屏、落到 `第一章 静止的星图` 或 `第一章 相遇` 的正文，再从同一槽位回程归架；TXT 那一段的书身用的是不带原始封面的生成封面，与书架上的贴图一致。这两段录屏**不能替代也不再等同于 `evidence/r14/` 的旧证据**：`evidence/r14/flight.mp4` 与同目录 `flight-log*.txt` 录制于 2026-11-08，早于当前固定的 1.6.9 参考（`a9c3baa`，2026-11-26），且三份日志的 tag 只有 `WenkuFlight`（平面书架的封面飞行），不含 `WenkuVolumeFlight` 的记录，本来就证明不了这一版的整卷飞行流程，仍按已废弃处理。新录屏的局限同样要写明：仓库里没有随录屏归档的 `WenkuVolumeFlight` 日志，帧间隔只来自模拟器录屏采样（平均约 20 fps），既不代表真机帧率，也没有覆盖减少动效和直接开书两条分支；需要长期留证时，应在模拟器上按本段步骤重录，并把 logcat 与两段录屏一起归档。iOS 侧至今没有整卷飞行的原生证据，iPhone 应用里的 WKWebView 帧率和视觉效果仍需在原生设备上测量。

### 发现页详情与本地封面交接

`DiscoverNovelDetails.kt:36/46` 的键链路已在 iOS 落地：`local` 由下载成功后重查的 `localNovel(book)` 给出，`flightKey = local?.id?.toString()`；`NovelBookUi.kt:80-82` 用该键登记封面矩形（`WenkuFlightSources.put(…, boundsInRoot())`）、`:100` 登记已解码贴图（`WenkuCoverSnapshot`），起飞处 `:312-321` 再以 `flightKey != null && bounds != null` 守卫 + `radius = 12.dp` 调 `WenkuFlightBridge.begin`。iOS 侧同构：`DiscoverNovelDetails.tsx` 传 `String(local.id)`（未下载为 `null`），`LibraryPage.tsx` 的 `NovelCover` / `NovelDetailContent` / `NovelDetailSheet` 带同一道守卫与同一个 `12` 半径，并保持「先 `begin` 后 `onRead`」。

键必须是**本地书 id**：同一本已下载的书在详情刷新后复用同一条矩形与贴图条目，从而不重放飞入；`taskId` 与 `book.id` 都不在同一空间，换键等于重建条目。

仍存两处 per-route 差异：共享桥 `WenkuFlightBridge` 没有 `WenkuVolumeFlightBridge` 的 `awaitIdle`，无法表达「等飞行起画再切路由」；Kotlin 的 `close { … }` 由 sheet 内部先收起，React 的收起在调用方 `onRead` 里，因此 `begin` 早一个事件循环（键与几何都不依赖收起时机）。静态对拍见 `smallImageAndDomainParity`（Kotlin 两处守卫、iOS 同守卫、调用顺序）与 `novelImageAndBookUiParity`（`NovelCover` 形参与登记守卫）。上一轮写的「运行时路由未观测到」已过时。2026-11-27 的真实 WebKit 运行先后暴露并修掉了两处阻塞起飞的生产缺陷，证据是 `.tmp_logs/e2e-discover-cover-run{1,2,3}.log`、`.tmp_webkit_proof/20261127-143228/`（`run.log`、`probe/diag{2,3,4,5,6,8,9}.log`）与 `.tmp_logs/tsc-*.txt`：

**① 陈旧锚点。** `.lib-sheet-in` 只把 `translateY(100% → 0)` 写进 `transform`，`wenkuAnchor` 的 `ResizeObserver`/`scroll`/`resize` 一个都不触发，登记表里留的是抽屉还在屏幕外的那一帧（`top ≈ 874.92` 对实测 `278.27`，与观测到的 596px 偏移同源）。现在 `NovelDetailSheet.read()` 在 `take` **之前**用 `panel.current.querySelector('.lib-detail__cover .lib-cover')` 实测一次 `getBoundingClientRect()`，有效则写回同一 `flightKey`；量不到（未布局、已卸载、0×0）时不覆盖已有值，仍走原 `bounds === null` 分支。只加这一次实测，没有新增常驻观察器或全局监听。

**② Dock 遮挡。** 三轮 `run1/2/3` 都停在 `spec.ts:628` 的指针自检，命中链依次是 `nothing`、`path`、`path < svg.wenku-icon < span.app-tabbar-icon < button.app-tabbar-item`。几何为按钮 `y 794–838`、`.app-tabbar-shell` `y 776–852`。逐个排除后：把 `.lib-sheet-backdrop--novel-detail` 抬到 `z-index: 9999` 仍失败，`.lib-sheet__actions{z-index:200}` 也失败，而 `.discover-page{position:static}` 或 `{z-index:130}` 才让按钮可点。在裸 WebKit 上用标记元素验证了成因：`position: fixed; z-index: auto` 的宿主会建层叠上下文（宿主内 `z=9999` 仍输给宿主外 `z=400`，绝对定位宿主则不会），所以抽屉再大的 z-index 也只能在同一层里排序。修法照 `DiscoverPage.Sheet`/`ReaderSheet`/`DownloadCenter` 的既有做法，把同一棵 backdrop 树 `createPortal(…, document.body)`，并保留只作用于本组件的 `.lib-sheet-backdrop--novel-detail { z-index: 120 }`（120 > Dock 100，< `WenkuFlightOverlay` 1100，< toast 2000）。

**最终源码已端到端通过。** 上面两处修法都在生产代码里，不再有注入副本或改 `z-index` 的试验：`LibraryPage.tsx` 的 `NovelDetailSheet` 直接返回 `createPortal(…, document.body)`，层级由 `styles/library.css` 的 `.lib-sheet-backdrop--novel-detail { z-index: 120 }` 给出 —— 120 高于 Dock `.app-tabbar-shell` 的 100，低于 `.wenku-flight-overlay` 的 1100，起飞的封面仍画在抽屉之上。在这个版本上只跑了 `tests/e2e/discover-novel-cover-flight.spec.ts` 一条用例，真实指针点击（`locator.click()` 连同 `pointerReach` 命中测试，无 force、无键盘绕行），结果 `ok 1 [iphone-14-pro-webkit] … (19.1s)` / `1 passed (19.7s)`；构建与产物都在隔离的临时目录与专用端口上，仓库 `dist/` 未动。通过即代表：下载与阅读两个按钮都能被指针点到（不再命中 Dock）；起飞首帧的 x 与 y（连同对边）与点击那一刻屏幕上可见的 `.lib-cover` 相差不超过 `DEPARTURE_TOLERANCE_PX = 3`；贴图是详情页那张 240×320 封面（`COVER_WIDTH/HEIGHT`，与 EPUB 内嵌的 180×240 区分）；末态路由落到 reader 且首章 `CHAPTER_ONE` 可见。`npm run typecheck:ci` 干净，作用域 lint（`eslint src/ui/pages/LibraryPage.tsx --max-warnings=0`）也无输出，`createPortal` / `WenkuAnchorRect` 的未使用报错随本次改动消失。历史失败留一行底：portal 之前 `run1/2/3` 都停在 `spec.ts:628` 的指针自检、指针命中 Dock（见第 ② 条）。边界照旧：只证「发现页详情 → 已下载本地书 → 阅读器」这一条路，只在桌面 WebKit + iPhone 14 Pro 视口上跑，**未覆盖其它路由，也没有 iPhone 真机或模拟器证据**。

### 维护要点（合成语音、触感与自定义分区）

- **合成语音走私有文件，不走 HTTP。** 缓存键是逻辑路径 `cache/reader-speech/clip-*.mp3|.wav`（Capacitor `Directory.Data`）。`createWebSpeechClipPlayerPort({ readClipFile })` 读字节 → 按内容判 MIME（`RIFF…WAVE`→`audio/wav`，`ID3`/MPEG 同步→`audio/mpeg`）→ `createObjectURL` → `audio.src`；每段恰好一份 lease，替换/开失败/`release()` 均撤销且幂等，迟到的异步结果按 generation 丢弃。旧写法 `audio.src = path` 会请求 `https://<app>/cache/…` 这条虚构资源，现已不再发生。
- **真 Chromium 播放头已实测**：`currentTime` 0→446→1200 ms 单调推进并 `ended`，真实 AAC/M4A（588 ms）同样播完，整条链路只发 `/`、`/assets/index-*.js` 与 `blob:`，没有一次 `reader-speech` 请求；`--repeat-each=5` 五次同样通过。
- **Windows WebKit 的 HTTP/Blob 分界**：同一段 MP3 走 HTTP 能解码并推进播放头，`blob:` 与 `data:` 都报 `MediaError.code 4`，连 `<img src=blob:…>` 也失败 —— 是缺 blob 媒体加载器，不是缺编解码。所以 `speech-clip-webkit.spec.ts` 把时长断言做成能力门：能解码就要求 `|durationMs − 250| ≤ 30`，不能解码只记 `webkit-blob-decode-unavailable` 注解。**Mac 上的 opt-in 复跑（`PLAYWRIGHT_EXTRA_BROWSERS=chromium` + 真实 Chromium 路径，以及 macOS runner 的 WebKit）仍待执行**，Windows 这一侧不下解码结论。
- **前台 ack 是播放的唯一入口。** `foreground.start(session)` 必须在微任务里回调 `TtsManager.serviceStarted(session)`（≙ Android `TtsPlaybackService` 的 `onStartCommand`）；缺了它 `preparing` 永不复位，面板停在「正在准备语音」、一次合成都不发。`createListeningForegroundPort` 另有三层陈旧守卫（实例身份、`pending !== session`、`ownsService` 复查），`stop()` 会取消在飞 ack。见 `tests/unit/listeningHostForeground.test.ts`。
- **下一段预开只在宿主声明能力时生效。** `prepareNextPlayer`/`takePreparedNext` 以 `players.supportsPreloading === true` 为前提，提前开的第二个播放器被 claim 一次、复用已解析时长；无此能力的适配器行为逐字节不变。移植里没有 `setNextMediaPlayer`，**不宣称原生 gapless**，只是把「一次 clip 一次 open」的边界写清楚（`tests/unit/ttsManagerNextPlayer.test.ts`）。
- **触感开关与运行时已接线。** `haptics_enabled` 落在 `appStore`（乐观写入 + 后台持久化 + 启动水合），`App.tsx` 把它喂给 `MotionProvider` 并同步 `HapticsGate.enabled`；设置页改为调 `setHapticsEnabled` 后无条件 `haptics.perform('SELECTION')`，不再用 iOS 从不实现的 `navigator.vibrate`。漫画阅读器与裁切面板的 `VIRTUAL_KEY` 映射到 `LIGHT`，边缘反馈按「本次才贴边」+150 ms 节流。以上只证明调用到达 `@capacitor/haptics`，**没有测到硬件振动**，Taptic 实际输出仍需真机。
- **自定义分区翻页预览有测试兜底。** `tests/unit/customZonePageTurnPreview.test.tsx` 7 例：COVER/SLIDE/FADE 的预览本来就是好的（此前文档说缺，属陈旧描述），真正缺的是 SIMULATE 分支的预览；另有取消后状态卡在 `-width`、`reduce-motion` 未生效、预览与新拖拽相互干扰三处偏差一并修好。基线为 5 失败 2 通过，其中 2 条正是既有的 COVER 行为，现作为回归保护保留。

本轮没有跑 OS 编译，也没有新增 Android 或用户文件改动。

### 维护要点（1.6.9 收口后的共享接缝）

- 备份快照按真实 mtime 排序。`src/core/backup/autoBackupStore.ts` 的 `snapshotEntries` 逐条读 `FileSystemApi.lastModified()`（iOS 侧是 `src/platform/ios-native/index.ts` 的 `Filesystem.stat().mtime`，毫秒），宿主没有该能力才退回文件名反解，单条失败记「时间未知」并排到末尾。`prune()` 见到未知时间即整轮不删，`MAX_KEPT = 3` 不变。改排序或清理前先跑 `npx vitest run tests/unit/autoBackupMtimeOrdering.test.ts`。
- 本地导入的 JSON 书源走同一条运行期路径。`src/ui/pages/SourceManagementPage.tsx` 只做 `file.text()`，解析、去重、落库交给 `createSourceManagementIo().importSourceFromUri`（`src/ui/sourceManagementRuntime.ts`），成功或失败文案由 `reportImportStatus` 消费一次后清空并 `loadAll()`。回归 `npx vitest run tests/unit/sourceManagementFileImport.test.tsx tests/unit/appSourceAssembly.test.ts`。
- `.zip`／`.txt` 按内容分流。`src/platform/localBookImport.ts` 先用 `recognizeBookMarkup`（`src/core/data/markupBookImporter.ts`）判定，改名成 `.zip` 的 EPUB 仍走 EPUB 解析，HTML 冒充 `.txt` 进标记解析。新增格式先给嗅探器加分支，回归 `npx vitest run tests/unit/localBookZipRouting.test.ts`。
- 选段查词只有一条实现。阅读器与在线阅读器都从 `ReaderSelectionSheet` 的 `onDictionary(excerpt)` 进入，词典面板只取 textarea 里真实选区的 `queryFromSelection`（`src/ui/reader/readerDictionarySheet.ts`），无选区就禁用。回归 `npx vitest run tests/unit/readerDictionarySheetSelection.test.tsx`。
- 取消分类保护会撤销该分类的一次性解锁。`src/core/privacy/privacyService.ts` 的 `setCategoryProtected` 先落库、成功后才删本分类授权，`revokeCategoryAccess` 用于分类删除，两者都不碰其它分类与收藏。回归 `npx vitest run tests/unit/privacyService.test.ts`。
- 手动裁边默认整幅。`DEFAULT_CROP = [0, 0, 1, 1]`（`src/core/comic/comicReaderSheets.ts`）与 `ComicReaderSheets.kt` 的初值、重置值一致，用户已保存的显式裁边（含旧版本写入的 0.06 边距）原样沿用。回归 `npx vitest run tests/unit/comicCropDefaultParity.test.tsx`。
- MangaJaNai 的手机端契约冻结在脚本里。`python scripts/mangajanai-parity-fixture.py --check` 只读固定提交 `a9c3baa` 的 `MangaJaNai.kt`／`MangaJaNaiTiles.kt`／`MangaJaNaiRuntime.kt` 与 `app/src/main/assets/comic_enhancement/janai-span-mobile.onnx`，复算 `parity/fixtures/mangajanai-span-mobile.parity.json`。脚本不装包、不下模型，`recordedWith` 记 Windows 上的纯 CPU `CPUExecutionProvider`（onnxruntime 1.29.0），三条非方形小图 `tile-24x32`／`tile-40x24`／`tile-19x27`，比较用 `atol 1e-4`／`rtol 1e-3`。这是对 Android 手机 NCHW 输入契约的复算，与 iOS 原生推理结果无关。
- 图片级 fixture 钉住同一张手机模型。`python scripts/mangajanai-parity-fixture.py --image` 写出 `parity/fixtures/mangajanai-span-mobile-image.parity.json`，`--image --check` 在 Windows 纯 CPU（`CPUExecutionProvider`，onnxruntime 1.29.0）上复算一张 180×140 合成页的四块 tile、48 个混合样本与页面摘要，fp32 样本用 `atol 1e-4`／`rtol 1e-3`，8 bit 混合样本用 `atol 1`，`--emit-tiles` 输出二进制留给 Mac 侧的运行时桥接，Mac 尚未执行。
- 内置 ORT 1.24.2 同时服务漫画翻译／OCR 与 MangaJaNai 手机档。`ios/App/App/Plugins/ReaderMangaModelsPlugin.swift` 用 `ios/App/onnxruntime-swift-package-manager/` 的 1.24.2 源码包给 det（960×960）／rec（320×48）／bubble（1472×1472）建 `ORTSession`（`session(_:_:)`），MangaJaNai 手机档另用同一包的 `ORTEnv`／`ORTSession` 建 1×3×176×176 → 1×3×352×352 的 span-mobile 会话（`openSession(_:)`，mobile 与 full 各占一个 slot）。
- **MangaJaNai 两档在 iOS 上的真实状态（2026-11-28 更正）：手机档与完整档的 JS 侧与原生侧都已接线；两档都还没在 macOS 编译，模型默认不进包，因此真机上仍不会出增强图。** 原句写「完整版只有原生方法、JS 未接线」，已被下面 **Full** 那一条的 grep 结果推翻（`Select-String -Path src/platform/ios-native/*.ts -Pattern 'mangaJaNaiFullStatus|commitMangaJaNaiFullModel|enhanceMangaJaNaiFull'`）。
  - **Mobile（`MANGAJANAI`）**：`createAppComicLoader`（`src/platform/raster/comicLoader.ts:53`）由 `ProductionComicSurface.tsx:77` 与 `LocalComicReaderRoute.tsx:120` 装配，默认增强缝是 `createMobileMangaJaNaiEnhancer({ fs })`，`fs` 必须是 iOS 的 `Directory.Data`（== `Documents`，见 `src/platform/ios-native/index.ts` 的 `FilesystemApiAdapter`）；原生侧找不到作业目录就不会成功。桥只在主线程：worker 走 `processor.worker.ts` 的 `enhance` → `enhanced`/`enhanceFailed` 消息往返，`processor.ts` 在主线程调注入的 `enhance`（worker 自身不 import 任何 ios-native 模块），失败以真正的异常结束、不把原图当增强结果，因而 `comicPageLoader` 的 `failedFallback` 只显示原图且**不写内存/磁盘缓存**（`diskEligible()` 只放行 ANIME4K／WAIFU2X／SUPER_RES，Mobile 成功后也不落盘 —— 这是刻意的，不是漏接）。
  - **原生暴露**：`ios/App/App/Plugins/ReaderMangaModelsPlugin.swift` 注册 `mangaJaNaiMobileStatus` 与 `enhanceMangaJaNaiMobile`（另含 `mangaJaNaiFullStatus`／`commitMangaJaNaiFullModel`／`enhanceMangaJaNaiFull`），`ios/App/App/ReaderBridgeViewController.swift:14` 以 `bridge?.registerPluginInstance(ReaderMangaModelsPlugin())` 注册。模型只认两个固定路径（bundle `public/comic_enhancement/janai-span-mobile.onnx` 或 `Documents/mangajanai/janai-span-mobile.onnx`），先比 **1,673,288 字节**再比 **SHA-256 `718b8670…a2a7b`**，符号链接与非普通文件一律拒绝；`available` 是摘要校验结果，不是"文件在不在"。
  - **模型可用性（本机实测）**：`public/comic_enhancement/` 在仓库里**不存在**，`dist/comic_enhancement/` 也不存在，因此默认构建与默认 IPA 都不含模型，Mobile 档在真机上仍显示「增强不可用 · 已保留原图」。本机 Android checkout `../novel-reader/app/src/main/assets/comic_enhancement/janai-span-mobile.onnx` 实测 `bytes=1673288`、`sha256=718b8670…a2a7b`，与 pin 一致，可直接作为本地装载源。
  - **Full（`MANGAJANAI_FULL`）**：**2026-11-28 更正 —— JS 侧已接线。** `src/` 里现在能找到全部三个符号的调用点：`src/platform/ios-native/mangaJaNaiFullModel.ts:116` / `:121`（桥接口声明）与 `:193` / `:198`（真正调用 `mangaJaNaiFullStatus` / `commitMangaJaNaiFullModel`）、`src/platform/ios-native/mangaJaNaiNative.ts:128`（桥接口声明）与 `:578-581`（`callFullEnhance` 里校验并调用 `enhanceMangaJaNaiFull`）、`src/platform/ios-native/nativeMangaJaNaiFullProbe.ts:99` / `:101`（接口）与 `:387` / `:405`（调用）；完整档的模型安装入口是 `prepareMangaJaNaiFull()`（`mangaJaNaiNative.ts:425`，面板 `ComicSettingsImageTab.tsx:291` 显式触发），`runMobileMangaJaNaiJob`（`:596`）按 `mode === 'MANGAJANAI_FULL'` 走 `enhanceMangaJaNaiFull`。`comicImagePipeline.ts:1082-1086` 的 `applyToning` 对两档都抛「MangaJaNai 增强引擎未在当前设备配置」——**但异步入口 `processWithMobileMangaJaNai`（`:299-318`）根本不经过 `applyToning`**，它先 `applyGeometry` + `applyToneFilters`，再把位图交给注入的 `enhance`。生产阅读路径走的是异步入口（`comicLoader.ts:130` 的 `loader.processor` → `RasterProcessor`），`applyToning` 的 `throw` 只剩同步预览（`comicLoader.ts:140` 的 `previewProcessor`）与直调 `process` 会命中。设置面板里 `MANGA_JANAI_ENGINE_AVAILABLE = false`（`ComicSettingsImageTab.tsx:99`，已标 `@deprecated`）**没有生产调用点**，只保留给 `comicImageTabEnhanceSupport.test.tsx:128` 的断言；真正的判定是 `isEnhanceModeUnsupported(mode, mobileAvailable, fullAvailable)`（同文件 `:110`）——**两档都读原生只读快照**（`mangaJaNaiMobileAvailable` :384 / `mangaJaNaiFullAvailable` :402），漏传即按不可用处理。所以面板与阅读器占位（`ComicReaderPage.tsx:2047` 用的也是同一函数）在两档分别就绪时**各自**改变，不存在「Full 恒显示不可用」这条规则。两档共用的规则不变：点选不写 config，Android 存下的枚举原样保留。
  - **命名测试**：`tests/unit/comicMobileMangaJaNaiPipeline.test.ts`（5 例：阶段顺序 几何→LUT→色矩阵→增强 0..1→常规锐化、强度钳断、强度 0 即 OFF、Full 仍抛、普通档位逐位相同）、`tests/unit/mobileMangaJaNaiBridge.test.ts`（19 例：作业目录/文件协议、UUID 拒绝、强度归一化、16,777,216 px 上限、三条清理路径、桥不写 output 时抛错、非法尺寸、1 MiB 分块、可用性快照与并发 refresh）、`tests/unit/comicImageTabEnhanceSupport.test.tsx`（面板拒绝与提示）、`tests/unit/comicReaderEnhanceUnavailable.test.tsx`（加载占位不给假耗时）、`tests/unit/nativeMangaModelsStatus.test.ts`（翻译模型状态机，非增强）、`tests/unit/buildIpaMangajanai.test.ts`（本地装载路径）、`tests/parity/mangaJaNaiMobileParity.test.ts`（对 `MangaJaNaiMobile.kt` 原文）。本轮 7 个文件 **89 例全过**（8.37 s）。
  - **Windows 边界**：Android 参考快照只读，`node scripts/android-baseline.mjs verify` 在本机通过（`Android 1.6.11 4df54b3656 · verified 515 reference files`，exit 0）。工作区里的 CRLF 不算漂移，但**只有 `verify` 会归一化**：`scripts/android-baseline.mjs:26` 的 `normalizeEol()` 把 `\r\n → \n` 用在算 sha256 之前（`:55-57` 的 `hash()`）；`refresh` 不归一化，它把 `git cat-file` 读到的原始字节直接 `writeFileSync` 落盘（`:206-225`），只在「磁盘内容归一化后的 hash 已等于清单值」时跳过重写 —— 所以磁盘上 511 份里有 500 份正文含 CRLF（491 份全篇 CRLF、9 份混行、11 份纯 LF）也不会被改写，而清单里记的**始终是归一化后的 hash**。`scripts/stage-mangajanai-model.sh` 只用 POSIX shell，Windows 上用 Git Bash 执行；`buildIpaMangajanai.test.ts` 的行为层用 `describe.skipIf(BASH === null)` 跳过没有 bash 的机器（本机 `C:\Program Files\Git\bin\bash.exe` 存在，行为层真实执行，未被跳过）。Swift 侧无法在 Windows 编译，`ReaderMangaModelsPlugin`／`ReaderMangaJaNaiEngine`／`ReaderMangaJaNaiFullEngine`（后两者已在 `project.pbxproj` 的 App target 里）的实机行为只能在 macOS + 真机上验证。
  - **`android-baseline.mjs verify` 的两道闸门（2026-11-28）**：① 快照里存在、清单没登记的多余文件直接 exit 1（`scripts/android-baseline.mjs:252-258`，报 `holds N file(s) its manifest does not list (re-run refresh)`），不做「静默跳过」；② 本机存在 pin 提交时，把清单的 `versionName` / `versionCode` 与 `git show <pin>:app/build.gradle.kts` 交叉核对（`:177-199`），不符 exit 1。没有 Android 检出、或 pin 提交不在本地（不 fetch）时，这一步降级成一句 note 并仍然 exit 0 —— 边界不变：`verify` 不判断工作区是否干净，也不看 `status` 的 diff。
  - **清单现状（2026-11-28 实测）**：`tests/reference/android/manifest.json` 仍只有 `purpose` / `androidCommit` / `androidVersion` / `files`，**没有 `androidVersionCode` 与 `fileCount`**。所以 `node scripts/android-baseline.mjs verify` 的 stdout 是 `Android 1.6.11 4df54b3656 · verified 515 reference files`，stderr 多一句 `note: manifest omits androidVersionCode; app/build.gradle.kts at the pin says 270. Re-run refresh to pin it.`，**退出码 0**。两种状态都有测试断言：缺字段时 `tests/unit/androidBaselineVerify.test.ts:201` 要求 exit 0 且 stderr 含 `androidVersionCode`；字段在时 `:214` 要求 `fileCount === files[].length`、`:384` 要求对不上就 exit 1、`:417` / `:430` 要求 `versionCode` / `versionName` 与 pin 提交不一致就 exit 1。`refresh` 会写这两个字段（`:227-234`），本次没有刷新真实清单，所以按缺省状态记录。
  - **`parityScope.mjs --json` 的 `actionRequired[]` 已真落地（2026-11-28）**：`scripts/parityScope.mjs:453-464` 把 ACTION REQUIRED 段的每一条转成 `{ status, path, kotlinRel, area, kind, mapped, iosOwners, tests, gaps, next }`，`:489` 放进 JSON 顶层，与文本 ACTION REQUIRED 段、与 `--strict` 的退出码同源同长度（此前文档只写「`--json` 给脚本用」，字段名从未写出来）。契约由 `tests/unit/androidBaselineParityScope.test.ts` 钉住：`:119-127` 空区间下五个顶层键都在且 `areas` / `actionRequired` 是 `[]` 而不是缺字段，`:173` `summary.actionable === actionRequired.length`。本次 `<from>` 与 `<to>` 都取 pin 提交，输出 `Nothing to do.`、`summary.productionFiles 0`、`actionRequired []`、退出码 0。
  - **本机装载（精确命令）**：模型**不进** `public/`、`src/` 或任何被跟踪目录，只写 `dist/`（`.gitignore` 里）与 cap sync 产物 `ios/App/App/public/`（也在 `.gitignore` 里）。只想把模型放进已生成的 web 载荷时：
    ```bash
    # Git Bash，在 <IOS> 根目录；源默认取 <IOS>/../novel-reader
    bash scripts/stage-mangajanai-model.sh --enable 1 \
      --dest "$(pwd)/dist/comic_enhancement" \
      --android-root "$(pwd)/../novel-reader"
    # 只读复验（不改任何文件）
    bash scripts/stage-mangajanai-model.sh --check \
      ../novel-reader/app/src/main/assets/comic_enhancement/janai-span-mobile.onnx
    # 关掉时显式清空，不靠"上次没跑过"
    bash scripts/stage-mangajanai-model.sh --enable 0 --dest "$(pwd)/dist/comic_enhancement"
    ```
    出整份 IPA 时用 `CIALLO_BUNDLE_MANGAJANAI=1 CIALLO_ANDROID_ROOT=<Android checkout> ./scripts/build-ipa.sh`（默认 `CIALLO_BUNDLE_MANGAJANAI=0`，只接受 0/1；装载发生在 `build:web` 之后、`cap sync ios` 之前，同步后按真实 bundle 路径复验字节与 SHA-256）。脚本不联网、不装包、不跑任何 git 子命令。
  - **缓存管理的 `mangajanai_models` 行**（`src/core/cache/cacheManagement.ts`）与引擎是否可用无关，删的只是 `filesDir/mangajanai` 下的既有模型文件。
- 在线小说的滚动宿主已在真实 WebKit 上修好并钉住。原状是 `.reader-root--novel-online` 只继承 `min-height: 100dvh`，容器随正文长高，`.reader-content--novel-online` 的 `overflow-y: auto` 没有滚动余量，实测 `scrollHeight === clientHeight`，滚动落到 document，`scrollToSpokenParagraph()` 与听书跟随全成空操作。现在 `src/styles/statistics.css` 用双类选择器 `.reader-root.reader-root--novel-online` 设 `height: 100dvh`、`min-height: 0`、`overflow: hidden`，正文容器独占滚动，双类是为了压过打包顺序更靠后的 `theme.css` `.reader-root` 与 `reader.css` `.reader-content`。刻意不用 `position: fixed`，WebKit 探针 `diag8`／`diag9` 已证明 fixed + `z-index: auto` 会成层叠上下文陷阱。
- 在线批注与长章回跳两条 WebKit 用例都已跑通。`tests/e2e/online-novel-annotations.spec.ts` 的这两条在同一份生产构建上通过，第一条 50.1 s，第二条 27.7 s，合计 `2 passed (1.3m)`。第二条先 `scrollTo({ top: 0 })` 把批注滚出视口，点「范围批注」条目后用 `getBoundingClientRect()` 轮询批注段落进入视口，不写死滚动实现。本轮只加了章标题定位器 `readerContent(page).locator('h2.reader-novel-title')`，换章断言改读正文标题而不再撞顶栏副标题 `p.reader-online-title-sub` 的保留旧标题行为。跑法 `npx playwright test tests/e2e/online-novel-annotations.spec.ts --project=iphone-14-pro-webkit`，书源数据取 `tests/fixtures/xbookcn`，工程固定 `--workers=1`。
- 在线换章期间旧正文保留可读。`src/ui/pages/OnlineReaderRoute.tsx` 的文本分支把章节正文收成一个 `LoadedBody { chapterId, text }`，`jump()` 不再清空正文，失败也不写 `loadedId`／`body`，因此「新正文配旧批注桶」不可表示，`loadToken` 守卫照旧。`NovelReaderOnlinePage.tsx` 收到 `requestedChapter` 与 `requestGeneration` 后，用 500 ms 延迟的胶囊 `.reader-online-notice` 提示，容器 `pointer-events: none`，旧正文仍可点可长按，出错时提示带重试键，翻章按钮按 `canPrevious`／`canNext` 禁用。回归 `npx vitest run tests/unit/onlineNovelLoadingNotice.test.tsx tests/unit/onlineReaderRoute.test.tsx`，本轮相关 5 个文件 60 条用例通过。
- 本地小说的阅读位置保存有稳态与退出兜底两条 WebKit 用例，同在 `tests/e2e/novel-scroll-resume.spec.ts`。第一条 `scrolled novel position survives a real DB reload and reopens at the same line` 原样保留未重跑，等满 `SCROLL_SAVE_DEBOUNCE_MS`（1500 ms）加 400 ms `ProgressSaveCoordinator` 后再退出。第二条现名 `deep scroll then returning before the progress debounce reopens at the same line`，用 `button[aria-label="返回"]` 走产品的 `onBack` → `exitReader()` → `goBack()`，在 1500 ms 防抖到点前退出，断言 `scrollToUnmountMs < 750`，最终形态实测 139 ms、367 ms、381 ms、677 ms 四轮通过，退出快照与重开读数同为 `top 2383`、`max 3844`、行标记 `第62段正文1-062节`、`dy −6`。保存值来自退出那一刻屏幕上最后一帧可见位置，读取一律由 `importLocalBook → loadLibrary()` 重新读库，冷启动仍不覆盖，web-mock 的 SQLite 与文件系统是内存实现。
- 漫画滑动与章边界手势已在真实组件上钉住。`src/ui/pages/ComicReaderPage.tsx` 的 `ComicPagedReader`（对应 `ComicReaderCore.kt:1279-1307`）与 `ComicMagneticPager`（对应 `:1409-1419`）挂同一个 `useComicChapterEdgeSwipe`，`enabled: config.gestureSwipe`，`gestureSwipe=false` 时只把 `scroll-snap-type` 设 `none` 并锁 `touch-action` 的单一轴，不动 `overflow`。回归 `npx vitest run tests/unit/comicPagedReaderChapterSwipe.test.tsx`，18 条用例覆盖翻页、磁吸、竖直宿主与分区放行。
- 章边界手势的监听器泄漏已修。`src/ui/components/comic/comicChapterEdgeGesture.tsx` 原先 `addEventListener('pointermove', trackMove)` 与 `cleanup` 里的 `removeEventListener('pointermove', onMove)` 引用不同，每次 up／cancel 都在 `window` 上留一个闭包。现在 `onMove` 自身维护 `lastX`／`lastY`，注册与移除是同一个引用，会话用 `pointerId` 独占，`ended` 保证 `settle()` 最多一次，卸载时由 `endSessionRef` 移除三个监听并释放指针捕获。回归 `npx vitest run tests/unit/comicChapterEdgeGestureWindowLeak.test.tsx`，4 条用例按真实 `window` 增删配对计数，`comicPagedReaderChapterSwipe`／`comicCurlChapterEdge`／`comicChromeWiring` 三个文件 43 条同时通过。
- 原生自检报告改成带终态的整份写出。`src/platform/ios-native/nativeSelfTest.ts` 的 `BASE_CHECKS = 26`（20 条无条件显式探针加 6 条 worker 探针；私有权重就位时再加 1 条 span-mobile 推理探针，故 `expected` 为 26 或 27，由 `stagedModel` 在任何快照之前定下），每条探针结束仍写 `complete: false` 的中间快照，全部探针产出记录后才写一次 `complete: true` 并带 `expected`，数量与重名断言在终态发布之前。`ios/App/App/Plugins/ReaderDevicePlugin.swift` 只做序列化转发。CI 侧删掉 `sleep 2` 与写死的 24，改用 `scripts/wait-ios-capabilities.py`，先删旧的 `reader-capabilities.json`，只认 `complete: true` 且 `expected` 等于记录数、无重名、含四条必备探针名、无 `passed: false`。该脚本在 Windows 上用 9 个合成报告用例自测通过（不完整、完成、失败探针、格式损坏、报告缺失、无 `complete` 的旧格式、重名缺项、声明 24 实际 26、不完整转完成），Mac runner 与实际模拟器尚未运行。
- 原生 MangaJaNai 引擎已从草稿接上会话，但未在 macOS 编译过。`ios/App/App/Plugins/ReaderMangaJaNaiEngine.swift` 负责几何、分块、`packInput`／`cropCore`／`assembleSeam`、混合与限流，推理仍走注入的 `TileInfer`；实现该 `TileInfer` 并持 `ORTSession` 的是 `ReaderMangaModelsPlugin.swift`（`openSession(_:)` 建 span-mobile 会话，`janaiInfer` 填张量并读输出）。两个引擎文件（`ReaderMangaJaNaiEngine.swift`／`ReaderMangaJaNaiFullEngine.swift`）现在都在 `project.pbxproj` 的 App target Sources 里（`A10000000000000000000023`／`A10000000000000000000025`），不再是"未加入 target"。本机没有 Swift 工具链，所以**仍未编译**、没有模拟器或真机运行证据；`parity/fixtures/mangajanai-*-image.parity.json` 的样本对拍留给 Mac。生产结论因此是：Mobile 的 JS↔原生契约、模型 pin 与不可用时的回落路径都已钉住，但「iOS 上真能出增强图」只能在 macOS 出包并上真机后确认，本轮不宣称已实测。
- 上面各条是各自定稿时的结论；本轮只重跑了 Mobile 相关闸门，没有复跑 10k 全量套件，也没有重跑已定稿的 WebKit 用例。本轮实测（Windows，`<IOS>` 根目录）：`npm run typecheck:ci` → 退出 0；`npm run lint:ci` → 退出 0（首跑因 `ComicSettingsImageTab.tsx` 的 `react-hooks/set-state-in-effect` 失败 1 条，改成派生值后在读取处失效、不再用 effect 回写 state，复跑干净）；`npm run build:web` → 退出 0（960 模块，1.85 s，仅有既存的 `INEFFECTIVE_DYNAMIC_IMPORT` 与 >500 kB 分块告警）；Mobile 相关 7 个 Vitest 文件 → **7 passed / 89 passed，退出 0**。

边界照旧。以上依据是本机单元测试与真实 SQLite／文件适配器的既有结果，受限传输、书源登录、神回与下载恢复的真实网络行为仍需真机联调，正式站点与系统相册也未纳入验证。

## 2026-11-28 第十轮：八条命令实测与九项接线的回树核对

本轮只记录、不改代码：源码、测试、git 一律未动，两份文档（`PORT_STATUS.md` 与本文）各追加一节。窗口 `04:43–04:53`（UTC+8，Windows，Node `v24.16.0`），工作目录 `IOS/`。同期 `src/` 仍被兄弟 agent 改动，所以下面的数字都带时刻。

### 门禁逐字结果

- **`npx tsc --noEmit`** → 退出 0，输出为空。
- **`npx eslint src tests --max-warnings=0`** → 退出 0，输出为空。
- **`npx vitest run`** → 退出 0，`Test Files  604 passed (604)` / `Tests  11417 passed (11417)` / `Start at  04:44:10` / `Duration  289.31s (environment 66%, tests 24%, import 6%, transform 3%)`。旧文档里的「292 文件 / 5501 用例」基线早已过期。
- **`npx vite build`** → 退出 0，`vite v8.3.2` / `✓ 979 modules transformed.` / `dist/index.html  9.54 kB │ gzip: 2.34 kB` / `✓ built in 1.48s`，整条命令墙钟 **2.53 s**。告警只有既存的 `INEFFECTIVE_DYNAMIC_IMPORT` 与 >500 kB 分块提示。
- **`node scripts/parityLedger.mjs`**（04:51:53）→ `files 503` / `physical lines 138774` / `non-blank lines 128896` / `top-level decls 2127` / `port 2127` / `named 0` / `adapt 0` / `gap 0` / `files with gap 0` / `files with named 0`，退出 0。
- **`node scripts/parityMatrix.mjs`** → `rows=503 PORTED=282 EQUIVALENT=221 ADAPTED=0 MISSING=0`，退出 0。
- **`node scripts/audit-color-mix.mjs --strict`** → 退出 0，`total color-mix() 折叠点：627`、`总计：101 处（已登记 101 / 未登记 0）`、主题六色对账 `OK`、`[audit] 全部通过`。
- **`node scripts/android-baseline.mjs verify`** → 退出 0，stdout `Android 1.6.11 4df54b3656 · verified 515 reference files`，stderr 仍是 `note: manifest omits androidVersionCode; app/build.gradle.kts at the pin says 270. Re-run refresh to pin it.`（清单只有 `purpose` / `androidCommit` / `androidVersion` / `files` 四个键，所以这是既定降级，不是新问题）。
- **注意：账本与矩阵不是只读命令。** 它们会改写 `docs/PARITY_LEDGER.md`（跑完 334474 B）、`docs/PARITY_MATRIX.md`（163637 B）、`tests/fixtures/parityLedger.json`（668900 B）与 `.tmp/parity_gaps.json`、`.tmp/parity_named.json`（各 `[]`）。同一分钟内连跑两次结果逐字节相同（`Compare-Object` 差异 0 行）；04:44 与 04:51 差 41–49 B 是因为期间 `src/` 被改过，`owners` 跟着变，不是脚本不稳定。本轮没有 stage、没有 commit。

### 九项接线的核对结果

- **账本结构闭环。** `gap 0 / named 0 / port 2127` 与上表同源。`ShelfRegionHeading` 已抽到 `src/ui/components/shelf/ShelfRegionHeading.tsx`（`export function` 在 `:76`，`export default` 在 `:102`），`src/ui/pages/HomePage.tsx` 的两个板块头都改用它：`:308` import、`:3148`（`01 / PERSONAL COLLECTION / 我的书架`）、`:3283`（`02 / FAVOURITE COLLECTION / 我喜欢的`，锁定态 `count` 是「已锁定」整句）。守卫 `tests/unit/shelfRegionHeading.test.tsx` **10 例**（`:136` 断言两个板块头走同一组件）。`NovelDetailSheet` 由 `tests/unit/libraryNovelDetailSheet.test.tsx` **34 例**真正断言（`:33` 从 `@ui/pages/LibraryPage` 具名 import），不再是「有同名导出但没测试」的 `named`。
- **`FILE_MAP` 的静默覆盖已修，数字可复算。** 用同一套严格正则（两空格缩进、单引号键、`[...]`、行尾逗号）量 HEAD 与工作区：HEAD `:48`–`:266` 是 **230 条 / 184 唯一键 / 46 次覆盖 / 39 个重复键**（`TransferTls.kt`、`PortableArchive.kt`、`SharedWorkLink.kt`/`DetailLink.kt`/`DiscoverScreen.kt`/`Theme.kt` 各 ×3）；工作区 `:56`–`:245` 是 **184 条 / 184 唯一键 / 0 覆盖**。即任务书里的「230 / 184 / 46」逐字成立。两条门禁：`tests/parity/parityLedgerFileMap.test.ts`（**8 例**，含「正则抽空会导致上一条恒绿」的负例）与 `tests/parity/parityLedgerSelfCheck.test.ts`（**6 例**，重数 `scan[].decls[].status` 并与 fixture 顶层六个数逐项对账；刻意不重跑账本，避免写 `docs/`）。
- **阅读进度四条原语齐备，入口章号上限用真实章数。** `src/core/reader/readerScreenLogic.ts`：`clampScrollOffset` `:745`（`scrollMaxValue > 0` 才夹，未测量保留原值、绝不写 0）、`clampRestoreChapterIndex` `:795`、`hasRestorableOffset` `:801`（`> 0` 才恢复）、`restorePagedLocation` `:821`（`pageIndexForOffset` + `charOffsetForPage` 合成一步，越界饱和到末页）。`src/ui/pages/ReaderPage.tsx:3506` 的 `const chapterCount = chapters.length` 才是夹紧输入，`:3532-3540` 的 effect 用它收口并带「整表都属于本书」的 `bookId` 归属守卫（`openBook` 是异步的，否则会拿上一本书的章数压新书）。回归 `tests/unit/readerProgressRestore.test.ts` **18 例**（越界落末页 `:156`、滚动档夹到 maxValue `:178`、章号落末章 `:235`、防抖 1.5 s `:352` / coordinator 400 ms `:359`）。
- **`.zip` 按内容分流，顺序即语义。** `src/platform/localBookImport.ts:200` 先 `await recognizeBookMarkup({ name, bytes })`，`:220` 之后才是 `if (kind !== 'epub' && isComicPageArchive(extension)) return importComic(...)`。改名成 `.zip` 的 EPUB 因此仍进 EPUB 解析器（`:216-219` 注释记了旧写法为何会把整本书拆成「一页一本」）。回归 `tests/unit/localBookZipRouting.test.ts` **3 例**。
- **阅读器面板的空白集换成 Kotlin 语义。** `src/ui/reader/readerSelection.ts` 的 `isBlankLikeKotlin`（`:110`）与 `trimLikeKotlin`（`:131`）共用 `isKotlinWhitespaceCode`（`:95-98`：`0x1C–0x1F` 算空白、`0xFEFF` 不算），与 JS `trim()` 的两个反向差异都在这张表里；调用点是 `src/ui/reader/readerDictionarySheet.ts:28/84/101` 与 `src/ui/components/reader/ReaderDictionarySheet.tsx:80/122/214/232/295/333/339`。三份守卫：`tests/unit/readerDictionaryQuerySemantics.test.ts` **13 例**（BOM 那一例 `:105`、分隔符 `:114`）、`tests/unit/readerSelectionImports.test.ts` **5 例**（导出面 vs 全仓具名导入、`trackFieldSelection` 三入口真接线、被孤立符号不得复活）、`tests/unit/readerSelectionSheetGeometry.test.ts` **10 例**（`610dp` 与 `620dp` 两个上限互不相等、`maxLines 7/5/10` ↔ `rows`、内滚落在 `.rdict__list`）。
- **TTS 锁屏会话真接线，两个动作刻意不绑。** `src/core/data/ttsManager.ts:1727-1741` 只绑 `pause` / `stop` / `nexttrack` / `previoustrack` / `seekforward` / `seekbackward`（`MEDIA_SKIP_SECONDS = 15`，`:122`），`:1718-1725` 写明 `onPlay`（无 `ACTION_PLAY`）与 `onSeek`（无 `onSeekTo` / `ACTION_SEEK_TO`）不造动作；`src/platform/web/ttsMediaSession.ts:138-163` 的 `bind()` 对未给的 handler 不写入，`:155-163` 的 `seekto` 只有真给了 `onSeek` 才绑。幂等靠 `mediaBound`（`:1708-1711`），释放走 `releaseMediaSession()`（`:1750-1756`，解绑 + `setMetadata(null)`），元数据由 `syncMediaMetadata()`（`:1768-1776`）按 `title/artist/album` 三元组去重上报、副标题取当前段预览（`MEDIA_ARTIST_LIMIT = 40`）。`"正在加载下一章"` 的唯一生产写入点是 `ttsManager.ts:1592`（只在 `loader != null` 那一支，`:1587-1592` 有注释），面板 `src/ui/reader/readerListeningPanel.ts:141` 与 `src/core/data/listeningChapter.ts:48-59` 只消费，文案在 `src/core/i18n/strings.ts:106`。`src/platform/ios-native/speechClipPlayer.ts` 已改成 `await ready`（`:145-168` 建 promise、`:214`/`:262` 两处 await），`create()` 下一行立刻 `setDataSource` 不再误判 `plugin not bound`。测试：`tests/unit/ttsMediaSessionWiring.test.ts` **8 例**（`:198` 「真装配后锁屏上可点的正好六个；play / seekto 不绑」）、`tests/unit/ttsMediaMetadata.test.ts` **10 例**（`:249` 绑定即上屏只报一次、`:291` stop 清空、`:327-366` 缓冲文案有 loader 才写）、`tests/unit/speechNativeClipPlayer.test.ts` **7 例**（`:72` 紧跟 `create()` 的 `setDataSource` 也能打开片段）。
- **导入三处口径。** docx：`src/core/parser/docxParser.ts:217` 的 `applyDocxStyleRunProperties` 用 `:183` 的 `docxStyleChainRunProperties`（`basedOn` 链、深度上限、环终止）把段落样式与 `rStyle` 的 `w:rPr` 内联进 run（`:236`，调用点 `:468`）——不内联则前缀剥离后继承丢失，`tests/unit/docxStyleAndChaptering.test.ts` **20 例**。EPUB：`src/core/parser/epubParser.ts:1243` 对「manifest 有、ZIP 里没有」的 spine 文档抛 `EPUB 缺少正文文件：<href>`（硬失败，不再静默跳过中段），`:1234` 对走出包根的 href 抛 `EPUB正文路径越界`（`escapesZipRoot` `:130` 判**原始**段里的 `..`，因为 `normalizeZipPath` 已把 `..` 夹在根上），`tests/unit/epubSpinePathGuards.test.ts` **6 例**。嗅探：`src/core/data/markupBookImporter.ts:413` 先扩展名白名单、再 1024 字节魔数（`:419-431`）、ZIP 先读中央目录（`:440-445`），读不出时**回落本地文件头扫描**（`:446-449` / `:478`，`:474-476` 说明 Kotlin 的 `ZipFile` 在尾部损坏时会失败、`ZipInputStream` 仍能认出），`tests/unit/markupBookRecognize.test.ts` **46 例**（含手搓 `localHeaderZip` 的本地头分支）。
- **统计页：判据是计数器，真缺陷是顺序与祖先关系。** 整页空态判据在 `src/ui/pages/StatisticsPage.tsx:1227` 的 `totalReadTimeSeconds === 0`（持久化计数器，不是阅读记录、也不是神回条数）；神回卡片自己的空态是 `preview.length === 0`。`:1191` 起的 `.statistics-list` 顶层顺序是 period `:1187` → calendar `:1197` → trend `:1203` → god `:1212` → weekly header `:1224`。单条记录的删除键不再是禁用按钮的后代：`:737` 的 `div.stats-sheet-row` 是行容器，`:748` 的行按钮带 `disabled={localBook === null && !hasRecordBook}`，`:777` 的 `button.stats-sheet-record-del` 与它是**兄弟**（`:730-735` 注释写清真实 WebKit 对 disabled 控件后代不派发指针事件）；对应 CSS 在 `src/styles/statistics.css:575` 与 `:578`。守卫 `tests/unit/statisticsPageGodEmptyState.test.tsx` **7 例**（`:204` 判据、`:246` 钉 Kotlin `item(key=…)` 行号 `[195,208,218,228,244]`、`:347` 钉 DOM 顶层顺序）与 `tests/unit/statisticsPageRecordActions.test.tsx` **9 例**（`:306` 行内删除是独立控件、`:517` 「书已删除、只剩历史」的行不可点但删除键可用且落库）。
- **跨端工具的三处收口。** `node scripts/parityScope.mjs <pin> <pin> --json` 实跑（04:45）：`summary` = `productionFiles 0` / `areas []` / `actionable 0` / `otherChanges 0`，顶层 `areas []` / `actionRequired []` / `otherChanges []`，退出 0；组装在 `scripts/parityScope.mjs:453-464`、放顶层 `:489`、`actionable` 同源 `:470`，契约由 `tests/unit/androidBaselineParityScope.test.ts` **11 例**钉住（`:119-127` 空区间五个顶层键在、两个是 `[]`；`:173` `summary.actionable === actionRequired.length`）。`scripts/android-baseline.mjs` 的 `verify` 现在有两道闸门：`:252-258` 拒绝「快照里有、清单没登记」的多余文件（`holds N file(s) its manifest does not list (re-run refresh)`，exit 1）、`:177-199` 在本机有 pin 提交时读 `git show <pin>:app/build.gradle.kts` 交叉核对 `versionName` / `versionCode`（不符 exit 1，缺 `androidVersionCode` 只 note），守卫 `tests/unit/androidBaselineVerify.test.ts` **20 例**（`:359` 多余文件、`:417`/`:430` 两个版本字段、`:263` 反证 CRLF 归一化不是「没比对」）。CI 在仓库根 `.github/workflows/ci.yml`：`Gate 1/8` … `Gate 8/8` 共 **8** 个门禁标签（`:120` tsc、`:123` eslint、`:129` vitest、`:134` lock 结构断言、`:171` baseline verify、`:175` ledger、`:189` matrix、`:193` color-mix `--strict`），真正生效的 `continue-on-error` 只剩 **1** 处（`:263`，Playwright e2e）；账本确实从钉住的只读镜像生成（`:182-187`：把 `tests/reference/android/app/src/main/java` 铺回 `../novel-reader/app/src/main/` 再跑账本，并先 `mkdir -p .tmp`）。

### 边界

- **Windows 上仍不能证明的**：WKWebView 锁屏/控制中心真的显示元数据（只到这层调用）、真实音频播放（`ReaderSpeechPlayer.swift` 无 Swift 工具链）、Taptic 硬件输出、`xcodebuild` / `codesign` / 模拟器（`ci.yml` 那三个 job 只在 macOS runner 上跑）、整轮 Playwright e2e（本轮未跑，且 `ci.yml:260-263` 已记 WKWebView 串行全量会 renderer 崩溃）。
- **需要刷新但本轮无写权限的文档**：`docs/HANDOFF_PROMPT.md:18` 与 `:206` 的基线 `292 文件 / 5501 用例`（现 604 / 11417）、`:208` 的「两处 `continue-on-error`」（实测 1 处）、`docs/NEXT_SESSION_PROMPT.md` 全篇（仍是 Android 1.6.4 / 497 kt / 2108 声明 / `f603470`）。
- **发现但没改的矛盾**：`tests/parity/parityLedgerFileMap.test.ts:6/8/27` 注释写「合并后 177 条」，实测 184；`src/ui/pages/StatisticsPage.tsx:740-746` 仍写「本文件没有 `statistics.css` 写权限、等它补上之前用内联样式」，而 `statistics.css:575/578` 已就位、内联样式未清；任务书把账本/矩阵当只读，实测会写 5 个文件。

## 2026-11-28 第十一轮：结构闭环撤回、`FILE_MAP` 合并复算、阅读上界收口与两处新对拍

本轮只记录、不改代码：源码、测试、`../novel-reader`（`a9c3baa4`，只读）与 git 一律未动，不跑构建、不跑 e2e。
两份文档（`PORT_STATUS.md` 与本文）各追加一节。窗口 `09:45–09:57`（UTC+8，Windows，Node `v24.16.0`），
工作目录 `IOS/`。同期树仍在被兄弟 agent 改动（`ReaderPage.tsx` 02:29:56、`HomePage.tsx` 05:21:29、
`scripts/parityLedger.mjs` 07:42:06），账本产物在 09:52:13 与 09:56:01 被别的进程先后重写，故数字都带时刻。

### 一、`gap 0 / named 0`、`port 2127`：**这个闭环不能写了**

`node scripts/parityLedger.mjs`（09:53:34，退出 0）现在的逐字输出是：

```
files 503 / physical lines 138774 / non-blank 128896 / top-level decls 2127
port 1736 / named 0 / adapt 1 / gap 390 / files with gap 153 / files with named 0
```

`named 0`（以及 `files with named 0`）成立，`top-level decls 2127` 成立；但 **`port` 是 1736 不是 2127**
（2127 是声明总数），**`gap` 是 390 落在 153 个文件里，不是 0**。

口径变更是树内门禁自己写下的：`tests/parity/parityLedgerSelfCheck.test.ts:176`
「缺口计数与账目自洽（2026-11-28 口径修正后不再钉 0）」，`:178-191` 说明旧版的 0 是假的 ——
S2 档从原始文本建索引，注释命中也算实现，2127 条里 568 条落点是「Kotlin 行号映射」注释行，
于是 `gap` 被压成 0、`port` 被抬成 2127。修正后落点只从代码行取。

反向对照（同一棵树，只换脚本版本）：把**已提交的 HEAD 版**脚本复制到 `$env:TEMP`，仅把
`ROOT` 与四个输出目标改指临时路径再跑，它仍打印 `port 2127 / adapt 0 / gap 0`，而且**没有 `named` 这一档**。
所以「2127 / 0」是旧脚本的产物。机制可复现：`ChapterMerger`、`CardDataLine`、`DiscoverRise`、`BookDao`
在 `src/` 里只出现在注释（无同名导出），旧脚本算 `port`，现脚本算 `gap`。

**结论**：现行口径 `port 1736 / adapt 1 / gap 390 / named 0`，由 `parityLedgerSelfCheck.test.ts`
与 `.tmp/parity_gaps.json` 双向对账（`:196`）。`gap` 归零要靠 backlog，不由门禁假装。

### 二、`ShelfRegionHeading` 抽取：成立（行号已前移，旧行号作废）

`src/ui/components/shelf/ShelfRegionHeading.tsx`：props 接口 `:57`（`index`/`code`/`title`/`count`/`actions`
五参），`export function` **`:76`**，`export default` **`:102`**，玻璃卡 `radius={14}` +
`padding: '4px 8px 4px 12px'` 在 `:81-84`，count 槽 `:93` 在 `actions` `:94` 之前。
两个生产调用点：`src/ui/pages/HomePage.tsx:324` import、`:3309`（01 / PERSONAL COLLECTION / 我的书架）、
`:3444`（02 / FAVOURITE COLLECTION / 我喜欢的，锁定态 count 在 `:3448`）。
**第十轮记的 `:308` / `:3148` / `:3283` 已失效。**
命令：`npx vitest run tests/unit/shelfRegionHeading.test.tsx` → **10 passed**（`:136` 断言两个板块头走同一组件）。

### 三、`FILE_MAP` 合并：230 / 184 / 46 / 39 逐字成立，合并后 185 / 185 / 0 / 0

`node` 里用非锚定正则 `/'([^']+\.kt)'\s*:\s*\[/g` 扫对象体（**必须非锚定**：HEAD 有 13 行一行两个键，
锚定的「两空格缩进」正则只会数到 217 / 173，得出错的 44 次覆盖）：

| 版本 | 对象体 | 条目 | 唯一键 | 覆盖 | 重复键 |
|---|---|---|---|---|---|
| `git show HEAD:IOS/scripts/parityLedger.mjs` | `:48`–`:266` | 230 | 184 | 46 | 39（7×3 + 32×2） |
| 工作区 `scripts/parityLedger.mjs` | `:61`–`:267` | 185 | 185 | 0 | 0 |

合并后的并集仍在：`TransferTls.kt` `:119`（3 个落点）、`PortableArchive.kt` `:153`（3 个落点）。
工作区比 HEAD 合并集多一个键 `com/example/god/GodCoverCropScreen.kt`（`:139`），故 184 → **185**。
两条门禁：`npx vitest run tests/parity/parityLedgerFileMap.test.ts tests/parity/parityLedgerSelfCheck.test.ts`
→ **8 + 6 = 14 passed**。
只登记、未改：`scripts/parityLedger.mjs:59` 把「46 次覆盖」写成「46 处被覆盖的重复键」（重复键实为 39）；
`:915` 引用的 `tests/parity/duplicateKeysTables.test.ts` 在树里不存在。

### 四、阅读进度夹紧：原语齐备，任务书那条 `ReaderPage.tsx:3334` 上界**读不到**了

`src/core/reader/readerScreenLogic.ts`：`clampScrollOffset` `:745`（`:747` 仅 `maxValue > 0` 才夹）、
`resolveReaderProgress` `:759`、`clampRestoreChapterIndex` `:795`（`:796-797` = `coerceIn(0, lastIndex)`）、
`hasRestorableOffset` `:801`、`restorePagedLocation` `:821`。
`src/ui/pages/ReaderPage.tsx`：`chapterCount = chapters.length` 在 `:3506`，收口 effect `:3532-3540`
（`:3533` 空早退、`:3534-3535` `chapters[0]?.bookId` 归属守卫、`:3538` `setTimeout(0)` 提交）。

而任务书写的 `:3334` 现在是 `const [fullscreenNovelImage, setFullscreenNovelImage] = useState<string | null>(null);`；
`grep -n totalChapters src/ui/pages/ReaderPage.tsx` 只命中注释 `:3341` / `:3344`；
`git show HEAD:…/ReaderPage.tsx` 里根本没有 `totalChapters`。即该上界只存在于某次未提交的中间态，
本轮的记录是「已收口」，但**不声称**是本轮改的（本轮无源码写权限）。
命令：`npx vitest run tests/unit/readerProgressRestore.test.ts tests/unit/readerEntryChapterCeiling.test.ts`
→ **18 + 16 = 34 passed**，其中 `readerEntryChapterCeiling.test.ts:164-168` 是回归闸
（去注释后断言 ReaderPage 代码不含 `totalChapters`），`:159-161` 钉 `chapterCount = chapters.length`，
`:185-223` 用旧计数 9 / 真实 3 行演示「不夹 → 空白章」。
未验证：ReaderPage 的集成路径（真 `openBook`、真换书）不在单元测试里，本轮也没跑 e2e。

### 五、`download_covers` 与 MangaJaNai 完整档三态：两条都成立

- `download_covers`：`npx vitest run tests/unit/downloadCoverDirsParity.test.ts` → **11 passed**。
  `:209` Kotlin 原文 5 个目录、`:223` iOS `COVER_DIRS` 逐字同序、`:228` 统计与清理同源、
  `:275` `ownedNames` 13 个含 `download_covers`、`:297` 备份 ZIP 真装了 5 个封面目录。
  生产侧 `src/core/cache/cacheManagement.ts:167`（第 5 项 `:172`，注释 `:163-164`）、
  `src/core/backup/backupArchive.ts:24` / `:34` / `:43`。期望值来自 Kotlin 原文，不手抄。
- MangaJaNai 完整档 UI：`npx vitest run tests/unit/comicImageTabFullUi.test.tsx` → **9 passed**。
  三态即 `(a)` `:355` 就绪可选、`(b)` `:402` 未安装（`:403` 保存的 `SUPER_RES` 原样保留、`:427` 点一次只调一次
  `prepare`、无伪造进度）、`(c)` `:486` 探测被拒 / 无原生桥 / 形状漂移一律停在不可用（`:487`/`:514`/`:528`）。
  只假原生模型边界 `@platform/ios-native/mangaJaNaiFullModel`，可用性状态机全走真代码；
  生产侧 `src/ui/components/comic/sheets/ComicSettingsImageTab.tsx:113-115` / `:145-152` / `:291`。
  未验证：真 ONNX 推理、66 MB 权重下载与 pin、Swift `enhanceMangaJaNaiFull` 输出（Windows 无 Swift 工具链）。

### 边界

- 本轮**没有**跑 `tsc` / `eslint` / `vite build` / 整轮 `vitest` / 任何 e2e / `parityMatrix` /
  `android-baseline verify`，所以「当前树能过类型检查与全量用例」在本轮**未验证**。
- 账本脚本**不是只读命令**：它重写 `docs/PARITY_LEDGER.md`、`tests/fixtures/parityLedger.json`、
  `.tmp/parity_gaps.json`、`.tmp/parity_named.json`。本轮跑前跑后四个文件 SHA-256 完全相同
  （只有 mtime 变），但这是同一棵树同一版脚本的巧合，不是「命令只读」的证据。
  另：**09:56:01 之后这两个大文件又被别的进程重跑过**（`docs/PARITY_LEDGER.md` → `B119D9ED…FC3F`、
  `tests/fixtures/parityLedger.json` → `93873BF7…CBE2`，大小不变），那不是本轮的写入。
- `gap 0` 已经是历史口径。任何文档再写「结构闭环」，都必须重跑脚本、带时刻、并说明 `port` 的定义。

## 2026-11-28 第十二轮：六项回树核对，任务书里两项与树不符

本轮只记录、不改代码：`src/`、`tests/`、`scripts/`、`../novel-reader`（`a9c3baa4`，只读）与 git 一律未动，不跑构建、不跑测试。
两份文档（`PORT_STATUS.md` 与本文）各追加一节。窗口 10:51–11:05（UTC+8，Windows），工作目录 `IOS/`，HEAD `fbffc72`。
下面每个数字都是本轮在这棵树上量的；只读文件、没有执行的，逐条写「未执行」。

**一、`gap 0 / port 2127` 仍然不能写，`named 0` 与 `decls 2127` 成立。** 10:46:12 写出的全景是 `files 503 / decls 2127 / port 1736 / named 0 / adapt 1 / gap 390`：
`tests/fixtures/parityLedger.json` 按 `scan[].decls[].status` 重数是 `{"port":1736,"gap":390,"adapt":1}`，
`docs/PARITY_MATRIX.md:15-18` 同值，`.tmp/parity_gaps.json` 解析后 390 条，`.tmp/parity_gaps_report.json` 的 `summary` 是
`{"gapDecls":390,"gapFiles":153,…}`，`.tmp/parity_named.json` 是 `[]`。`2127` 是**声明总数**不是 `port`；
`gap 0 / port 2127` 是口径修正前把注释里的 Kotlin 行号映射算成实现的结果，第十轮写在本文件 `:268-269` 的那组数按当轮快照保留、不再代表现状。
本轮**没有**重跑 `node scripts/parityLedger.mjs`（它写 4 个生成物，不属本轮所有），引用的是既有产物。

**二、`ShelfRegionHeading` 抽取成立。** `src/ui/components/shelf/ShelfRegionHeading.tsx`：props `:57`、
`export function` `:76`、`export default` `:102`，`GlassCard radius={14}` + `padding: '4px 8px 4px 12px'` 在 `:81-84`，
count 槽 `:93` 在 `actions` `:94` 之前。两个生产调用点是 `HomePage.tsx:324` import、`:3309` 与 `:3444`，对应 `HomeScreen.kt:1180` / `:1735`；
样式 `src/styles/shelf.css:803/812/823`。守卫 `tests/unit/shelfRegionHeading.test.tsx`（10 例，未执行）。

**三、`FILE_MAP` 修复的 230 / 184 / 39 逐字成立，合并后是 185 条唯一键。** 用非锚定正则
`/'([^']+\.kt)'\s*:\s*\[/g` 扫对象体（HEAD 有 13 行一行两个键，锚定式只会数到 217 / 173）：HEAD 是 `230 / 184 / 46 次覆盖 / 39 个重复键`，
工作区 `scripts/parityLedger.mjs:61-267` 是 `185 / 185 / 0 / 0`，另用真解析确认 185 个唯一键、286 个落点、值全是非空 `.ts`/`.tsx` 数组。
184 → 185 是因为合并后又登记了 `com/example/god/GodCoverCropScreen.kt`（`:139`），任务书的 184 是合并当时的数。
两条门禁：`tests/parity/parityLedgerFileMap.test.ts`（8 例，含「正则抽空会让上一条恒绿」的负例）与
`tests/parity/parityLedgerSelfCheck.test.ts`（6 例，重数与 fixture 顶层对账）；**两条都未执行**，本轮证的是键不重复这一静态事实。

**四、阅读进度夹紧原语齐备；`ReaderPage.tsx:3334` 的 `totalChapters` 上界在代码里读不到，本轮按「未证实」记。**
`src/core/reader/readerScreenLogic.ts` 的 `clampScrollOffset` `:745`、`resolveReaderProgress` `:759`、
`clampRestoreChapterIndex` `:795`、`hasRestorableOffset` `:801`、`restorePagedLocation` `:821`，
进度条三件套在 `WenkuReaderProgressSlider.tsx:103/109/116`（经 `wenku/index.ts:137` 导出），接线是 `ReaderPage.tsx:3506`、
`:3532-3540`、`:3746`。`:3334` 现在是 `fullscreenNovelImage` 的 `useState`；入口初值 `:3353-3356` 只做下限
（`chapter: Math.max(0, book?.currentChapterIndex ?? 0)`）。`totalChapters` 在整份 5785 行文件里只出现 **2 次**、都在注释（`:3341`、`:3344`），
三种独立读法（`ReadAllLines`、`ReadAllText` + 正则计数、node `split('\n')`）结果一致，`Math.max(1, book?.totalChapters ?? 0, …)` 这一形态在树上不存在
（全仓只剩 `.tmp/head_reader.tsx:2883` 与 `.tmp_logs/gate7.txt:3381` 两份历史产物）。
所以这一项与上一节 §四 的「只命中注释」一致，**没有**可证的 `:3334` 上界；`readerEntryChapterCeiling.test.ts:164-168` 的文本闸门按源码判读是通过的
（静态判读，未跑 vitest）。留痕：检索工具曾给出过一行带 `chaptersFromStore.length` 的 `:3354`，与直接读字节矛盾，未能在任何真实文件里复现，故不采信。

**五、`download_covers` 与完整档三态都成立（未执行测试）。** `download_covers` 的权威在
`DownloadWorker.kt:339`，Kotlin 两张表是 `CacheManagementScreen.kt:86` 的 `COVER_DIRS`（5 个）与 `BackupArchive.kt:24-25` 的 `ownedNames`（13 个）；
iOS 侧落在 `src/core/cache/cacheManagement.ts:167-173`（`download_covers` 在 `:172`）、`src/core/backup/backupArchive.ts:34`、
`src/core/download/downloadWorker.ts:1498-1501`；对拍 `tests/unit/downloadCoverDirsParity.test.ts`（381 行 / 11 例）把 5 个目录、13 个 owned 名、
统计与清理同源、备份 ZIP 四段都钉在 Kotlin 原文上。完整档三态在 `tests/unit/comicImageTabFullUi.test.tsx`（9 例）：
`(a)` `:355` 就绪可选、`(b)` `:402` 未安装（`:403` 保存的 `SUPER_RES` 原样保留、`:427` 只调一次 `prepare`）、
`(c)` `:486` 探测被拒 / 无原生桥 / 形状漂移一律停在不可用；只假原生模型边界，状态机走真代码。

**边界。** 本轮一条测试都没跑，所以上一轮的通过数不能搬到本节；`tsc` / `eslint` / `vite build` / Playwright / `xcodebuild` /
`parityMatrix` / `android-baseline verify` 同样未跑。行号按 10:51–11:05 的树，`ReaderPage.tsx`（10:13:20）与
`tests/fixtures/parityLedger.json`（10:46:12）在本轮之前刚被别的进程写过；收尾采样（10:58:49）还看到 `src/core/parser/fb2Parser.ts`、
`src/ui/components/wenku/WenkuGlass.tsx`、`tests/unit/ttsAckAndPreloadGate.test.ts` 在变，所以这里的一切都是快照。

## 2026-12-03 18:11 最新门禁：类型/静态检查/定向用例/构建/拷贝全绿

窗口 18:11（UTC+8，Windows），工作目录 `IOS/`。只跑下列命令，未重跑 Settings18 / Comics27 / 全量套件。

- `npm run typecheck:ci` → exit 0（`tsc --noEmit`，无输出）。
- `npm run lint:ci` → exit 0（`eslint src tests --max-warnings=0`，无输出）。
- `npx vitest run tests/unit/pullOutHostsParity.test.ts tests/unit/downloadCenterSelectionTap.test.tsx tests/unit/comicCurlHandoff.test.tsx --configLoader native --pool threads` → **3 files / 45 tests passed**，3.13s，exit 0。
- `npx vite build --configLoader native` → exit 0，1.61s；`dist/index.html` 9,844 B（SHA-256 前缀 `39FDFAF5CCBF`）。
- `npx cap copy ios` → exit 0（168.64ms，复制到 `ios/App/App/public`）。
- 产物对拍：HTML + `index.html` 引用的 **106** 个 entry JS/CSS，`dist` 与 `ios/App/App/public` 的 **size + SHA-256 全部一致**（overall true）。入口 `assets/index-Bkcy1jeA.js` 2,057,377 B / `41ACAD5D8B8E`，`assets/index-Cwe3noSI.css` 394,270 B / `F0681AB24D2E`，两处同值。
- `node scripts/sync-ios-version.mjs --check` → exit 0：`iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`。

边界：本条只证明上述命令在当前树上通过、`dist` 与 iOS `public` 逐字节同源；此前的 Edge smoke 用的是**更早的 dist**，不能当作本轮产物的验证。**原生 Xcode 构建/真机运行/配对截图仍未完成（open）**，本轮未跑 `xcodebuild`、未开模拟器、未做设备联调。未做其他代码或配置改动，未联网，未动 Git。

## 2026-12-03 23:48 本地 1.6.13 候选产物（仅构建/拷贝/对拍）

本轮只做一次本地候选打包，未改源码、测试、账本或 Git，未跑 typecheck/lint/vitest（另一条线正在跑测试类型检查）。
运行时源码构建前快照（SHA-256 全值；构建后复测三份文件哈希与 mtime 均未变，无 stale artifact）：

- `src/ui/pages/ComicReaderPage.tsx` `19B6666D08443CE336A337FEC2830054111E899338132BE407D106CE879F95EE`
- `src/core/comic/comicHarismCurl.ts` `3275586B54B7679757FB823B275BE9974EE2C9DD912D432ED5B77AA57B58B752`
- `src/platform/web/webCurlGl.ts` `E39488691A6D3C6FAA2241BE7F4E59A32708088BE1B44A689E69A3FAAE3C9578`

命令与结果：`npx vite build --configLoader native` → exit 0（1.56s，999 modules）；`npx cap copy ios` → exit 0（copy 160.75ms，整体 244.50ms）。
产物对拍：`dist/index.html` 9,844 B / `908EE52AF6CEA8634A43EA5DFD9E04F4347BB423846C8D4F6F3BA5F3F926EC6A`，与 `ios/App/App/public/index.html` 同 size 同 SHA-256；
`index.html` 引用的 106 个 entry JS/CSS 在两侧 size + SHA-256 全一致（0 mismatch）。入口 `assets/index-Bakv05ge.js` 2,061,543 B / `8A678664C130DE30E860E35C331E3E6DEBA19D8076FD19786B44DA22196CDC39`，
`assets/index-Cwe3noSI.css` 394,270 B / `F0681AB24D2E1B3AD01E52BF65ED48178B0A92D7206E1A1EA9B2AA88E69ED147`（dist 与 public 同值）。
`node scripts/sync-ios-version.mjs --check` → exit 0：`iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`。

**Apple 证据仍未完成（open）**：未跑 `xcodebuild`/archive、未开模拟器、未真机安装启动，也没有本候选的截图或设备日志；上述只是本地 Web 产物与 iOS `public` 的逐字节一致性，不等于原生构建或运行验证。

## 2026-12-03 Android 反向导入实测（iOS 合成导出 → Android 1.6.13）

证据：`.tmp/android-e2e/EVIDENCE.md`（隔离 AVD `CialloIsoE2E30`，serial `emulator-5580`，Android 11，Guest 网络在装包前已断开）。输入是同一份 4,846 B iOS 合成导出 `.tmp/reverse/ios-outgoing.ciallo`，SHA-256 `53E193C561DD345C8FCCCDF4037ECB7984B4B3E24BFB941250049B86C537D000`，设备侧副本哈希相同。APK 为 `Ciallo-Reader-v1.6.13.apk`（`com.aistudio.novelreader.kxmpzq`，1.6.13 / 275）。

- **实际合并通过。** 用应用自己声明的 `VIEW` 入口，把**完全相同字节**的导出放进应用 cache（应用 uid + 正确 SELinux 标签）后 `am start -a android.intent.action.VIEW -d file:///…/ios-outgoing.ciallo -t application/octet-stream -n <pkg>/com.example.MainActivity`。应用识别并显示「数据已收到 / 已识别 Ciallo 数据，请选择合并或整机迁移 / 2 本书 · 0 项收藏 · 10 条数据 · 解包约 3 KiB」，点「合并到本机」得到「已完成」，进度 `9 B / 10 B`、**新增 9 项 · 合并 1 项 · 跳过 0 项**。重启应用后书架仍有「跨端测试分类」（计数 2）与导入的「跨端互传漫画」，**两本书存活**。这证明 Android 1.6.13 的真实导入代码路径接受并合并 iOS 合成导出。
- **Settings 文件选择器路线未走通。** 从 Settings → `数据管理` → `设备互传与备份` → `打开已有备份或分享文件` 打开的 SAF/DocumentsUI 能列出该文件，但条目点击无反应，直接打开报 `EACCES (Permission denied)`：`adb push` 创建的文件属于无关 app uid，阅读器无权限读取。**该路线仍 open**，本次成功导入走的是上面的 `VIEW` handler，不是选择器。
- 边界：仅隔离模拟器与合成导出；未改源码/测试/构建，未动 Git 或远端，未用真实用户数据。Android 侧 cleanup 已完成（`emu kill`，无残留模拟器进程；adb server 保留），临时 `android-home` 下的两份 adb key 副本已按 `Remove-Item -LiteralPath` 逐个删除并验证不存在；宿主 `.android` 原件未触碰。

## 2026-12-04 00:34 截止检查点：本地构建、iOS 拷贝与逐字节对拍

本轮只执行**一次** `npx vite build --configLoader native`，随后**一次** `npx cap copy ios`；未改 `src/`，未跑 `tsc`/`eslint`/全量测试，未动 Git/远端，未联网。工作目录 `IOS/`，Windows，UTC+8。

**构建前后源码快照（四份文件 SHA-256 与字节数均一致，mtime 未变，无 stale）：**

- `src/ui/pages/ComicReaderPage.tsx` 264,942 B / `195F4726C80992D7A05DC7BC0E222EDE4C9BAF55267567F2A35F92E4AE655757`
- `src/core/comic/comicHarismCurl.ts` 67,780 B / `E5422613B95A99A8E1D3FE95947FD24B9F1917D78485E3955D7B673BA8373ECA`
- `src/platform/web/webCurlGl.ts` 38,943 B / `E39488691A6D3C6FAA2241BE7F4E59A32708088BE1B44A689E69A3FAAE3C9578`
- `src/styles/onboarding.css` 10,800 B / `7B40F94BDB58C3A9BD22F3279D73B66E1F290FA1ACA131483F072AC53AD1E236`

**命令与结果：** `vite build` exit 0，1.61s，999 modules；`cap copy ios` exit 0，copy 167.48ms。`dist/index.html` 与 `ios/App/App/public/index.html` 同为 9,844 B / `86C5C1183511EADD8C12AFD72D200149A54CF7FC8E63B110F912A44B25B866BF`；HTML 引用的 **106** 个 JS/CSS 两侧 size + SHA-256 全部一致（0 mismatch）。入口 `assets/index-B5x4VCo3.js` 2,061,808 B / `68B795126FA90860FE7D8B2B54BF4C352F26DC4A5BEEF88439C08DD57DAC8499`，`assets/index-CtYiim7T.css` 394,241 B / `8698D3AB51C1BC595C928E2B14F35121FFCE6C0FF27C3508EBBD1A56FCE4CA33`；dist 与 public 同值。`node scripts/sync-ios-version.mjs --check` exit 0：`iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`。

**并发变更：** 上述四份文件在快照 → 构建 → 拷贝 → 复测全程哈希一致，未发现并发写入；本轮未因 stale 重建。当前源码报告的 2dp rect refinement 8 个定向测试、onboarding 文案 extra insets 移除 22 个定向测试为**沿用已有结果，本轮未重跑**。

**先验证据（保留，不并入本候选）：** Windows WebKit mobile shell **3/3**，由 root 在 **00:07** 测得，对应 **23:48** HTML `908EE52AF6CE…`；**Apple native open**。本轮未跑 WebKit/模拟器/Xcode，故该结果不能视为对当前 `86C5C118…` 候选的验证。

## 2026-12-04 00:40 WebKit 411dp onboarding 与 Android 同字节复导（仅记录）

本轮只追加证据，不改运行时、测试、账本逻辑或远端，也不动 Git。

**Web 候选（Windows Playwright WebKit，不是 WKWebView）。** 最新拷贝的 iOS Web bundle HTML
`ios/App/App/public/index.html` 为 SHA-256 `86C5C1183511EADD8C12AFD72D200149A54CF7FC8E63B110F912A44B25B866BF`
（与 `dist/index.html` 同值；本轮复算一致）。该 bundle 经 `127.0.0.1` 在 Windows Playwright WebKit 里以
**411×891 CSS px** 视口加载；Android 侧截图为 **420dpi**，对应约 **411dp** 宽。新鲜 onboarding 文案实测
**左/右 inset 均为 0px、单行**。证据：`.tmp/dec04-webkit-evidence/onboarding-candidate-411dp.png`
（1079×2339 px，按 2.625× 折算 411×891 CSS px）。**边界：** 这只是桌面 WebKit 浏览器结果，
既不是 WKWebView，也不是 Apple 模拟器/真机；不作任何 Apple 原生或像素级一致声明。

**Android 1.6.13 Settings SAF 路线（同一份字节复导）。** 证据目录
`.tmp/android-e2e/qa2-settings-picker/`。输入仍是 **4,846 B** 的 `ios-outgoing.ciallo`，
SHA-256 `53E193C561DD345C8FCCCDF4037ECB7984B4B3E24BFB941250049B86C537D000`（`export-digest.txt`），
与上一轮 `VIEW` 导入用的是**完全相同字节**。

- `ui17.xml`：SAF/DocumentsUI 选中该文件后，应用确认页显示 **2 本书 · 10 条数据**（另有 0 项收藏）。
- `ui18-merge-result.xml`：结果为**已完成**，但计数是 **新增 0 项 · 合并 0 项 · 跳过 10 项**，
  且明确提示「这份数据已导入，无需重复接收」。这是**重复导入被完整跳过**，不是一次新的合并成功。
- `ui19-shelf.xml`：书架仍是既有合成数据——「跨端互传漫画」与「跨端测试分类」（计数 2），
  没有新增书；与上一轮导入后的状态一致。截图 `shots/01-launch.png` … `19-shelf-final.png`，
  逐文件 SHA-256 见 `SHA256SUMS.txt`。

**实际交互范围（不得外推）。** 该文件在 DocumentsUI 中可见，但本轮**普通点按没有成功打开**；
最终是先用方向键把焦点移到 `ios-outgoing.ciallo` 行（`ui15.xml` 焦点在 zip 行，`ui16.xml` 焦点移到 ciallo 行），
再按中心键触发。`shots/16-after-center.png` 与 `17-import-confirm.png` 哈希相同，也说明确认页是中心键之后出现的。
因此**不能**据本轮写「普通点按可用」。对这份已测样本，Settings SAF 路线不再算 open；此前那次
`EACCES (Permission denied)` 的 blocked 记录只作历史，不再代表当前样本状态。边界仍是隔离模拟器 + 合成导出，
未改源码/测试/构建，未动 Git 或远端，未用真实用户数据。

## 2026-12-04 01:24 最终本地构建、iOS 拷贝与产物对拍（仅记录）

本轮只做一次收尾构建，未改源码、测试、账本或 Git，未联网，未跑单测/`tsc`/lint（两处定向证据沿用已通过结果，不重跑）。

**两处运行时源码构建前后快照（SHA-256 全值、字节数、mtime 均一致）：**

- `src/ui/pages/ComicReaderPage.tsx` 268,077 B / `20781A78D5EEE73D5C38F441FA9A453D6C4DCD391007EBF0C015A02A573658EF`（mtime `2026-12-03T17:20:52Z`）
- `src/ui/pages/SettingsPage.tsx` 154,384 B / `50E2A1C9FB6FB66C43D5AD5C081C1E10A8CAA600590DA0C9D55E03B4241A46CF`（mtime `2026-12-03T17:06:44Z`）

**命令与结果：** `npx vite build --configLoader native` → exit 0，1.48s；`npx cap copy ios` → exit 0（copy 158.95ms，整体 209.86ms）。`dist/index.html` 与 `ios/App/App/public/index.html` 同为 **9,844 B / `1CB924EEEF768A92DB0A9E62B69689DC6262B9D3053DF2DAA41D4D340A7B6C61`**；HTML 引用的 **106** 个 entry JS/CSS（102 JS + 4 CSS）两侧 size + SHA-256 **全部一致，0 mismatch**。入口 `assets/index-COHxDuZS.js` 2,062,353 B / `8CDF6596D23E558248BA4FD69EDBD1F9CD888567BF9DB06D6FC221FBA8F9F33D`，`assets/index-CtYiim7T.css` 394,241 B / `8698D3AB51C1BC595C928E2B14F35121FFCE6C0FF27C3508EBBD1A56FCE4CA33`，dist 与 public 同值。`node scripts/sync-ios-version.mjs --check` → exit 0：`iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`。

**已核验范围（沿用，本轮未重跑）：** solo DOUBLE curl appearance 在 LTR/RTL/SINGLE 下 `comicCurlPageRectHandoff` 9/9 通过；Settings 卸载时延迟删除在途导入 ZIP，`settingsPortableBackupEntry` 6/6 通过；两者此前的全量 `tsc` 与定向 lint 均通过。

**边界：** 只证明上述命令在当前树通过、`dist` 与 iOS `public` 逐字节同源。**Apple 原生仍不可用（open）**：未跑 `xcodebuild`/archive、未开模拟器或真机、无本候选截图/设备日志。硬件历史最新仅为本地模拟器 **v1.2.4 (205)** 的 **19 probes passed**，**不是当前 iOS 实际**。**pre-receipt 硬杀死窗口仍开放**：在写入 Settings staging receipt 之前强制终止进程，仍需另行验证暂存清理/恢复语义。未动 Git/远端，未新增源码、测试、账本或日志扫描。

## 2026-12-04 01:45 Settings 便携备份/暂存收据定向验证（仅记录）

本轮只跑指定验证，未改 Swift/测试/源码，未动 Git/远端，未联网，未跑 `cap copy`，也未覆盖 `dist` 或 `ios/App/App/public`。

- `node node_modules/vitest/vitest.mjs run tests/unit/settingsPortableBackupEntry.test.tsx tests/unit/settingsStageReceipt.test.ts --configLoader native --pool threads` → exit 0，**2 个文件 / 15 个测试全过**（4.17s）。
- 覆盖点：v1 备份保持兼容、v2 精确保留（reservation）；可重试删除失败时恢复指针、不误清暂存状态。
- `npm run typecheck:ci`（`tsc --noEmit`）→ exit 0，无诊断。
- 仅在上述全绿后跑一次 `npx vite build --configLoader native --outDir .tmp/restore-lease-build` → exit 0（1.28s，1000 modules，342 个文件）。产物 `.tmp/restore-lease-build/index.html` 9,844 B / `2C1FDE141D46E9C39000A86F8A1B5CC1650DA0249FDB3C30BC933F7378CF4A4A`；HTML 引用的全部 entry JS/CSS 与 `/splash/splash_ciallo_logo.png` 均存在（0 missing），入口 `assets/index-bxhngFW6.js`（2,062.78 kB）。仅告警 `INEFFECTIVE_DYNAMIC_IMPORT` 与 >500 kB chunk，非失败。
- 未覆盖验证：`dist/index.html` 与 `ios/App/App/public/index.html` 复测仍为 **9,844 B / `1CB924EEEF768A92DB0A9E62B69689DC6262B9D3053DF2DAA41D4D340A7B6C61`**，目录文件数 342 / 344 与构建前一致；新 Swift 代码**尚未经 Apple SDK 校验**，本轮 Windows 上未跑 Xcode/`xcodebuild`、模拟器/真机、原生 self-test，故 Apple 原生仍 open。

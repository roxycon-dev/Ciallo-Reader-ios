# 三端更新契约（Android 权威 → iOS / Web）

> **本文是可执行文档。** `tests/parity/threeEndContract.test.ts` 会解析这份文件里出现的每一条
> `node scripts/*.mjs`、每一条门禁命令、以及下面 `CONTRACT-NUMBERS` 区块里的每个数字，然后：
> ① 命令必须真的存在（脚本在、子命令在脚本源码里出现过）；② 门禁命令必须在 `package.json`
> 或 `.github/workflows/ci.yml` 里真的有人跑；③ 数字必须等于当场跑出来的结果。
> 改脚本 / 改 CI / 改账本而不改本文 → 测试红；反过来说，**任何无法被这一步复核的命令行都不许写进本文**。
>
> 这份文件取代散落在 `HANDOFF_PROMPT.md`、`ANDROID_IOS_UPDATES.md` 与各脚本注释里的「怎么更新」知识：
> 那三处继续放**背景**，本文只放**动作**。Git 权威提交 `48df76026a`（Android 1.6.13 / 275，515 个参考文件）只读。
> 历史：`4df54b3656`（Android 1.6.11 / 272）是上一版 pin，正文里标了「2026-11-29 / 1.6.11」的实测记录原样保留。

---

## 0. 一页速查

| # | 动作 | 命令 | 通过时看到什么 |
|---|---|---|---|
| 1 | 钉住「变了什么」 | `node scripts/android-baseline.mjs status <newCommitOrTag>` + `node scripts/parityScope.mjs <oldPin> <newPin>` | `Android scope: … → …` 与 `N/M changed production file(s) need no new mapping.`；`--strict` 退出码 `2` = **还有活** |
| 2 | 每个改动的 Kotlin 文件 → iOS 归属 | 读 `tests/fixtures/parityLedger.json` 的 `owners[]`（源：`scripts/parityLedger.mjs` 的 `FILE_MAP`） | 该文件有 `iosOwners`；`— none mapped` = 先补 `FILE_MAP`，别改生产代码 |
| 3 | 修移植 | 常量/行号/字面量一律走 `tests/helpers/androidReference()` | 断言里出现的是 `readFileSync(androidReference('…'))`，不是抄来的字面量 |
| 4 | 证明它 | 八道门禁（见 §4） | 八条全绿；**不许**给新门禁挂 `continue-on-error` |
| 5 | 刷新 pin | `node scripts/android-baseline.mjs refresh <commit>`，再 `node scripts/android-baseline.mjs verify` | `Android 1.6.13 <sha10> · N reference files` / `… · verified N reference files` |

---

## 1. 钉住「这次变了什么」

在 `IOS/` 下跑。Android 权威树默认是同级的 `../novel-reader`（`CIALLO_ANDROID_ROOT` 可改）。两个命令都**只读**本地 Git：不 fetch、不写 index、不动 Android 工作区。

```sh
node scripts/android-baseline.mjs status <newCommitOrTag>
node scripts/parityScope.mjs <oldPin> <newPin>
node scripts/parityScope.mjs <oldPin> <newPin> --json
node scripts/parityScope.mjs <oldPin> <newPin> --strict
```

**`status` 的输出形状**（`scripts/android-baseline.mjs` 的 `status()`）：

```
Android 1.6.13 48df76026a → <toSha10>
M	app/src/main/java/com/example/ui/reader/ReaderScreen.kt
A	app/src/main/res/values/strings.xml
```

第二行起是 `git diff --name-status` 的原始行（`M`/`A`/`D`/`T` + TAB + 路径，范围是 `releasePaths`：`app/src/main`、`app/schemas`、`app/build.gradle.kts` 与三个 `*-core/src`）。没有任何改动时那一行是定句：
`No changes to Android app sources, resources, build settings or schemas.`

**`parityScope` 文本输出形状**（人读；`--json` 是给脚本用的同一份数据）：

```
Android scope: <from10> → <to10> (pinned reference <pin10>, 1.6.13)
production files changed: 37 · areas: 12 (..., ui/reader, ...)

AREA ui/reader (4)
  M com/example/ui/reader/TouchZones.kt
    iOS:   src/core/reader/touchZones.ts  src/ui/components/reader/TouchZoneEditor.tsx
    test:  tests/parity/enumTablesParity.test.ts

ACTION REQUIRED (2)
  A com/example/ui/NewThing.kt
    next: add the iOS owner for 'com/example/ui/NewThing.kt' to FILE_MAP in scripts/parityLedger.mjs

35/37 changed production file(s) need no new mapping.
```

- `--json` 的顶层键恒为五个：`android` / `summary` / `areas` / `actionRequired` / `otherChanges`。空区间时 `areas` 与 `actionRequired` 是 `[]`，**不是缺字段**。
- `--strict` 的退出码是唯一判据：`0` = 没有 actionable 项；`2` = **work remains**（有未映射、owner 不存在、仍有 `gap` 声明、或没有确定性测试读该文件）；`1` = 用法/git 错误。
- 区间为空（`<oldPin>` 与 `<newPin>` 解析到同一提交）时输出 `Nothing to do.`，退出码 `0`（`--strict` 下也是 `0`）。
- `ACTION REQUIRED` 段与 `--json` 的 `actionRequired[]`、与 `--strict` 的退出码**同源**（都是 `file.actionable`），三处不会互相矛盾。

---

## 2. 每个改动的 Kotlin 文件 → iOS 归属

归属表只有一处权威：`scripts/parityLedger.mjs` 的 `FILE_MAP`（Kotlin 相对路径 → iOS 文件数组）。
`node scripts/parityLedger.mjs` 把它和「自动推断」一起写进 `tests/fixtures/parityLedger.json` 的 `owners[]`，
`parityScope` 只**复用**这份 fixture，不再自己维护第二张表。**不要手改 fixture，也不要手改 `owners`。**

**未映射的失败模式（真实发生过，不是假想）：** 没有登记的文件会落到自动推断 —— 「含该文件 ≥2 个有区分度声明名的 TS 文件」。
`GodCoverCropScreen.kt` 没有任何 `composable(...)` 目的地（`MainActivity.kt` 里查不到它，它由 `god/GodMomentSheet.kt:597-607` 的 `if (showCrop)` 内联渲染），
于是自动推断把文件名在 `src/App.tsx` 的**删除记录注释**里的两次出现当成归属，把 `App.tsx:27`（一行注释）记成它的 iOS 位置。
危害：`owners` 非空 → 「未映射」判据不触发 → `--strict` 与矩阵可以一路绿，而那个组件其实一行都没移植。
**修法只有一条**：往 `FILE_MAP` 补一条显式映射（`GodCoverCropScreen.kt` → 裁剪页 + 内联宿主 + 引擎三件套），然后重跑 `node scripts/parityLedger.mjs`。

判断一个文件「已经映射好」的最低条件 —— 这四条**就是** `parityScope` 的 `file.actionable` 判据，
缺任何一条，`--strict` 就退出 `2`（与文本 `ACTION REQUIRED` 段、与 `--json` 的 `actionRequired[]` 同源）：

1. `tests/fixtures/parityLedger.json` 的 `scan[]` 里有这条 `rel`（否则报 `not in … — run node scripts/parityLedger.mjs`）；
2. ledger 里登记的 `owners[]` 里至少一个路径在磁盘上存在（`existsSync` 为真；全都不存在 = 等于没映射）；
3. 该文件没有 `status: 'gap'` 的声明；
4. 有测试读这份 Kotlin 原文：`scripts/parityMatrix.mjs` 的 `TEST_COVERED` 登记了它 **或** `tests/**` 里用
   `androidReference()` 且引用了该路径/文件名（兜底命中记为 `discovered` / `discovered-weak`）。
   两者都没有 → `no deterministic test reads this source file`。

另有两条**故意**不进 `actionable`（只提示，不会单独让 `--strict` 失败）：`discovered-weak`（只按文件名命中，
可能就是误命中）与 `unwired`（owner 没有被 `src/**` 的字面量 import 到，动态 import 解不出来）。

---

## 3. 修移植：Kotlin 源出的值只能读，不能抄

**规则（没有例外）：** 任何在测试里被断言的 Kotlin 来源值 —— 常量、默认值、行号、行号区间、字符串字面量、枚举序数 ——
必须通过 `tests/helpers/androidReference('<app/src/main/java/…>')` 拿到原文再解析/断言，**不许**把值抄进测试：

```ts
// 对：值来自 Kotlin 原文，快照漂移会自动变红
const source = readFileSync(androidReference('com/example/ui/wenku/WenkuTokens.kt'), 'utf8');
expect(OPEN_MS).toBe(Number(/const val WENKU_OPEN_MS = (\d+)/u.exec(source)?.[1]));

// 错：抄来的 880 谁也没读，两端一起改也照样绿
expect(OPEN_MS).toBe(880);
```

理由：抄写把「两端对拍」退化成「测试对着自己」。`androidReference()` 先解析
`tests/reference/android/**`（钉住的只读快照，CI 靠它跑），快照缺失才回落到同级 live 树 ——
所以断言的对象永远是 **pin 那一版**的 Kotlin，而不是本机 checkout。

---

## 4. 证明它：八道门禁

工作目录 `IOS/`。八条缺一不可，顺序按 CI 的 `gates` → `web-build` 链：

```sh
npx tsc --noEmit
npx eslint src tests --max-warnings=0
npx vitest run
npx vite build
node scripts/parityLedger.mjs
node scripts/parityMatrix.mjs
node scripts/audit-color-mix.mjs --strict
node scripts/android-baseline.mjs verify
```

| # | 门禁 | 通过判据 | 本次实测（第 1/2/3/4/7 行是 2026-11-29、pin 1.6.11 的全量实测，本轮未重跑；第 5/6 行是 2026-12-03 本轮重跑的生成器实测值；第 8 行是 pin 1.6.13 的当场输出） | 谁复核 |
|---|---|---|---|---|
| 1 | `npx tsc --noEmit` | 0 error（无输出即通过） | 0 error，exit 0 | 散文（§7） |
| 2 | `npx eslint src tests --max-warnings=0` | 0 problem / 0 warning（范围是 `src` **和** `tests`，只 lint `src` 等于放过整个测试层） | 0 problem，exit 0 | 散文（§7） |
| 3 | `npx vitest run` | 全套（`vitest.config.ts` 的 `include`：`tests/unit` + `tests/parity` + `tests/port`，不带路径过滤） | `Test Files 637 passed (637)` / `Tests 12013 passed (12013)`，326 s | 散文（§7） |
| 4 | `npx vite build` | 构建成功（`web-build` / `cap-sync` 都跑它，失败会挡住产物） | 本轮未跑（本次禁构建）；CI `web-build` 与 `cap-sync` 跑 | 散文（§7） |
| 5 | `node scripts/parityLedger.mjs` | exit 0，且四条计数与 §6 一致（**gap 非零不会让它失败**，它只报告） | `files 507 / decls 2157 / port 2146 / gap 6` | **机器复核**（§6） |
| 6 | `node scripts/parityMatrix.mjs` | exit 0，且五个数字与 §6 一致（`MISSING` 归零是交付门槛，不是它的退出码） | `rows=507 PORTED=281 EQUIVALENT=225 ADAPTED=0 MISSING=1` | **机器复核**（§6） |
| 7 | `node scripts/audit-color-mix.mjs --strict` | exit 0（**不带 `--strict` 时它永远 exit 0**，那就不是门禁） | exit 0：627 个 color-mix 折叠点、硬编码白 101/101 已登记、主题六色与 `tokens.ts` 一致 | 散文（§7） |
| 8 | `node scripts/android-baseline.mjs verify` | `… · verified N reference files`，且 N 与 §6 一致 | `Android 1.6.13 48df76026a · verified 515 reference files`，exit 0（把 `CIALLO_ANDROID_ROOT` 指到无检出目录时；本沙箱直接跑会因 `spawnSync git EPERM` exit 1，见 §5） | **机器复核**（§6） |

**新门禁不许挂 `continue-on-error`。** 门禁腐坏的方式不是被删掉，是被悄悄降级：`continue-on-error: true`、`|| true`、`sleep 300`、
范围从 `src tests` 缩回 `src`、`vitest run` 后面多一个路径参数。这些改动在 diff 里只有一两行，Actions 上永远是绿，
于是门禁从「断言」退化成「装饰」。`tests/parity/ciGateInvariants.test.ts` 已经把这九条不变量（八道门禁 + 生产构建）
钉成文本级断言，其中 `continue-on-error` 只允许落在 Playwright e2e 步骤上。**新加一条门禁 = 同时改 `GATE_SPECS`，不是给它加豁免。**

---

## 5. 刷新 pin

```sh
node scripts/android-baseline.mjs refresh <commit>
node scripts/android-baseline.mjs verify
```

`refresh` 从该提交直接读源码（`git ls-tree` + `git cat-file --batch`，不 fetch、不联网），把
`tests/reference/android/**` 里的快照写成该提交的字节，并把 `tests/reference/android/manifest.json` 写成六件：

```
purpose / androidCommit(40 位小写 SHA) / androidVersion(1.6.13) / androidVersionCode(正整数) / fileCount / files[{path, sha256}]
```

`androidVersionCode` 从该提交的 `app/build.gradle.kts` 读（`versionCode`），`fileCount` 恒等于 `files[]` 长度。
成功时打印 `Android <version> <sha10> · <N> reference files`。

`verify` 只做三件事，多一件都不做：

1. 逐文件按 `manifest.files[].sha256` 复算（**先把 CRLF 归一化成 LF 再算**，Windows 工作区的 CRLF 不算漂移）；
2. 拒绝 `files[]` 之外的**多余文件**（`holds N file(s) its manifest does not list (re-run refresh)`，exit 1）；
3. 本机有 pin 提交时，把清单的 `versionName` / `versionCode` 与 `git show <pin>:app/build.gradle.kts` 交叉核对。

**边界（写在这里免得下次又误会）：** `verify` **不**判断 Android 工作区是否干净 —— 它只读**提交对象**，不看 dirty / 未提交 / 未 push。
「`refresh` 之前 Android 树是干净的」是**人工前置条件**；`verify` 通过只说明「快照与清单自洽且与 pin 提交的版本号一致」。
本机有分隔的 Android 检出时，第 3 步会真的起 `git`（`git rev-parse` + `git show <pin>:app/build.gradle.kts`）——
Windows 的 DSH 沙箱里嵌套 `spawnSync('git', …)` 目前报 `EPERM`，于是 `verify` 会 exit 1 并明确点名路径，
**不会**降级成「没有检出」的绿色跳过。要让这一轮仍能核验快照，把 `CIALLO_ANDROID_ROOT` 指到一个不存在的路径：
此时第 3 步按既定契约跳过并打一句 note，第 1/2 步（逐文件 sha256 + 多余文件）照常跑完。

---

## 6. 会被机器复核的数字

`CONTRACT-NUMBERS` 区块里的每一行都会被 `tests/parity/threeEndContract.test.ts` 当场重算：前 9 行来自
`node scripts/parityLedger.mjs` / `node scripts/parityMatrix.mjs` 的 stdout，后 3 行来自
`tests/reference/android/manifest.json` 与 `node scripts/android-baseline.mjs verify` 的可解析部分。
**数字变了不改这里 → 测试红**，这正是「更新便宜」的自检。

**刷新方法（改完 `src/**` 或 `tests/**` 之后跑一次，30 秒）**：

```sh
node scripts/parityLedger.mjs
node scripts/parityMatrix.mjs
```

把两条 stdout 里的 `files` / `top-level decls` / `port` / `gap` 与
`rows=… PORTED=… EQUIVALENT=… ADAPTED=… MISSING=…` 抄进下面六行（`pin.*` 三行只在换 pin 时变）。
这是本文唯一需要手抄的地方，代价是六个数；抄错的后果是立刻红，不是静默漂移。

<!-- CONTRACT-NUMBERS-START -->
```text
ledger.files = 507
ledger.decls = 2157
ledger.port = 2146
ledger.gap = 6
matrix.rows = 507
matrix.PORTED = 281
matrix.EQUIVALENT = 225
matrix.ADAPTED = 0
matrix.MISSING = 1
pin.version = 1.6.13
pin.commit = 48df76026a
pin.referenceFiles = 515
```
<!-- CONTRACT-NUMBERS-END -->

上面这 12 个键是**封闭集合**：多一个没被复算的键、少一个该有的键，测试都会红。
另外：`ledger.gap` / `matrix.MISSING` 不是 CI 门禁 —— `parityLedger.mjs` 与 `parityMatrix.mjs` 无论 gap 多少都 exit 0，
它们只**报告**缺口。把 `MISSING` 压到 0 是交付门槛（人工判据），不是这两条命令的退出码。

> **2026-12-04 00:40 当场重跑（现行）：** 上面 `ledger.*` / `matrix.*` 九行取自本轮在 `IOS/` 下**各执行一次**的
> `node scripts/parityLedger.mjs` → `files 507 / decls 2157 / port 2146 / gap 6`（同时报告 `named 2 / adapt 3`），
> `node scripts/parityMatrix.mjs` → `rows=507 PORTED=281 EQUIVALENT=225 ADAPTED=0 MISSING=1`（两条都 exit 0）。
> 相对上一组的 `port 2144 / gap 8`，正是新证明的 `rectsCloseEnough`（Kotlin `ComicHarismCurl.kt:1207`）与
> `pageRectsClose`（`:1213`）两条从 `gap` 转为 `port`（实现 `src/core/comic/comicHarismCurl.ts:430/440`，
> 断言 `tests/unit/comicCurlPageRectHandoff.test.tsx`）；其余 6 条 `gap` 仍全部落在同一 Kotlin 文件，所以 `MISSING=1`。
> 没有用假锚点或改状态来抹平，`pin.*` 三行不变。抄数规则不变：任何一条命令重跑后与这里不符，测试立刻红。

> **2026-12-03 当天记录（历史，已被上面的 2026-12-04 重跑取代）：** 当时为
> `files 507 / decls 2157 / port 2144 / gap 8` 与 `rows=507 PORTED=281 EQUIVALENT=225 ADAPTED=0 MISSING=1`，
> 8 条 `gap` 全在 `com/example/ui/comic/ComicHarismCurl.kt`。保留作历史，不再代表当前树。

> **2026-12-02 pin 换到 1.6.13 后：** 当时这组数里只有 `pin.*` 三行随 pin 变：
> `1.6.13 / 48df76026a`（`48df76026a211507b390509cd16637daa89f7714`），参考文件仍是 515 份。
> 当次 `ledger.*` / `matrix.*` 九行为 `2142 / 14`、`279 / 224 / 0 / 4`（`files 507 / decls 2157` 不变），
> 取自工作区里**已生成**的 `docs/PARITY_LEDGER.md` / `docs/PARITY_MATRIX.md`
> 与 `tests/fixtures/parityLedger.json`（2026-12-02 那一次生成的结果）。它们与换 pin 前的 1.6.11 那组
> （`2141 / 2140 / 0`、`282 / 225 / 0`）不同 —— 变的不是 pin，是 `src/**`、`tests/**` 与 `FILE_MAP` 的改动。
> 那一轮**没有**重跑这两个脚本（沙箱里嵌套 `spawnSync` 报 `EPERM`），所以那九行是「生成物快照」，不是当轮实测。
> 这组 `2142 / 14`、`279 / 224 / 0 / 4` 是**历史值**，已被上面的 2026-12-04 重跑取代，不再代表今天。

> **2026-11-29 1.6.11 重跑记录（历史，pin 已于 2026-12-02 换成 1.6.13）：** 当时这组数换成 Android pin
> `1.6.11 / 4df54b3656`（515 个参考文件）之后的实测值 —— `port 2140 + adapt 1 = decls 2141`、`gap 0`、
> 矩阵 `MISSING 0`（`PORTED 282 + EQUIVALENT 225 = 507`）。此前 `503 / 2127 / 2126 / 221` 是 1.6.9 快照的旧值。
> 那组数是 1.6.11 的实测值，保留作历史，不再代表今天。

> **历史记录（2026-11-28，已被上面的 1.6.11 数字取代）：** 当时这组数记录的是**当时树**的实测值。拍下那组数时，
> 工作区里 `src/core/source/js/jsSourcePatches49.ts` 与 `tests/unit/jsSourcePatches49.test.ts` 已被删除
> （`git status` 记为 ` D`），于是 `port` 从 2127 降到 1693、`gap` 升到 433、矩阵 `MISSING` 升到 185。
> 那不是文档写错，是本文拒绝把「记忆里的旧值」当成事实：把那两个文件恢复（`git checkout -- <path>`）后，
> 重跑上面两条命令、重抄六行，数字回到 2127 / 0 / 0（1.6.11 之前的口径）。
>
> 顺带说明一条**必须写下来**的边界：`parityLedger.mjs` / `parityMatrix.mjs` 无论 gap 多少都 exit 0，
> 所以它们**不是**「缺口已清零」的门禁。`MISSING = 0` 是交付门槛（人工判据），不是退出码。

---

## 7. 哪些仍是散文（不可机器复核，别假装复核了）

| 声明 | 为什么复核不了 |
|---|---|
| §4 表里第 1/2/3/4/7 行的**实测数字** | 这五条要跑整套工具链：vitest 全套这次 326 s、`vite build` 会写 `dist/`、`tsc`/`eslint` 全树各几十秒。让契约测试去跑它们，等于每个测试文件都付一份全量代价，且把「单测」变成「跑全仓」。它们由 CI 的 `gates` / `web-build` 负责，本文只保证**命令与判据**被复核（§4 的 b 项）。`637 / 12013` 是含本测试在内的观测值，会随任何新增测试变化 —— 正因为它每次都变，才不能塞进封闭的 §6 数字区块。 |
| 「两端行为等价」「用户看到的一样」 | 属人/真机观感。可复核的只有它的**必要条件**：断言读的是 Kotlin 原文（§3）+ 有测试登记（§2 第 4 条）。必要不等于充分，矩阵的 `EQUIVALENT` 就是这条差距的登记处。 |
| iPhone 真机 / 模拟器 / macOS runner 上的结果 | Windows 本机跑不出 `xcodebuild` / `simctl` / WebKit 真机行为；证据只在 `native-ios.yml` 的产物里。 |
| Android 工作区是否干净、pin 提交是否与上游同步 | `verify` 契约边界明确不看（§5）。要么人工前置，要么另开命令 —— 现有脚本没有。 |
| 「以后更新还很便宜」这句话本身 | 它是全部五步可执行之后才成立的**结论**，不是可断言的事实。可断言的是它的代价上限：一条 `parityScope --strict` 退出码、一个 `FILE_MAP` 条目、八条门禁。 |

---

## 附：这份文件的三个来源（不要再去别处找「怎么更新」）

| 原来散在哪 | 现在只剩动作在本文 | 那边还留什么 |
|---|---|---|
| `docs/HANDOFF_PROMPT.md` | §0–§5 全部 | 任务书：缺口清单、踩过的坑、每轮节奏 |
| `docs/ANDROID_IOS_UPDATES.md` | §1、§4、§5 | 交接记录：每个功能的中/英对拍细节与验收场景 |
| `scripts/android-baseline.mjs` / `parityScope.mjs` / `parityLedger.mjs` / `parityMatrix.mjs` 头注释 | §1–§5 的命令与输出形状 | 逐条契约的**实现注释**（边界、降级、退出码来源） |

# 下一个会话的交接提示词

> 直接复制下面「提示词正文」整段粘到新会话即可。
>
> 生成时间：2026-11-20 · 最近刷新 **2026-12-03**（此前正文仍是 Android 1.6.9 / `a9c3baa454` / 270 口径，已过期）
>
> 现行 pin：**Android 1.6.13 / `versionCode = 275` / commit `48df76026a211507b390509cd16637daa89f7714` / 515 份参考文件**。
> 核查时 iOS HEAD：**`0adefa8478a61a324f8f5dfdfe2253e73c0cac93`**（只读；本会话未做任何 Git 写操作）。
> 核查时工作区快照：**100 条改动**（65 tracked，含本文件；35 untracked），均未 stage。兄弟 agent 仍在改 `src/**`，数字会变，新会话自己重数 `git status`。
>
> 命令与证据以 **`docs/THREE_END_UPDATE_CONTRACT.md`** 和 **`docs/ANDROID_IOS_UPDATES.md`** 为准；本文只留交接口径、硬约束和仍未关闭的事项，不重复抄命令输出。

---

## 提示词正文

```
你在 Windows 工作区 `C:\Users\GuanXingRen\Downloads\novel-reader (1)` 里继续一个已进行很久的移植工程。只读权威源是 `novel-reader/`（Android 1.6.13 / versionCode 275 / commit 48df76026a211507b390509cd16637daa89f7714，参考快照 515 份文件），移植目标是 `IOS/`（TypeScript + Vite + React 19 + Capacitor 8，iOS 16.0，引擎是 WebKit）。

硬约束（不可谈判）
1. `novel-reader/` 只读，一个字节都不改。
2. 不删测试、不放宽断言、不加 continue-on-error 让门禁变绿。
3. 每条结论都要有读 androidReference() 真实 Kotlin 原文的测试；只校验字面量存在的弱断言不算。
4. 不用「Web 没有对应能力」收尾；缺端口就补 interfaces.ts + web/ + ios-native/ 三层。
5. 中文回答。

当前口径（2026-12-03 交接视图，先读再引用）
- pin 的三个不可变值：`1.6.13` / `275` / `48df76026a211507b390509cd16637daa89f7714`，参考文件 `515`。`tests/reference/android/manifest.json` 的 `androidCommit` / `androidVersion` / `androidVersionCode` / `fileCount` 与 `files[]` 长度都是这组值。
- 2026-12-03 本会话只读复核：`node scripts/sync-ios-version.mjs --check` → `iOS pbxproj 1.6.13 (275) · Android 1.6.13 (275) · 48df76026a · in sync`，exit 0；`npx tsc --noEmit` → 0 error，exit 0。除这两条外没有重跑门禁。
- 不要再说 Android 1.6.9 / 270、511 份参考文件或 503 个 Kotlin 文件：那是 2026-11-28 的旧快照。1.6.11 / 272 也只是 2026-11-29 的上一版 pin（`4df54b3656`），保留为历史。
- 不要直接引用「gap 0 / port 2127 / PORTED 282 / EQUIVALENT 221」这组 1.6.9 数字。当前 `THREE_END_UPDATE_CONTRACT.md` 的生成物（2026-12-04 00:40 当场各重跑一次）是：
  ledger `files 507 / decls 2157 / port 2146 / gap 6`（`named 2 / adapt 3`）；
  matrix `rows=507 / PORTED=281 / EQUIVALENT=225 / ADAPTED=0 / MISSING=1`。
  这组数是 2026-12-04 本轮当场重跑的实测值（两条命令都 exit 0）；比上一组 `port 2144 / gap 8` 多的两条正是 `rectsCloseEnough` / `pageRectsClose`。`MISSING=0` 是人工交付门槛，不是 `parityLedger.mjs` / `parityMatrix.mjs` 的退出码。
- 四态口径不变（2026-11-20 用户确认）：PORTED = gap 0 且 TEST_COVERED 有读 Kotlin 原文的强断言；EQUIVALENT = gap 0 且 owners 至少一个文件被 tests/** 直接 import；ADAPTED = gap 0 但两者皆无；MISSING = 仍有 gap。
- **46 tests / build 是 2026-12-03 的定向门与构建记录，不是新的全量测试数。** `4 files / 46 tests` 加 `vite build` / `cap copy ios` 只能当定向门和构建证据（`ANDROID_IOS_UPDATES.md` 对应小节的标题仍写 2026-12-02）；本轮未重跑，当前全量测试文件数/用例数未知。最终收口门是 2026-12-03 的 typecheck/lint 加 **45 tests**；`46` 是此前记录的 4 文件定向门数，两者都不当全量基线。旧 `604 files / 11417 tests` 是 2026-11-28 1.6.9 口径，已过期，不能搬用。

- **本轮验证补充（已核实，不需再翻旧日志）：** Settings 自有阶段恢复为 `3 files / 18 tests` 的定向门，仍留精确的「receipt 前 kill 窗口」未闭合；Android fixture 重导出后已核对 pinned receiver 的检查项，但 Android 真实导入仍未做，且 pinned Android receiver 仍会丢失 `local_<bookId>` 引用；更早的 Web Edge smoke 中 onboarding、shelf、settings 均显示 `1.6.13`。

- **Settings 残留窗口（2026-12-03 补充）：** receipt 之前的那段原生窄窗口只在 receipt 之后被 18 个用例覆盖，属已知残留，不是新缺口。
- **跨端归档字节（2026-12-03 补充）：** 已审计跨平台归档字节与 Android receiver 的对应关系；`local_<bookId>` 仍是当前 Android 侧问题，原生导入仍未执行。

下一步（按这个顺序）
1. 先处理账本里仍开着的 `MISSING=1` / `gap=6`（全部落在 `com/example/ui/comic/ComicHarismCurl.kt`）。用 `node scripts/parityScope.mjs <old> <new> --strict` 和 `tests/fixtures/parityLedger.json` 的 `owners[]` 定位；未映射先补 `scripts/parityLedger.mjs` 的 `FILE_MAP`，不许手改 fixture，也不许为了让数字变绿而删 gap 声明。
2. 三条「无同名导出」的 UI composable 仍未收口：`DiscoverGlass` / `DiscoverEmptyState` / `GodThumbCache`（`GodThumbCache` 是 12MB LruCache，Web 归宿主）。要么补同名导出并进 `TEST_COVERED`，要么写进 `ADAPTATIONS` 并给出「Kotlin 文件:行号 → iOS 文件:行号 + 平台原因」。
3. 原生验收的记录方式改成「同源码状态」而不是笼统的「真机未验证」。当前缺的是三件可复核信息：
   ① 实际 Xcode 版本/路径（工程要求 Xcode 26+；`ci.yml` / `build-ipa.sh` 都断言 `Xcode 26.`，CI 的 `native-ios.yml` 跑在 `macos-26`）；
   ② 实际模拟器或设备（`scripts/select-ios-simulator.py` 只给候选优先级 iPhone 16e → iPhone SE (3rd generation) → iPhone 17 → iPhone 16，未记录本轮 UDID / iOS runtime）；
   ③ 与当前 `dist/` / `ios/App/App/public/` 同一状态下的启动截图、`reader-capabilities.json` 终态与日志。`native-ios.yml` 的 artifact 是受支持的证据来源；本地 Xcode 或真机在**同一份源码状态**下产出的等价日志与截图同样有效。
   在拿到这三项之前，只能写「未验证」，不能写「原生一致」或「像素级一致」。
4. 两条 P0 纪律仍未落地，先量再谈：① 全仓严格 UTF-8 校验进 CI（曾出现 `E2 80 3F` 导致 TS1490 + 一片 TS1005）；② `src/ui/state/` 文件名全小写断言（`AppStore.ts` vs `appStore.ts` 在 APFS 上会变成静默的另一份文件）。现有 CI 没有这两道守卫。
5. 交接卫生：核查时工作区 100 条改动（65 tracked，含本文件；35 untracked）全部未 stage；兄弟 agent 还在改 `src/**`，新会话先自己重数。不要在交接轮里清理或提交。旧记录里的 `tests/unit/__tmp_probe.test.ts` 现已不存在，不要再当待办。

门禁与证据（不要重抄，去源文档看）
- 八道门禁命令、通过判据、`continue-on-error` 边界：`docs/THREE_END_UPDATE_CONTRACT.md` §4；数字区块在该文件 §6，改完 `src/**` 或 `tests/**` 后按 §6 重跑并重抄。
- pin 变更、`refresh` / `verify`、`CIALLO_ANDROID_ROOT` 的 EPERM 降级路径：`THREE_END_UPDATE_CONTRACT.md` §5 与 `docs/ANDROID_IOS_UPDATES.md`「当前状态」的「仍存的边界」。
- 1.6.13 的构建产物、46 tests 定向门、pbxproj 版本号证据：`docs/ANDROID_IOS_UPDATES.md`「当前状态（2026-12-02 收口）」§1.6.13 最终门。
- 历史 IPA 记录（run #40、`1.6.4-264`、commit `f208185`）只属于 2026-11 的旧轮次，不能当作 1.6.13/275 已出包；当前 Windows 本机没有 Xcode，原生出包与安装未验证。
- 当前 `node scripts/parityLedger.mjs` / `node scripts/parityMatrix.mjs` **不是只读**：会重写 `docs/PARITY_LEDGER.md`、`docs/PARITY_MATRIX.md`、`tests/fixtures/parityLedger.json` 与 `.tmp` 下两个 json。声称「只读复跑账本」前先承认这一点。

已知的坑（都踩过）
- `novel-reader/` 的 Kotlin 是 CRLF：跨行断言必须用 /…\r?\n\s+…/，不能写裸 \n。
- PowerShell 双引号里的 `r / `v / `n 会被当转义符吃掉注释文本。注释一律用 write 工具写。
- 行级替换要先 split(/\r?\n/) 再按原 eol 回写，否则 CRLF 文件的锚点全部不匹配。
- not.toContain(...) 会命中你自己刚写的注释（已踩 6 次）。负断言前先滤掉以 * 或 // 开头的行。
- 块注释里嵌 `/** … */` 会把外层注释提前闭合，tsc 报一片 TS1109/TS1005（已踩 2 次）。
- src/core/** 不许出现 document.（coreLayerPurity 用文本匹配）。把 jsoup 的 Document 局部变量命名为 document 会红。
- tests/parity/ 的 include 里没有 .test.tsx，UI 测试要用 .test.ts + createElement。
- PARITY_EXCEPTIONS.md 里写 pending.json / settings.json 会被 exceptionsAudit 当成 iOS 文件路径判缺失，要写成 pending·json。
- 测试标题里嵌单引号会 PARSE_ERROR，用括号或中文引号。
- 最高产的三类真 bug：① 同名占位（TS 里有同名符号但字段/方法全不对，已发现 9 例）；② 端口照着旧版 Kotlin 写（文件头自述行数不对，要重新数一遍）；③ 用 grep | Select-Object -First N 截断后误判「零实现」。
- Windows DSH 沙箱里由 Vitest 再起 node / git 会 `spawnSync EPERM`；`android-baseline.mjs verify` 直接跑可能 exit 1。按 `THREE_END_UPDATE_CONTRACT.md` §5 的 `CIALLO_ANDROID_ROOT` 指向不存在目录跑快照核验，并如实记录 pin 交叉核对被跳过。
- 别给 pwsh 传 run_in_background / timeoutMs 这类参数；长命令让默认超时把它转成后台 job，再用 job_output 收。

每轮结束把总结追加到 docs/PORT_STATUS.md：PORTED 前后数字、门禁实测表、本轮自己写错的地方。没有重跑的命令一律写「未重跑」，不要把上一轮的通过数搬过来。
```

---

## 这份提示词为什么这么写

- **pin 是从清单读出来的，不是记忆：** `tests/reference/android/manifest.json` 的 `androidCommit` / `androidVersion` / `androidVersionCode` / `fileCount` 本会话逐项核对为 `48df76026a211507b390509cd16637daa89f7714` / `1.6.13` / `275` / `515`；`sync-ios-version.mjs --check` 的输出也逐字相同。旧版的 1.6.9 / 270 / 511、1.6.11 / 272 只作为历史保留。
- **46 tests / build 被单独钉住语义：** 它是 1.6.13 收口时的定向门加构建记录，不是全量测试数，也不是本轮重跑结果。旧版把 604 文件 / 11417 用例当基线，属于 1.6.9 时代，必须过期处理。
- **原生缺口写成可复核的三项：** Xcode 版本、模拟器/设备身份、同源码状态下的截图与终态报告。只写「Windows 边界」会让下个会话误以为随便一台 Mac 跑一次就算验收；只写「真机未验证」又无法判断到底缺哪一环。
- **命令与证据只指向两份源文档：** `THREE_END_UPDATE_CONTRACT.md` 是可执行契约（八道门禁、`parityScope`、`CONTRACT-NUMBERS`），`ANDROID_IOS_UPDATES.md` 是交接记录（1.6.13 最终门、边界、历史）。这样避免第三份文档再长出会漂移的命令副本。
- **历史 IPA 与旧门禁数字都带日期：** run #40 / `1.6.4-264` / `f208185` 只属于 2026-11；保留它是为了不重复出包，而不是声称当前已出包。

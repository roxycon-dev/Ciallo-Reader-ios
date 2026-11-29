# 下一个会话的交接提示词

> 直接复制下面「提示词正文」整段粘到新会话即可。本文档本身不需要再被读。
>
> 生成时间：2026-11-20 · 重写 **2026-11-28**（原文通篇是 Android 1.6.4 / `f603470` 口径，已整段换成现行 pin）
>
> 现行 pin：**Android 1.6.9 / `versionCode = 270` / commit `a9c3baa4540457888824d46a67454c90a9be9e59`**
> （`node scripts/android-baseline.mjs verify` → `Android 1.6.11 4df54b3656 · verified 515 reference files`，exit 0）。
> iOS 侧 HEAD 当时是 `fbffc72`（CI 出 IPA 修复记录），工作区 1063 条改动未 stage。

---

## 提示词正文

```
你在 Windows 工作区 `C:\Users\GuanXingRen\Downloads\novel-reader (1)` 里继续一个已进行很久的移植工程。只读权威源是 `novel-reader/`（Android 1.6.9 / versionCode 270 / commit a9c3baa454，503 个 .kt / 138,774 物理行 / 2,127 个顶层声明），移植目标是 `IOS/`（TypeScript + Vite + React 19 + Capacitor 8，iOS 16.0，引擎是 WebKit）。

硬约束（不可谈判）
1. `novel-reader/` 只读，一个字节都不改。
2. 不删测试、不放宽断言、不加 continue-on-error 让门禁变绿。
3. 每条结论都要有读 androidReference() 真实 Kotlin 原文的测试；只校验字面量存在的弱断言不算。
4. 不用「Web 没有对应能力」收尾；缺端口就补 interfaces.ts + web/ + ios-native/ 三层。
5. 中文回答。

口径（2026-11-20 用户已确认，别再改回去）
docs/PARITY_MATRIX.md 四态，由 scripts/parityMatrix.mjs 机器判定：
- PORTED     = gap 0 且 TEST_COVERED 里登记了读 Kotlin 原文的强断言测试
- EQUIVALENT = gap 0 且 owners 里至少一个文件被 tests/** 直接 import（脚本递归扫 import，按 @core/@ui/@platform/@ 四个别名解析）
- ADAPTED    = gap 0 但两者皆无
- MISSING    = 仍有 gap 声明
当前：rows=503 PORTED=282 / EQUIVALENT=221 / ADAPTED=0 / MISSING=0。账本 `node scripts/parityLedger.mjs`：
files 503 / lines 138774 / nonBlank 128896 / decls 2127 / port 2127 / named 0 / adapt 0 / gap 0
（port+named 恰好等于 decls 2127，`.tmp/parity_gaps.json` 与 `.tmp/parity_named.json` 都是 `[]`）。
另：全仓现有 253 个 *.test.* 真正 import/调用 androidReference()（tests/** 里出现该标识符的文件 254 个，第 254 个是 helper 自身），不是「9 个样板」。

当前门禁基线（别再往下掉；数字都带来源，跨窗口不要复用）
- npx tsc --noEmit                                → 0 error
- npx eslint src tests --max-warnings=0            → 0 problem
- npx vite build                                  → 成功（vite 8.3.2，979 modules，dist/index.html 9.54 kB，1.48s）
- npx vitest run                                  → 604 文件 / 11417 用例全绿（Duration 289.31s）
- node scripts/parityLedger.mjs                   → 上面那组 files/decls/port/named/gap
- node scripts/parityMatrix.mjs                   → rows=503 PORTED=282 EQUIVALENT=221 ADAPTED=0 MISSING=0
- node scripts/audit-color-mix.mjs --strict       → color-mix() 折叠点 627 / 已登记 101 / 未登记 0 / [audit] 全部通过
- node scripts/android-baseline.mjs verify        → Android 1.6.11 4df54b3656 · verified 515 reference files
- npx vitest run tests/parity/exceptionsAudit.test.ts → 230 条 / 607 引用 / kotlinLocator 100.0%
- npx vitest run tests/unit/coreLayerPurity.test.ts   → src/core/** 不引用 DOM 全局
- npx playwright test --project=iphone-14-pro-webkit → 逐 spec 单跑全过（tests/e2e/ 现有 20 个 *.spec.ts）
以上除最后一条外，逐字来源是 docs/PORT_STATUS.md 2026-11-28 第十轮 §1/§2（实测窗口 04:43–04:53，Node 24.16.0，
工作目录 IOS/）。**兄弟 agent 会在窗口外继续改 src/**，所以任何一条都要自己重跑再引用**；本轮（05:00 后）复跑
`npx tsc --noEmit` 就撞到过 ReaderPrivacyGate.tsx / shelfSelectionHostDrag.test.tsx 的瞬时错误，那不是基线。

下一步（按这个顺序）
1. 三条「无同名导出」的 UI composable 收口：DiscoverGlass / DiscoverEmptyState / GodThumbCache（平台差异，
   目前记在第四轮「仍未完成」表里）。要么补同名导出并进 TEST_COVERED，要么写进 ADAPTATIONS 并给出
   「Kotlin 文件:行号 → iOS 文件:行号 + 平台原因」，不许继续挂在表里。
2. 真机 / 模拟器验收（Windows 边界，本地一律只能记「未验证」）：
   WKWebView 锁屏媒体元数据、AVAudioPlayer 真播放、Taptic 触感、xcodebuild / codesign、整轮 Playwright e2e。
   `ci.yml` 里 cap-sync / ios-build / ios-device 三个 job 只能在 macOS runner 上跑。
3. 字面量 / 常量名两道弱门禁的真实状态先量再谈：
   `npx vitest run tests/parity/kotlinLiterals.test.ts tests/parity/constNameBinding.test.ts`。
   仓库根有个 `kotlin-literal-offenders.txt`（mtime 2026-11-28 00:26），内容已过期 —— 它点名的
   `ShelfVolumeRender.kt` 缺 880/720，而 `src/core/wenku/tokens.ts:259-260` 早就有 `openMs: 880` / `closeMs: 720`，
   且该文件在 FILE_MAP 的 owners 里。**先看这个 txt 是不是这次跑出来的，再判断红绿**，别拿旧文件当结论。
   1.6.4→1.6.9 那 9 个上游新文件（MarkupBookImporter / MdxDictionary / MobiDictionary / ReaderDictionaryStore /
   ReaderDictionarySheet / ReaderListeningPanel / ReaderSelection / VerticalNovelBody / WebViewPageLoader）
   已全部有同名 TS 模块，上一版文档里「补 9 个上游新文件」这条待办已经关了。
4. 两条 P0 纪律（第十轮 §6 登记，都还没落地）：
   ① 全仓严格 UTF-8 校验进 CI —— 实测到过一次 `E2 80 3F`（`—` 第三字节变 `?`）141 处，
      tsc 报 TS1490 File appears to be binary + 一片 TS1005，把真正的语义错误全盖住；
   ② `src/ui/state/` 文件名全小写断言 —— 曾有 AppStore.ts vs appStore.ts，Windows/macOS 上按旧名新建就复发，
      macOS 的 APFS 大小写不敏感会给「静默的另一份文件」，比报错更糟。
5. 交接卫生：工作区 1063 条改动全部未 stage；`tests/unit/__tmp_probe.test.ts` 是 2026-11-26 的遗留探针，
   仍会被 vitest 当成一个测试文件收进去。

IPA 出包（已完成，不需要重做）
- 未签名 ipa 走 artifact ciallo-ios-ipa-unsigned，零 secret；最近一次成功是 run #40（44770428423，commit f208185），
  `build/ci-ipa/CialloReader-1.6.4-264-unsigned.ipa`。要已签名就配三个 secret
  （IOS_CERT_P12_BASE64 / IOS_CERT_PASSWORD / IOS_PROVISIONING_PROFILE_BASE64）并在 workflow_dispatch 勾 sign_device。
- ci.yml 拓扑：gates（八道，独立，不阻塞产物）与 web-build → cap-sync → {ios-build, ios-archive} 并行。
  **八道门禁任何一道都不许被 continue-on-error 掩盖**；全仓真正生效的 continue-on-error 只剩 1 处
  （`ci.yml:263`，Playwright e2e）。历史那处 Ruby 安装已改为 `if: steps.pkgmgr.outputs.mode == 'Cocoapods'`
  条件守卫（`ci.yml:342-349`，SPM 模式直接跳过，装不上就真红）。
- docs/IPA_SECURITY_DECLARATION.md + ios/App/App/PrivacyInfo.xcprivacy +
  tests/unit/ipaSecurityDeclaration.test.ts（18 条）三方互锁：改 plist 就必须同步改文档。
- 构建/运行手册在 docs/BUILD_AND_RUN.md；Windows 双击 IOS/run-web.bat 就能跑生产产物
  （scripts/serve-web.mjs 零依赖静态服务，会打印局域网地址，手机同 Wi-Fi 可直接开）。

JS 书源补丁基线（已完成，不需要重做）
- 基线是 **51**：`src/core/source/js/jsSourcePatches51.ts`（`LEGACY_PATCH_VERSION = 50` 只是历史别名，
  不要当成活跃基线），Kotlin 侧 `JsSourceRepo.kt:78` `PATCH_VERSION = 51`，`scripts/sync-js-source-patches.py:16`
  的护栏已经断言 `version[1] == '51'`。patchJm（`:485`）与 patchWnacgInit（`:826`）都已在 TS 侧落地。

已知的坑（都踩过）
- novel-reader/ 的 Kotlin 是 CRLF：跨行断言必须用 /…\r?\n\s+…/，不能写裸 \n。
- PowerShell 双引号里的 `r / `v / `n 会被当转义符吃掉注释文本。注释一律用 write 工具写。
- 行级替换要先 split(/\r?\n/) 再按原 eol 回写，否则 CRLF 文件的锚点全部不匹配。
- not.toContain(...) 会命中你自己刚写的注释（已踩 6 次）。负断言前先滤掉以 * 或 // 开头的行。
- 块注释里嵌 `/** … */` 会把外层注释提前闭合，tsc 报一片 TS1109/TS1005（已踩 2 次）。
- src/core/** 不许出现 document.（coreLayerPurity 用文本匹配）。把 jsoup 的 Document 局部变量
  命名为 document 会红。
- tests/parity/ 的 include 里没有 .test.tsx，UI 测试要用 .test.ts + createElement。
- PARITY_EXCEPTIONS.md 里写 pending.json / settings.json 会被 exceptionsAudit 当成 iOS 文件路径
  判缺失，要写成 pending·json。
- 测试标题里嵌单引号会 PARSE_ERROR，用括号或中文引号。
- **`node scripts/parityLedger.mjs` 与 `node scripts/parityMatrix.mjs` 不是只读**：实测会重写
  docs/PARITY_LEDGER.md、docs/PARITY_MATRIX.md、tests/fixtures/parityLedger.json（还有 .tmp 两个 json）。
  声称「只读复跑账本」之前先承认这一点；同一分钟内连跑两次是逐字节相同的，跨分钟不同只说明 src/ 被改了。
- 最高产的三类真 bug：① 同名占位（TS 里有同名符号但字段/方法全不对，已发现 9 例）；
  ② 端口照着旧版 Kotlin 写（文件头自述行数不对，要重新数一遍）；③ 用 grep | Select-Object -First N
  截断后误判「零实现」。
- 别给 pwsh 传 run_in_background / timeoutMs 这类布尔或数字参数（会被拒）；长命令让默认超时
  把它转成后台 job，再用 job_output 收。

每轮结束把总结追加到 docs/PORT_STATUS.md：PORTED 前后数字、门禁实测表、本轮自己写错的地方。
```

---

## 这份提示词为什么这么写

- **数字全是实测的**，不是记忆里的：503 个 Kotlin 文件 / 138,774 行 / 2127 声明 / port 2127 / named 0 / gap 0
  来自 `node scripts/parityLedger.mjs` 的 stdout 与 `tests/fixtures/parityLedger.json` 顶层（并由
  `tests/parity/parityLedgerSelfCheck.test.ts` 逐项重算对账）；门禁逐条结果来自 `docs/PORT_STATUS.md`
  2026-11-28 第十轮 §1/§2 的实跑窗口。上一版写的 497 个 Kotlin 文件 / 2108 声明 / 377-378 文件 7477-7478 用例 /
  275 文件 31.28 MB 构建 / 228 条 592 引用 全是 1.6.4 时代的口径。
- **四态口径单独成段**，因为它是用户明确改过的决定，下个会话最容易「好心」改回「逐行等价」。
  旧版写的「PORTED 282 / EQUIVALENT 197 / ADAPTED 8 / MISSING 10，gap 46」已被当前矩阵取代
  （ADAPTED 0 / MISSING 0 / gap 0）。
- **下一步给到文件级 + 行级**，避免下个会话重新做一遍调研：三条无同名导出的 composable 是「仍未完成」表里
  唯一还没收口的移植项，其余都是 Windows 边界上的验收与两条 P0 纪律。上一版的「补 9 个上游新文件」「JS 补丁
  49→51」两项已完成，照抄会把下个会话引去做无用功。
- **坑列表是"错误历史"的浓缩**，每一条都对应本工程真实踩过的失败，比泛泛的"注意代码风格"有用得多。
  这一版新增两条最贵的：账本脚本不是只读、块注释嵌套提前闭合。

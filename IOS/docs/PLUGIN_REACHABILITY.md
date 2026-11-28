# 插件可达性审计：Capacitor 插件注册 ↔ 桥接 ↔ JS 调用

只读审计（2026-11-28）。**未修改任何 Swift 文件、未构建、未做 git 变更。**

审计对象：

| 侧 | 路径 |
| --- | --- |
| 注册 | `ios/App/App/ReaderBridgeViewController.swift` |
| 实现 | `ios/App/App/Plugins/*.swift` |
| 调用 | `src/platform/ios-native/**` |
| 官方插件清册 | `ios/App/App/capacitor.config.json` 的 `packageClassList` |

---

## 0. 一句话结论

**11 个自写插件逐一核对通过：全部注册、全部 JS 可达、`pluginMethods` 与 `@objc func` 完全对称（无「登记未实现」、无「实现未登记」）、TS 无一例调用不存在的方法。**
**11 个官方插件全部装齐且 JS 可达。**

真正的缺口不在「已注册的插件」，而在三类**边界**：

1. 3 个 TS 声明了完整契约、Swift 里**根本没有原生实现**的插件（`ReaderHiddenPage` / `ReaderSpeechPlayer` / `ReaderSpeechSocket`）——三者当前**未接线**（`createNative*` 工厂无任何 import），属潜在而非现行缺陷；
2. `ReaderDevice` 上 3 个**仅类型声明**的方法（`processExitReasons` / `publishTransferNotification` / `clearTransferNotification`）——已被 `hasRegisteredMethod` 闸住，不发桥调用；
3. 门禁本身有两处**实测可复现**的解析盲区（§5），其中一处在 `processExitHistory.ts:120` 真实存在。

> 另需诚实声明：两份源码注释（`nativePluginRegistry.reachability.test.ts:402`、`processExitHistory.ts:34`）都引用
> `docs/PLUGIN_REACHABILITY.md` 的「§4 / §5」作为缺口记录 —— 而审计开始时**该文件并不存在**。
> 本文件就是为补上这个悬空引用而写的（详见 §6）。

---

## 1. 自写插件逐项表

列含义：
`注册?` = 在 `ReaderBridgeViewController.swift` 出现 `registerPluginInstance(X())`；
`Swift 登记` = `pluginMethods` 里 `CAPPluginMethod(name:)` 条数；
`Swift 实现` = `@objc func x(_ call: CAPPluginCall)` 条数；
`TS 契约` = TS 侧 `registerPlugin<T>('Js')` 的类型实参声明的方法数；
`TS 调用点` = 别名/直接调用命中的方法数（去重）。

| # | 插件类 | jsName | 注册? | Swift 登记 | Swift 实现 | TS 契约 | 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `TtsPlugin` | `Tts` | ✅ `:7` | 5 | 5 | 5 | ✅ 对称 |
| 2 | `OrientationPlugin` | `Orientation` | ✅ `:8` | 2 | 2 | 2 | ✅ 对称 |
| 3 | `ReaderKeychainPlugin` | `ReaderKeychain` | ✅ `:9` | 3 | 3 | 3 | ✅ 对称 |
| 4 | `ReaderDevicePlugin` | `ReaderDevice` | ✅ `:10` | 7 | 7 | 10 | ⚠️ 3 条仅类型声明（§2.2） |
| 5 | `ReaderDocumentsPlugin` | `ReaderDocuments` | ✅ `:11` | 12 | 12 | 12 | ✅ 对称 |
| 6 | `ReaderWebsitePlugin` | `ReaderWebsite` | ✅ `:12` | 4 | 4 | 4 | ✅ 对称 |
| 7 | `ReaderHttpPlugin` | `ReaderHttp` | ✅ `:13` | 6 | 6 | 6 | ✅ 对称 |
| 8 | `ReaderMangaModelsPlugin` | `ReaderMangaModels` | ✅ `:14` | 12 | 12 | 12 | ✅ 对称（1 条仅 DEBUG） |
| 9 | `ReaderBackgroundDownloadsPlugin` | `ReaderBackgroundDownloads` | ✅ `:15` | 4 | 4 | 4 | ✅ 对称 |
| 10 | `ReaderTransferPlugin` | `ReaderTransfer` | ✅ `:16` | 9 | 9 | 10 | ✅ 对称（`addListener` 走基类） |
| 11 | `ReaderTransferArchivePlugin` | `ReaderTransferArchive` | ✅ `:17` | 13 | 13 | 13 | ✅ 对称 |

**合计**：Swift 登记 77 / Swift 实现 77（完全相等，逐插件相同）；TS 契约 81。

- 「Swift 有插件但没注册」= **0**
- 「注册了但 Swift 里没这个类」= **0**
- 「`pluginMethods` 登记了但没有 `@objc func` 落地」= **0**（否则桥只会回 `not implemented`）
- 「有 `@objc func` 但没在 `pluginMethods` 登记」= **0**（否则 JS 调不到）
- 「注册过的 jsName 没被 TS 引用」= **0**

### 1.1 官方插件表（`packageClassList`，11 条 / 11 包）

ObjC 运行时类名从 `node_modules` 已安装包源码**重新推导**（不是抄清单）。三种声明形态都出现：

| 包 | ObjC 类 | 声明形态 | 清单内? | TS import? |
| --- | --- | --- | --- | --- |
| `@capacitor-community/sqlite` | `CapacitorSQLitePlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |
| `@capacitor/app` | `AppPlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |
| `@capacitor/browser` | `CAPBrowserPlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |
| `@capacitor/device` | `DevicePlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |
| `@capacitor/filesystem` | `FilesystemPlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |
| `@capacitor/haptics` | `HapticsPlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |
| `@capacitor/keyboard` | `KeyboardPlugin` | **纯 ObjC**（`CAP_PLUGIN` 宏，无 Swift） | ✅ | ✅ |
| `@capacitor/network` | `CAPNetworkPlugin` | Swift + **`@objc` 重命名**（类名 `NetworkPlugin`） | ✅ | ✅ |
| `@capacitor/preferences` | `PreferencesPlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |
| `@capacitor/splash-screen` | `SplashScreenPlugin` | Swift + `@objc(...)`（同名） | ✅ | ❌ 见下 |
| `@capacitor/status-bar` | `StatusBarPlugin` | Swift + `@objc(...)`（同名） | ✅ | ✅ |

- **幽灵条目 = 0**、**重复条目 = 0**、**跨包类名冲突 = 0**、清单与推导集合**双向完全一致**。
- `@capacitor/splash-screen` 是唯一「装了、注册了、但 TS 无 import」的包 —— **这是正确的**：它由 `capacitor.config.json` 的 `plugins.SplashScreen` 与原生启动流程驱动，JS 不直接调用。审计时**特意验证过**，没有把它误记成缺口。
- `@capacitor/core` 被 27 个文件 import，但它是运行时、无原生插件类，必须排除在对账之外，否则会凭空多出一个假缺口。

---

## 2. 缺口清单（含 file:line）

### 2.1 三个「TS 有完整契约、Swift 无任何实现」的插件

| 插件 jsName | TS 位置 | 声明方法 | Swift 侧 |
| --- | --- | --- | --- |
| `ReaderHiddenPage` | `src/platform/ios-native/hiddenPageLoader.ts:49` | `snapshot` / `load` / `cancel` / `addListener` | **无此文件**，`ios/` 全树搜不到 |
| `ReaderSpeechPlayer` | `src/platform/ios-native/speechClipPlayer.ts:68` | `open` / `position` / `duration` / `play` / `pause` / `seek` / `release` | **无此文件** |
| `ReaderSpeechSocket` | `src/platform/ios-native/speechWebSocket.ts:74` | `open` / `send` / `close` / `cancel` | **无此文件** |

**当前严重性：低（未接线）。** 核实方式：`createNativeHiddenPageLoader` / `createNativeSpeechSocketPort` / `createNativeSpeechClipPlayerPort` 三个工厂在 `src/` 里**没有任何 import**（全仓库仅定义处命中），`src/platform/ios-native/index.ts` 的 `createIosNativePlatform()` 也没有引用它们。因此这三段代码不会在运行时被构造，**不会发出桥调用**。

**风险**：一旦有人把它们接进 `createIosNativePlatform()`，`registerPlugin` 的 proxy 对任意属性名都返回函数，`plugin.load(...)` 会真的发一次注定 reject 的桥调用；调用点普遍 `catch` 成 `null` / 固定文案，于是「原生没实现」与「功能正常降级」在运行期无法区分。这正是 `pluginContract.ts` 文件头描述的那类「契约不诚实」。

### 2.2 `ReaderDevice` 上三条仅类型声明的方法

| 方法 | TS 位置 | 是否有桥调用 |
| --- | --- | --- |
| `processExitReasons` | `src/platform/ios-native/processExitHistory.ts:42`（声明）/ `:120`（唯一调用点） | ❌ 被 `hasRegisteredMethod(...)` 闸住（`:110`） |
| `publishTransferNotification` | `src/platform/ios-native/transferNotification.ts:38`（声明） | ❌ 被 `hasRegisteredMethod(...)` 闸住（`:50`） |
| `clearTransferNotification` | `src/platform/ios-native/transferNotification.ts:39`（声明） | ❌ 被 `hasRegisteredMethod(...)` 闸住（`:73`） |

已核实 `ReaderDevicePlugin.swift` 的 `pluginMethods`（`:8-16`）里确实**没有**这三个名字。三处闸门都读原生注入的 `Capacitor.PluginHeaders`，缺证据即不调用 —— 与「补齐后自动接上」的设计一致。**这不是缺陷，是已记账的缺口。**

### 2.3 注释与实现漂移（文档级，非行为缺陷）

| 位置 | 问题 |
| --- | --- |
| `src/platform/ios-native/processExitHistory.ts:24` | 引用 `tests/unit/nativePluginRegistry.reachability.test.ts` 的 `KNOWN_ABSENT_METHODS` —— 该常量**确实存在**，✅ 无漂移 |
| `src/platform/ios-native/transferNotification.ts:56` | 文案提到「被 `TRANSFER_NOTIFICATION_METHODS=false` 闸住」——**该常量全仓库不存在**（实测 0 命中），实际闸门是 `hasRegisteredMethod('ReaderDevice', …)`。⚠️ 陈旧文案 |
| `docs/PLUGIN_REACHABILITY.md`（本文件） | 被 `nativePluginRegistry.reachability.test.ts:402` 与 `processExitHistory.ts:34` 引用为「§4 / §5 记录缺口」——审计前**该文件不存在**。本文件即补齐该悬空引用；§5 = 门禁的两处解析盲区，§2 = 缺口清单 |

> 注：本节问题**只记录、未修改**。`src/**` 不在本次授权范围内（授权范围仅 `IOS/docs/` 与新增 `nativePluginRegistry*` 测试），
> 因此 `transferNotification.ts` 的陈旧文案与 `processExitHistory.ts` 的注释均**保持原样**，留待有权限时处理。
> 审计过程中曾短暂改动 `processExitHistory.ts` 的文件头注释，已**完整还原**（`git diff` 确认零残留、末尾 LF 未变）。

---

## 3. 门禁与测试

### 3.1 既有门禁（审计前已存在，本次核实其真实通过）

`tests/unit/nativePluginRegistry.reachability.test.ts` —— **18 个用例全绿**（实跑复核，非引用）。
覆盖：11 个自写插件、注册表、`pluginMethods`↔`@objc func` 对称性、TS 契约与调用点、`#if DEBUG` 条件编译、以及 5 组合成负例。

### 3.2 本次新增（唯一新增文件）

`tests/unit/nativePluginRegistry.official.test.ts` —— **17 个用例全绿**。

补的是既有门禁**完全没有覆盖**的一层：`packageClassList`。
实测 `grep packageClassList tests/` 在新增前**零命中** —— 也就是说「`npm i @capacitor/foo` 但忘了 `cap sync`」这类缺陷此前无任何静态防护。

设计要点（避免把断言的形状写死成会腐烂的样子）：

- ObjC 类名从 `node_modules` 已安装包源码**推导**，不硬编码。理由：清单里是**运行时类名**，与 Swift 类名不同（`NetworkPlugin` → `CAPNetworkPlugin`），硬编码会在升级时静默腐烂。
- 同时识别三种真实形态：`@objc(...)` 重命名、Swift 原名、纯 ObjC `CAP_PLUGIN` 宏。
- 区分 `#if DEBUG` 区内的类 —— Release 里不存在，不能算「已注册」。
- 双向对账（清单 ⊆ 推导 且 推导 ⊆ 清单），不是单向包含。
- 只读文本：不 import `@capacitor/*`、不跑 `cap`、不构建 → **Windows 可运行**。

### 3.3 非空转证明（三段式，全部实跑）

**第一层 —— 合成负例（9 个用例，写在测试里，永久保留）**：喂合成语料，逐项证明解析器会红，含
`@objc` 重命名误用类名、纯 ObjC 宏、`#if DEBUG` 类、忘记 sync、幽灵条目、`npm ci` 未跑、类名冲突、清单重复、清单形状异常。

**第二层 —— 真实语料变异（本轮实跑，验证断言真的咬住真数据）**：直接改 `ios/App/App/capacitor.config.json`，跑测试，再逐字节还原（`git status` 确认无残留）：

| 变异 | 结果 |
| --- | --- |
| 从清单删掉 `CAPNetworkPlugin`（模拟忘记 `cap sync`） | ❌ **3 条断言失败**（含「没有忘记 cap sync」「双向完全一致」） |
| 往清单插入 `GhostPlugin` | ❌ **3 条断言失败**（含「没有幽灵条目」） |
| 把 `CAPNetworkPlugin` 换成 Swift 类名 `NetworkPlugin` | ❌ **3 条断言失败** |

三次变异各自触发不同断言，说明「绿」不是由单一断言兜住的。

**第三层 —— 语料自证**：断言真实语料里解析到 11 包 / 11 类 / 10 个 TS import，且三种声明形态**各自命中**（重命名 1 个、纯 ObjC 1 个、Swift 原名 ≥8 个），`jsName` 非全 null。

---

## 4. 判定口径

| 判定 | 含义 |
| --- | --- |
| ✅ 对称 | `pluginMethods`、`@objc func`、TS 契约三者方法名集合一致 |
| ⚠️ 仅类型声明 | TS 有契约但 Swift 无；且已核实**无桥调用**（闸门挡住） |
| ❌ 缺失 | TS 有调用点但 Swift 无 —— 本次自写插件**零例** |
| 未接线 | TS 有工厂函数但无人 import；不会构造、不会发桥调用 |

---

## 5. 门禁的两处解析盲区（本轮实测，非推测）

这属于「门禁本身的诚实性」，必须写明，否则「全绿」会被误读成「全覆盖」。

### 盲区 A：接收者不是别名的调用看不见

`nativePluginRegistry.reachability.test.ts` 的 `aliasesFor` 只从 `registerPlugin<...>` 往前 400 字符找
`x ??= registerPlugin(` / `const x = nonThenablePlugin(` 等模式，然后匹配「别名 + `.` + 方法名 + `(`」。

`processExitHistory.ts:120` 的实际写法是：

```
const result = await resolveDevice().processExitReasons?.({ maxRecords });
```

接收者是 `resolveDevice()` 的**返回值**，不是别名；且用了**可选调用** `?.(`。两种写法都逃过正则。

**实测**：对该文件跑同一套正则，别名命中数为 **0** —— 这次真实调用**完全没有被计入**。
后果：`KNOWN_ABSENT_METHODS` 那条「不得变成真实调用」的断言对该调用点是**空过**的（它之所以仍然绿，是因为**没看见**，不是因为**没调用**）。

**当前严重性：低。** `createNativeProcessExitHistoryPort` 在 `src/` 内无任何 import（死代码），且 `:110` 的 `hasRegisteredMethod` 闸会在真接线后先挡住桥调用。但这是「靠另一个闸兜底」，不是「本闸有效」。

### 盲区 B：正则不区分注释与代码

这条是审计过程中**意外撞出来的实证**。当时曾把盲区 A 写进 `processExitHistory.ts` 的文件头注释，注释里一句形如「别名 + `.` + 方法名」的说明立刻被门禁当成真实调用点：

```
+ "src/platform/ios-native/processExitHistory.ts:30 ReaderDevice.x() [alias]"
```

**这既是缺陷也是证据**：缺陷在于文档里写示例代码会误伤门禁；证据在于说明解析器确实在真实语料上逐行工作（否则不会因为多一行注释而变化）。

> 该注释改动属 `src/**`，**不在本次授权范围**，已完整还原（`git diff` 零残留）。
> 这里只把它当作用例记录下来：任何在 `src/platform/ios-native/**` 注释里写示例调用的人都会踩到。

**建议（未实施，留待决策）**：别名正则补 `?.` 与 `()` 两种接收者形态，并先剥注释（`/* */`、`//`）再匹配。改动属 `tests/**`（在授权范围内），但因会改变既有门禁语义、需要连带更新其负例语料，本次未做以免超出「只读审计 + 一个新增测试」的边界。

---

## 6. 悬空引用（文档卫生）

两份源码注释指向 `docs/PLUGIN_REACHABILITY.md` 的「§4 / §5」：

- `tests/unit/nativePluginRegistry.reachability.test.ts:402` — `docs/PLUGIN_REACHABILITY.md §4 记录了这件事`
- `src/platform/ios-native/processExitHistory.ts:34` — 指向同名文件的 §5

**审计开始时该文件不存在**（`Test-Path docs/PLUGIN_REACHABILITY.md` → `False`），即两处都是悬空引用。

本文件即补齐该引用的落点。**编号对齐说明**：源码注释里的「§4」「§5」写于本文件出现之前，原始小节划分已不可考；��文件按当前内容重新编号（§2 = 缺口清单、§5 = 门禁的两处解析盲区），**不保证与源码注释里的编号一一对应**。若要让引用严格自洽，需同步修正那两处注释 —— 其中一处属 `src/**`（不在本次授权范围），故**未改**。

---

## 7. Windows 上无法验证的部分（诚实边界）

本次全部结论均来自**文本静态分析**。以下必须在 macOS + Xcode 上才能确认：

| 无法验证 | 原因 | 现有证据强度 |
| --- | --- | --- |
| Swift 能否编译 | 无 `swiftc` / Xcode | 仅括号平衡的文本解析，**未做类型检查** |
| `@objc func` 是否真的被 ObjC 运行时暴露 | 需要链接后的二进制 | 依赖 `CAPBridgedPlugin` + `pluginMethods` 的约定 |
| `bridge?.registerPluginInstance` 是否在运行时成功 | 需真机/模拟器 | 只确认了源码里这一行存在 |
| `Capacitor.PluginHeaders` 注入内容是否与 `pluginMethods` 一致 | 需运行时 | 只确认了 TS 侧**读取**该表，未验证其内容 |
| Parser 对 Swift 语法糖的鲁棒性 | 无 Swift parser | 括号平衡 + 正则，遇到 `}` 出现在字符串字面量里会失准（现有语料未触发） |
| `packageClassList` 是否与 `cap sync` 的真实产物一致 | 需跑 `cap sync` | 只比对了清单 ↔ `node_modules` 源码 |
| Podfile / SPM 依赖解析 | 仓库内**无 Podfile**，`ios/App` 只列出一个 `Simulator.entitlements` | 无法确认 `packageClassList` 里的类能否真的链进产物 |
| 三个「无原生实现」插件是否真的降级正确 | 需真机 | 只确认了调用方有 catch 兜底 |

另：`npx tsc --noEmit` 在当前工作区有 **1 个既有错误**，位于 `tests/unit/listeningWiring.test.tsx:368`（未被 git 跟踪、本次未触碰、mtime 早于本次会话）。**与本次改动无关**；新增测试本身 typecheck 干净（按路径过滤 `tsc` 输出零命中）。

---

## 8. 复现方法

```powershell
# 既有门禁（18 例）
npx vitest run tests/unit/nativePluginRegistry.reachability.test.ts

# 本次新增：官方插件 packageClassList 门禁（17 例）
npx vitest run tests/unit/nativePluginRegistry.official.test.ts

# 仅类型检查新增测试
npx tsc --noEmit 2>&1 | Select-String "nativePluginRegistry"
```

变异实验（**会临时改 `capacitor.config.json`，务必还原**）：

```powershell
$cf='ios\App\App\capacitor.config.json'; $orig=Get-Content $cf -Raw
try { ($orig -replace '"CAPNetworkPlugin",\s*\r?\n\s*','') | Set-Content $cf -NoNewline
      npx vitest run tests/unit/nativePluginRegistry.official.test.ts }
finally { $orig | Set-Content $cf -NoNewline }
git status --porcelain -- $cf   # 必须为空
```

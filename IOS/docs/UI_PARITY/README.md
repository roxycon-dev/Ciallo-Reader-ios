# UI 逐屏视觉对齐 —— 验收记录

> 生成时间：2026-11-24（2026-11-25 追加 §三 第 8–13 屏）
> 权威源：`novel-reader/`（Ciallo Reader **1.6.7**，versionCode 268，只读）
> iOS 侧：`IOS/`（WebKit / iPhone 14 Pro 393×660 @3x）

## 为什么这份文档存在

上一轮报告「497 文件 MISSING=0 / gap=0 / 门禁全绿」，用户判定 UI 不一致。
根因是**验收口径错了**：账号目只证明「Kotlin 的每个顶层声明在 iOS 侧有个同名符号」，
不证明「屏幕看起来一样」。本目录换成可证伪的口径：

| 维度 | 旧口径（错） | 新口径（本目录） |
|---|---|---|
| 视觉 | 静态读 Kotlin 推断外观 | 每屏 `android-<screen>.png` + `ios-<screen>.png` + `side-by-side.png` + `diff.md`（实测像素） |
| 色彩 | `tokens.ts` 值对就算移植 | `scripts/audit-color-mix.mjs --strict`：硬编码白 **0 处未登记** + 六个 `--wenku-*` 与 `tokens.ts` 逐值对账 |
| 账目 | S3 改名也算 `port` | 删除 S3；`port` 只认「同名导出 **+** `tests/` 有该符号断言」 |

## 截图来源（必须真实）

| 侧 | 来源 | 说明 |
|---|---|---|
| Android | **1.6.7 模拟器** | `CialloPromo164` AVD（Pixel 6，Android 15，1080×1920 @2.625），安装 `novel-reader/releases/v1.6.7`，`adb shell screencap` 抓取。**不是 promo 图**。 |
| iOS | **WebKit**（Safari 引擎，与 WKWebView 同） | `scripts/capture-all.mjs`，每屏独立 context，`page.screenshot()` |

导航路径、视口、`devicePixelRatio` 记在 `.tmp/capture-all.json`。

## 屏清单与状态

| # | 目录 | 屏幕 | 并排图 | 最大 Δ | 状态 |
|---|---|---|---|---|---|
| 1 | `01-theme/` | 全局底色/主题（首屏 onboarding） | — | — | 见下方「主题六色」 |
| 2 | — | 底部 Tab 栏 | 各屏内可见 | Δ3–9 | 已对齐（见「Tab 栏」） |
| 3 | `03-home/` | 首页/书架 | ✅ | 见 `diff.md` | 布局差异（内容不同） |
| 4 | `04-library/` | 书库 | ✅ | Δ18 | 已对齐 |
| 5 | `05-discover/` | 发现 | ✅ | Δ15 | 已对齐 |
| 6 | `06-statistics/` | 统计 | ✅ | Δ14 | 已对齐 |
| 7 | `07-settings/` | 设置 | ✅ | Δ17 | 分节 12/12 对齐 |
| 8 | `08-reader/` | 阅读器正文 | ✅ | **Δ0** | 已对齐 |
| 8b | `08-reader/` | 阅读器 chrome（顶/底栏） | ✅ | **Δ0** | 已对齐（修掉遮罩 60% 黑 + 进度条通体黑） |
| 9 | `09-listening/` | 听书面板 | ✅ | **Δ0**（3/4 点）· Δ9 | 已对齐（面板内锚点取样；Δ9 为内容行位移，见 E225） |
| 10 | `10-dictionary/` | 词典面板 | ✅ | **Δ0**（3/3） | 已对齐（面板内锚点取样，见 E225） |
| 11 | `11-selection/` | 选段面板 | ✅ | **Δ0**（3/3） | 已对齐（面板内锚点取样，见 E225） |
| 12 | `12-comic/` | 漫画阅读器 | ✅ | **Δ1** | 已对齐 |
| 13 | `13-god/` | 神回排行榜 | ✅ | **Δ5** | 已对齐（此前「待补」） |

## 主题六色（§三-1）

单点导出：`src/core/wenku/themeCssVars.ts` → `WENKU_CSS_LIGHT` / `WENKU_CSS_DARK`
消费：`src/styles/theme.css` 的 `:root` 与 `[data-theme='dark']`

| 变量 | 亮色 | 暗色 | Kotlin 权威 |
|---|---|---|---|
| `--wenku-paper` | `#f4f3ef` | `#191919` | `WenkuTokens.kt:32` / `:38`（`Theme.kt:82` / `:102` background） |
| `--wenku-panel` | `#fdfcfa` | `#242424` | `WenkuTokens.kt:33` / `:39`（`Theme.kt:83` / `:103` surface） |
| `--wenku-ink` | `#161613` | `#f2f2f2` | `WenkuTokens.kt:35` / `:44`（`Theme.kt:86-87` onSurface） |
| `--wenku-ink-secondary` | `#646b62` | `#b7b7b7` | `WenkuTokens.kt:36` / `:45`（`Theme.kt:88`） |
| `--wenku-outline` | `#d9d5ca` | `#3c3c3c` | `WenkuTokens.kt:260` / `:43`（`Theme.kt:89` / `:109`） |
| `--wenku-raised` | `#f7f5ef` | `#2d2d2d` | `WenkuTokens.kt:258` / `:41`（`wqColors().raised`） |

`legibleThemeInk()`（`Theme.kt:28-34`）已逐句移植到 `themeCssVars.ts`，含
`themeTextContrast` / `lerpArgb` / 4.5:1 回退与黑白兜底。

**对账命令**：`node scripts/audit-color-mix.mjs --strict`
当前结果：**硬编码白 102 处全部登记（0 未登记）**，六色逐值一致。

### 硬编码白的处理原则

不是「见到白就换纸色」—— 那会把压在封面/主色按钮上的白字一起改掉。
`scripts/whitemod.mjs` + `inkmod.mjs` + `whitezero.mjs` 按语义分七类处理，
每处改写带 `/* Kotlin: 文件:行 */` 出处。保留的 102 处白分四组（详见
`scripts/audit-color-mix.mjs` 的 `WHITE_ALLOWLIST`）：

| 组 | 含义 | 例子 |
|---|---|---|
| G1 | 主色/危险色按钮与徽标上的文字 | `Color.kt:48 onColor()`：`#059669` luminance≈0.246 ⇒ `Color.White` |
| G2 | 压在封面/海报/榜单名次/缩略图上的文字 | `DiscoverCards.kt:108` `color = Color.White` |
| G3 | 光学层（渐变高光、阴影高光、心形描边） | `GlassCard.kt:698/721/746/771` `Color.White.copy(alpha=…)` |
| G4 | 控件实体（Switch thumb、勾选、滑条气泡） | Material3 `Switch` 默认白 thumb |

## Tab 栏（§三-2）

逐值对照 `AppBottomTabBar.kt`：

| 项 | Kotlin | iOS 修正前 | iOS 现在 |
|---|---|---|---|
| 圆角 | `:198` `RoundedCornerShape(28.dp)` | `999px` 胶囊 | `28px` ✅ |
| 高度 | `:196` `56.dp - 4.dp * collapse` | 68 / 52 | **56 / 52** ✅ |
| 内边距 | `:204` h12 / v10 | `margin: 48/16` | `padding: 10px 12px` ✅ |
| 模糊 | `:309` `wenkuGlassBlur(16.dp)` | `blur(8px)` | `blur(16px)` ✅ |
| 表面 | `:313-315` `panel@.70 / .78` | **主色绿渐变** ❌ | `panel@.70 / .78` ✅ |
| 描边 | `:320` `ink@.12` + `Stroke(0.7.dp)` | `outline@22%` | `ink@12%` `0.7px` ✅ |
| 指示块 | `:339-352` **整高胶囊**（`height = h-8dp`、`width ≤ 52dp`、`radius = h/2`、`ink@.07`） | `top:2px; height:3px; width:40%` ❌ | 整高胶囊 ✅ |
| 图标 | `:468-472` `21.dp`（选中 1.10） | 22px / 1.15 | 21px / 1.10 ✅ |
| 标签 | `:540-545` `9.sp`，选中 Bold | 10px / 无字重区分 | 9px / 选中 700 ✅ |
| 徽标 | `:506-516` `13.dp` 圆、白字 `7.sp` | 18px / 9px | 13px / 7px ✅ |

**实测**（`scripts/pixel-diff.mjs`，Tab 栏取样点）：

| 屏 | Android「面板」 | iOS「面板」 | Δ | Android「指示块」 | iOS「指示块」 | Δ |
|---|---|---|---|---|---|---|
| settings | `#f2f0ee` | `#f7f9f5` | 9 | `#fbfaf8` | `#f7f9f5` | 4 |
| library | `#f3f2f0` | `#faf9f6` | 7 | `#fdfcf9` | `#faf9f6` | 3 |
| statistics | `#f2f2f0` | `#faf9f6` | 8 | `#fcfcf9` | `#faf9f6` | 3 |

（修正前：面板 Δ82–87、指示块 Δ63–205 —— 那正是「薄荷绿玻璃 + 顶部 3px 黑线」。）

## 设置页（§三-7）：分节 12/12 对齐

`scripts/diff-settings-sections.mjs` 逐条比对了 Android 与 iOS 的分节清单。
修正前缺 2 节，现已补齐：

| # | Android（`SettingsTabScreen.kt`） | 修正前 | 现在 |
|---|---|---|---|
| 1 | `01 / APPEARANCE`「外观与主题」（`:309-310`） | 排在第 3 位 ❌ | 第 1 位 ✅ |
| 2 | 「书库与发现」→ 发现设置（`:330-339`） | **整节缺失** ❌ | 已补，接 `DiscoverSettings` ✅ |
| 3 | 「开屏海报设置」（`:342`） | 第 1 位 | 第 3 位 ✅ |
| 4 | 「软件背景设置」（`:423`） | 第 2 位 | 第 4 位 ✅ |
| 5 | 「屏幕方向」 | ✅ | ✅ |
| 6 | 「画面与性能」 | ✅ | ✅ |
| 7 | 「翻页效果」 | ✅ | ✅ |
| 8 | 「护眼与提醒」 | ✅ | ✅ |
| 9 | 「隐私与安全」 | ✅ | ✅ |
| 10 | 「存储管理」 | ✅ | ✅ |
| 11 | 「数据管理」→ 设备互传与备份（`:952-960`） | **整节缺失** ❌ | 已补 ✅ |
| 12 | 「帮助手册」 | ✅ | ✅ |
| 13 | 「关于」（`:973-975`） | **节标题缺失** ❌ | 已补 ✅ |
| 14 | 「界面语言」（`:1049`） | ✅ | ✅ |

## 玻璃卡的色彩链路（本轮的深水区）

这条链路有三层，任一层错都会让卡片颜色偏离，且**只看静态代码看不出来**：

1. **页面底光晕** —— `StarryNightBackground.kt:50-60` 在 `colorScheme.background`
   之上画一枚主色径向光晕（亮 `alpha=.05`，圆心 `(w*0.5, h*0.3)`，半径 `w`）。
   iOS 原来没有这层 ⇒ 页面比 Android 亮，卡片区尤其明显。
   → 补 `--wenku-halo`（`theme.css`）+ `.app-shell::before`（`shell.css`）。

2. **tint 基底** —— `GlassCard.kt:265` `tint = colorScheme.surface.copy(alpha=.82)`，
   基底是 **PanelLight `#FDFCFA`**，不是纯白。iOS 原来写死 `'#FFFFFF'` ⇒
   `lerp(white, primary, .08)` 得 `#E9F4EE`（偏青），合成后卡片发绿。
   → `GlassCard.tsx` 改读 `--wenku-panel`。

3. **棱镜描边覆盖率** —— `GlassCard.kt:919-934` 的 `prismColors` sweep 描边是
   1.3dp 硬件层记录，细线抗锯齿把棱镜色摊到约 10%。iOS 的 CSS `conic-gradient`
   是满 alpha 实心环 ⇒ 边缘过饱和。
   → `prismBorderCss` 补 `PRISM_EDGE_COVERAGE = 0.1` 的纸底混合（实测反解）。

**实测结果**（`scripts/edge-probe.mjs`，卡片顶边整行平均）：

| | Android | iOS（修正前） | iOS（现在） |
|---|---|---|---|
| settings 卡片顶边 | `#e6e8e0` | `#8b9894` | **`#e3e5de`** Δ3 |
| settings 卡片内部 | `#eef3ee` | `#dce9e2` | **`#e8f1ec`** Δ6 |

## 复现命令

```bash
cd IOS

# 1. 构建 + 起静态服务（第 1–7 屏用这条）
npx vite build
node scripts/serve-web.mjs --port 4180 &

# 2. 逐屏截图（WebKit，每屏独立 context）
node scripts/capture-all.mjs http://127.0.0.1:4180/

# 3. 生成并排图 + 每屏 diff.md
node scripts/make-side-by-side.mjs

# 4. 像素对拍 / 边缘对拍 / 几何测量
node scripts/pixel-diff.mjs
node scripts/edge-probe.mjs settings library statistics
node scripts/measure-geometry.mjs

# 5. 色彩门禁（strict：未登记白或六色漂移即 exit 1）
node scripts/audit-color-mix.mjs --strict

# 6. 账目
node scripts/parityLedger.mjs

# 7. 设置页分节清单对拍
node scripts/diff-settings-sections.mjs
```

### 第 8–13 屏必须用 **dev server**（不是 `dist/`）

```bash
# ✗ serve-web.mjs 跑 dist/，脚本里 import('/src/ui/state/appStore.ts') 会
#   TypeError: Importing a module script failed
# ✓ 必须 vite（5173）
npx vite --port 5173 --strictPort

node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs reader-text reader-chrome reader-listening \
  reader-dictionary reader-selection comic-reader god
```

Android 侧重抓（需要模拟器已装 1.6.7）：

```powershell
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb install -r novel-reader\releases\v1.6.7\Ciallo-Reader-v1.6.7.apk
& $adb shell am start -n com.aistudio.novelreader.kxmpzq/com.example.MainActivity
# 逐个 tab 点击 + screencap 抓取到 docs/UI_PARITY/android-<screen>.png
```

## 取样口径（2026-11-25 重做，第 9–11 屏）

第 8–13 屏是**全屏内容页**，两侧装载的内容不同，因此取样必须按「结构位置」而非「屏幕比例」。
三屏玻璃面板的高度由内容撑开（Kotlin `Column(fillMaxWidth)` 不设固定值），所以
**同一个全屏比例在两侧会落到不同结构件上** —— 这是上一轮 Δ40/Δ15 这类假差异的真正来源。

本轮的判据：

| 项 | 做法 |
|---|---|
| 面板顶边 | `panelTop(img)` 自下而上扫，要求**连续 20 行**都暗于基线（`0.70` 处的亮度）才算进入遮罩区。相对判据，不受夜间模式/阅读器主题影响；不被面板内部的播放键圆底、输入框描边骗到 |
| 面板内取样 | `anchor: 'panel'`：`top + (PANEL_BOTTOM - top) × uy`，`PANEL_BOTTOM = 0.96`（避开 Android 系统导航栏 —— 截图最底 ~2% 是 `#d6d6d6`，iOS 没有） |
| 遮罩取样 | `anchor: 'screen'`，全屏比例（遮罩覆盖整页，与面板高度无关） |

**实测面板顶边**（logical 单位）：

| 屏 | Android | iOS | 面板高度 |
|---|---|---|---|
| 09-listening | 45.2% | 37.2% | 402dp vs 414pt |
| 10-dictionary | 61.2% | 55.4% | 面板底 704dp / 98% |
| 11-selection | 51.0% | 40.8% | — |

## 2026-11-25 第三轮：三屏从「登记差异」变为「达标」

### 修掉的真缺陷：面板遮罩被顶栏压在下面（E223）

`ReaderSheet.tsx` 此前直接 `return` 一层 `div`，于是面板落在**调用点的 DOM 位置**里。
阅读器三个面板都挂在 `.rd-stage` 内部，而祖先 `.rd-content-layer` 同时带 `z-index: 1`
**和** `animation: rd-content-in`（`transform` 关键帧、`fill-mode: both`）—— 二者任一都会
建立层叠上下文。结果面板的 `z-index: 70` 只在该上下文内部排序，对外等效于 `1`，
于是 `.rd-top-bar` 的 `z-index: 30` 压在遮罩之上。

**实测症状**：`ios-reader-listening.png` 屏幕最上方 **168px（8.5%）** 是未被遮罩压暗的纸面
（`#fefefe`），而遮罩区是 `#d6d6d6` —— Δ40 由此而来。

**修法**：按 Kotlin `WenkuMenuHost.kt:1045-1052` 的 `Dialog`（独立顶层窗口）语义，改
`createPortal(layer, document.body)`。连带在 `theme.css` 的 `:root` / `[data-theme='dark']`
补一组 `--rd-*` 缺省值（逐值取 `Theme.kt:79-91` / `:98-116`），否则面板脱离 `.reader-page`
继承链后 `.rlp__card` 取不到 `--rd-surface-variant`，会回落到 `--wenku-outline` 而偏黄。

**修后**：三屏「面板遮罩下的纸面」全部 **Δ0**。

### 书阁 5 组件：从「有实现零调用」到全部接线（E226）

| 组件 | Kotlin | iOS 调用点 |
|---|---|---|
| `WenkuCountUp` | `HomeScreen.kt:2266-2274` | `HomePage.tsx` 今日阅读分钟数（340ms settle 滚动） |
| `WenkuMorphText` | `TransferScreen.kt:227` | `DeviceTransferPage.tsx` 阶段文案折变 |
| `WenkuCoverSnapshot` | `HomeScreen.kt:1535-1538` | `HomePage.tsx` 书卡封面登记飞行贴图 |
| `WenkuFlightOverlay` | `MainActivity.kt:2104` | `App.tsx` 根层（紧跟 `MascotOverlay`） |
| `WenkuPageEntrance` | `PullOutHosts.kt:185`（13 处 `revealContent = true`） | `App.tsx` 路由层 + `revealsPaperContent()` |

新增渲染层 `ui/components/wenku/WenkuCoverFlight.tsx`（Kotlin `drawBitmapMesh` 的 CSS 3D 等价物，
差异登记于 E224）。另修掉一处 Provider 缺口：`WenkuContentClock` 在 Kotlin 里同时提供
`LocalWenkuSequence` **和** `LocalWenkuSceneSequence`，iOS 此前只有前者。

`WenkuAnchors` 保持「导出但不挂载」—— Kotlin 全仓零调用（只有定义），这条对等关系
已写进 `tests/parity/wenkuFiveComponentsWiring.test.ts` 的扫描断言。

### 仍未完成（如实登记）

1. **`12-comic` 的页面区**：两侧是不同漫画（Android 模拟器里的漫画 vs `Ciallo Comic Demo.cbz`
   三格测试图），页面区 Δ 无法对拍；顶栏 Δ1、底栏位置一致。
2. **`03-home` Δ212**：不是颜色问题，是**内容不同**（Android 8 本书、iOS 空书架），
   需要同一批数据才能对拍。
3. **`09-listening` 控制区 Δ9**：该分位在 Android 落在播放控制行、iOS 落在同区的分隔线附近，
   属内容行数驱动的行位移（摘要 1 行 vs 2 行），不是渲染参数错。
4. **第 1–7 屏**：已有并排图与 `diff.md`，本轮未重跑（`capture-all.mjs` 与
   `pixel-diff.mjs` 仍是上一轮产物）。

## 复现命令（第 8–13 屏）

```bash
cd IOS

# 必须用 dev server（脚本要 import /src/**）
npx vite --port 5173 --strictPort

node scripts/capture-screens-8-13.mjs http://127.0.0.1:5173/
node scripts/make-side-by-side.mjs reader-text reader-chrome reader-listening \
  reader-dictionary reader-selection comic-reader god

# 门禁
npx tsc --noEmit
npx eslint src tests --max-warnings=0
npx vitest run
npx vite build
node scripts/audit-color-mix.mjs --strict
node scripts/parityLedger.mjs
node scripts/parityMatrix.mjs
```

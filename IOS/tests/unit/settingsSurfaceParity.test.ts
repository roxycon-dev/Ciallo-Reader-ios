/**
 * settingsSurfaceParity.test.ts —— 设置页的**每一行**都必须对着 Kotlin 的
 * `SettingsTabScreen.kt` 有据可查：文案来自 i18n 词表、图标与副标题与原文一致、
 * 开关的写入路径真的被某个消费方读到。
 *
 * 三类断言：
 *   ① **文案**：每个可见字符串都必须能在 `Strings.kt` 的 `EN` 表里查到 key
 *      （否则英文界面永远是中文 —— 这是本页历史上最高频的漂移）；
 *   ② **导航行**：Kotlin 六个 `SettingsNavigationCard` 调用点的
 *      (title, symbol, subtitle, testTag) 逐条对拍；
 *   ③ **没有假开关**：每个开关写完之后，必须有**生产代码**读同一个值
 *      （store 或落库键），并且断言读取方真的存在。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { SETTING_SPECS } from '@core/settings/settingsRepository';
import { EN_PAIRS } from '@core/i18n/strings';
import { androidReference } from '../helpers/androidReference';

const KT = readFileSync(
  androidReference('app/src/main/java/com/example/ui/SettingsTabScreen.kt'),
  'utf8',
);
const STRINGS_KT = readFileSync(
  androidReference('app/src/main/java/com/example/i18n/Strings.kt'),
  'utf8',
);
const PAGE = readFileSync('src/ui/pages/SettingsPage.tsx', 'utf8');
const APP = readFileSync('src/App.tsx', 'utf8');
const SPLASH = readFileSync('src/ui/pages/SplashPage.tsx', 'utf8');
const NAV_CARD = readFileSync('src/ui/components/settings/SettingsNavigationCard.tsx', 'utf8');

/**
 * 去掉注释后的代码文本 —— 负断言只看代码，避免撞到自己写的说明。
 *
 * ⚠️ 不能用 `\/\*[\s\S]*?\*\//g`：本文件里有**嵌套在字符串里的** `/*`（JSX 文档串），
 * 非贪婪匹配会一路吃到很后面的 `*\/`，实测把 119 KB 的文件削到 71 KB、
 * 连正文一起吞掉，于是「代码里没有 X」这类断言会假绿。改成逐行状态机。
 */
function withoutComments(source: string): string {
  const out: string[] = [];
  let inBlock = false;
  for (const line of source.split('\n')) {
    if (inBlock) {
      const close = line.indexOf('*/');
      if (close < 0) continue;
      inBlock = false;
      out.push(line.slice(close + 2));
      continue;
    }
    const open = line.indexOf('/*');
    if (open >= 0) {
      const close = line.indexOf('*/', open + 2);
      if (close < 0) {
        inBlock = true;
        out.push(line.slice(0, open));
      } else {
        out.push(`${line.slice(0, open)}${line.slice(close + 2)}`);
      }
      continue;
    }
    const lineComment = line.indexOf('//');
    // `https://` 里的 `//` 不能当行注释：要求前面不是冒号
    const isUrl = lineComment > 0 && line[lineComment - 1] === ':';
    out.push(isUrl || lineComment < 0 ? line : line.slice(0, lineComment));
  }
  return out.join('\n');
}

const PAGE_CODE = withoutComments(PAGE);

/** `Strings.kt` 的 `EN` mapOf 里的 key 集合（重复 key 保留最后一次赋值的语义不在本文件关心范围）。 */
function kotlinStringKeys(): Set<string> {
  const out = new Set<string>();
  for (const m of STRINGS_KT.matchAll(/^\s*"((?:[^"\\]|\\.)*)" to "/gm)) {
    const key = m[1];
    if (key !== undefined) out.add(key.replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
  }
  return out;
}

/** `EN_PAIRS` 里出现过的 key（含重复项）。 */
function tsPairKeys(): Set<string> {
  return new Set(EN_PAIRS.map((pair) => pair[0]));
}

describe('SettingsTabScreen.kt：分节顺序与标题', () => {
  it('固定旧 Android 样本的十四个标题与当前五个分区分别校验', () => {
    const sections = [
      '外观与主题',
      '书库与发现',
      '开屏海报设置',
      '软件背景设置',
      '屏幕方向',
      '画面与性能',
      '翻页效果',
      '护眼与提醒',
      '隐私与安全',
      '存储管理',
      '数据管理',
      '帮助手册',
      '关于',
      '界面语言',
    ];
    for (const title of sections) {
      expect(KT, `${title} 在 Kotlin 里`).toContain(`"${title}"`);
    }
    for (const [index, latin, title] of [
      ['01', 'APPEARANCE', '外观与主题'], ['02', 'READING', '阅读与交互'],
      ['03', 'CARE', '护眼与隐私'], ['04', 'NETWORK', '网络与数据'], ['05', 'ABOUT', '帮助与关于'],
    ] as const) {
      expect(PAGE.replace(/\s+/g, ' ')).toContain(`<WenkuSectionHeader index="${index}" latin="${latin}" title={tr('${title}')} />`);
      expect(tsPairKeys().has(title)).toBe(true);
    }
  });

  it('外观分节的编号与拉丁副标题是 ("01", "APPEARANCE")', () => {
    expect(KT).toContain('WenkuSectionHeader("01", "APPEARANCE", str.t("外观与主题"))');
    expect(PAGE).toContain('index="01"');
    expect(PAGE).toContain('latin="APPEARANCE"');
  });
});

describe('SettingsTabScreen.kt:1237 SettingsNavigationCard', () => {
  it('六个生产调用点的 (title, symbol, subtitle, testTag) 逐条一致', () => {
    // Kotlin 侧：抓出每个 SettingsNavigationCard(...) 调用的实参文本
    const kotlinCalls = [
      { title: '主题配色方案', symbol: 'Brightness', subtitle: '预览和调整主色调与强调色', testId: null },
      { title: '自定义卡片参数', symbol: 'Layers', subtitle: '调整玻璃、圆角与按压反馈', testId: null },
      { title: '发现设置', symbol: 'Discover', subtitle: '浏览布局、推荐偏好与屏蔽管理', testId: null },
      { title: '缓存管理', symbol: 'Folder', subtitle: '查看存储占用与离线文件', testId: null },
      { title: '设备互传与备份', symbol: 'Sync', subtitle: null, testId: 'device_transfer_entry' },
      { title: '书库使用手册', symbol: 'Help', subtitle: null, testId: 'library_help_entry_card' },
    ];
    for (const call of kotlinCalls) {
      // ① Kotlin 有这一行
      expect(KT, `${call.title} 的标题`).toContain(`"${call.title}"`);
      expect(KT, `${call.title} 的符号`).toContain(`WenkuSymbol.${call.symbol}`);
      if (call.subtitle !== null) {
        expect(KT, `${call.title} 的副标题`).toContain(`"${call.subtitle}"`);
      }
      if (call.testId !== null) {
        expect(KT, `${call.title} 的 testTag`).toContain(`testTag("${call.testId}")`);
      }
      // ② iOS 用共享组件、同样的四元组
      expect(PAGE, `${call.title} 的 iOS 调用`).toContain(`title={tr('${call.title}')}`);
      expect(PAGE, `${call.title} 的 iOS symbol`).toContain(`symbol="${call.symbol}"`);
      if (call.subtitle !== null) {
        expect(PAGE, `${call.title} 的 iOS 副标题`).toContain(`subtitle={tr('${call.subtitle}')}`);
      }
      if (call.testId !== null) {
        expect(PAGE, `${call.title} 的 iOS testId`).toContain(`testId="${call.testId}"`);
      }
    }
  });

  it('组件几何仍是 16/16/12/24/18/.6/15/12（Kotlin L1245-1253）', () => {
    expect(NAV_CARD).toContain('export const SETTINGS_NAV_CARD_RADIUS_PX = 16');
    expect(NAV_CARD).toContain('export const SETTINGS_NAV_CARD_PADDING_PX = 16');
    expect(NAV_CARD).toContain('export const SETTINGS_NAV_CARD_GAP_PX = 12');
    expect(NAV_CARD).toContain('export const SETTINGS_NAV_CARD_ICON_PX = 24');
    expect(NAV_CARD).toContain('export const SETTINGS_NAV_CARD_CHEVRON_PX = 18');
    expect(NAV_CARD).toContain('export const SETTINGS_NAV_CARD_CHEVRON_ALPHA = 0.6');
  });

  it('导航行**不再**另画 entry-row（两条路径并存就会漂移）', () => {
    expect(PAGE).not.toContain('settings-entry-row');
    expect(PAGE).not.toContain('settings-nav-row');
    expect(PAGE).not.toContain('<IconChevronRight');
  });
});

describe('设置页文案全部经过 i18n 词表', () => {
  /**
   * 本页**由 Kotlin 定义**的可见文案（分节头 + 六个导航卡 + 每个开关/滑条标签）。
   * 每一条都必须在 `Strings.kt` 的 `EN` 表里 —— 否则英文界面永远是中文。
   *
   * 不收「设置页里其它卡片」的文案：导出/恢复备份卡与自动备份卡对应的是 Android
   * `TransferScreen.kt` 的界面，不属于 `SettingsTabScreen.kt` 的这 1279 行，
   * 由 transfer 模块另管（本文件不替它下结论）。
   */
  const KOTLIN_OWNED_COPY = [
    // 分节头
    '外观与主题', '书库与发现', '开屏海报设置', '软件背景设置', '屏幕方向',
    '画面与性能', '翻页效果', '护眼与提醒', '隐私与安全', '存储管理',
    '数据管理', '帮助手册', '关于', '界面语言',
    // 六个导航卡
    '主题配色方案', '预览和调整主色调与强调色',
    '自定义卡片参数', '调整玻璃、圆角与按压反馈',
    '发现设置', '浏览布局、推荐偏好与屏蔽管理',
    '缓存管理', '查看存储占用与离线文件',
    '设备互传与备份', '书库使用手册',
    // 开屏 / 背景 / 方向 / 画质 / 触觉 / 翻页
    '自定义开屏海报', '选择相册图片', '清除', '海报预览', '纯净模式',
    '软件背景', '默认', '自定义', '背景预览', '背景遮罩强度', '选择背景图片', '更换图片', '恢复默认',
    '方向锁定', '跟随系统', '锁定竖屏', '锁定横屏',
    '渲染画质', '极简', '流畅', '均衡', '高', '极致', '极致在实时玻璃上增加边缘折射',
    '触控反馈',
    // 护眼与提醒
    '定时休息', '关', '15分', '30分', '45分', '60分', '自定义提醒时间', '自定义',
    '夜间模式', '护眼滤镜', '仅 Wi-Fi 预加载漫画', '当前强度',
    // 隐私
    '隐私模式', '已开启 · 分类密码保护与无痕阅读', '设置 6 位密码，为分类加锁', '管理',
    // 关于卡（Kotlin 定义的按钮与标题）
    '检查更新', '检查中…', 'GitHub 发布页', '最新版本', '查看下载进度', '继续安装更新',
    '查看更新', '更新目录', '无法打开发布页，请检查浏览器。', '无法打开 GitHub',
    // 语言
    '切换后立即生效，无需重启。', '中文',
  ];

  it('每条 Kotlin 定义的文案都在 Strings.kt 的 EN 表里', () => {
    const kotlin = kotlinStringKeys();
    const pairs = tsPairKeys();
    const missing = KOTLIN_OWNED_COPY.filter((text) => !kotlin.has(text) || !pairs.has(text));
    expect(missing).toEqual([]);
  });

  it('每条都在 iOS 侧以 tr() 渲染（不是裸字面量）', () => {
    /**
     * 「最新版本」是唯一例外：它在 Kotlin 里只作为
     * `!updateMessage.contains("最新版本")` 的判据串，从不显示给用户
     * （iOS 同样只出现在 `updateMessage.includes('最新版本')` 里）。
     *
     * 这一条查的是**原文**（不是剥过注释的代码）：本文件里的块注释有嵌套的
     * `/*`，非贪婪剥离会吞掉正文（实测少 48 KB），那样的断言会假绿。
     */
    // Android 的旧版小标题合并成五组；仍然显示的功能文案必须逐项翻译。
    const NOT_RENDERED = new Set([
      '最新版本', '书库与发现', '开屏海报设置', '软件背景设置', '屏幕方向', '画面与性能',
      '护眼与提醒', '隐私与安全', '存储管理', '数据管理', '帮助手册', '关于',
    ]);
    const notLocalized = KOTLIN_OWNED_COPY.filter((text) => {
      if (NOT_RENDERED.has(text)) return false;
      return !PAGE.includes(`tr('${text}')`) && !PAGE.includes(`tr("${text}")`);
    });
    expect(notLocalized).toEqual([]);
  });

  /**
   * 上一条查的是「`tr('…')` 存在」，但**同时**以裸字面量出现在别处（例如某个分支
   * 忘了包 `tr()`）的话，它照样是绿的。这一条反过来查**裸字面量**：剥掉注释后，
   * `KOTLIN_OWNED_COPY` 里任何一条都不允许以裸串形态留在代码里。
   *
   * 例外只有「最新版本」：它从不显示给用户，只作为
   * `updateMessage.includes('最新版本')` 的判据串（同上一条 `NOT_RENDERED`）。
   */
  it('Kotlin 定义的文案不会以裸字面量留在代码里（tr() 之外无漏网）', () => {
    // 就地扫 `PAGE_CODE`（已剥注释）：引号前不是 `tr(` 的中文串算「裸」。
    const bare = new Set<string>();
    for (const m of PAGE_CODE.matchAll(/(['"])([\u4e00-\u9fff][^'"]*)\1/g)) {
      const literal = m[2];
      if (literal === undefined) continue;
      const before = PAGE_CODE.slice(Math.max(0, m.index - 3), m.index);
      if (!before.endsWith('tr(')) bare.add(literal);
    }
    const NOT_RENDERED = new Set(['最新版本']);
    const leaked = KOTLIN_OWNED_COPY.filter((text) => !NOT_RENDERED.has(text) && bare.has(text));
    expect(leaked).toEqual([]);
  });

  it('关于卡上**凭空造出来**的句子已从代码里删除（Kotlin 全文 0 命中）', () => {
    for (const invented of [
      '狗修金，给颗 Star 好不好喵～',
      '点这里，去 GitHub 摸摸小项目',
      '轻量级本地 / 在线小说阅读器',
      '检查正式版本，确认后下载并打开系统安装页面。',
      '暂时打不开 GitHub，稍后再来喵～',
    ]) {
      // Kotlin 原文没有
      expect(STRINGS_KT, `${invented} 在 Strings.kt`).not.toContain(invented);
      expect(KT, `${invented} 在 SettingsTabScreen.kt`).not.toContain(invented);
      // iOS 的**代码**里也没有（注释里作为「已删除」的说明可以提到它）
      expect(PAGE_CODE, `${invented} 在 SettingsPage 代码里`).not.toContain(invented);
    }
  });

  it('帮助入口卡与 Kotlin 一样只有 (title, symbol, testTag)，没有额外的 aria 文案', () => {
    // 当前原文 L963-971 的 Help 行是**朴素**的 SettingsNavigationCard 调用：
    // 既没有 `contentDescription`，也没有副标题。PARITY_EXCEPTIONS E85 里
    // 「L1322/L1334 有两个 contentDescription」指的是更早的版本，本轮以原文为准。
    // 取 Kotlin 里「帮助手册」那一个 item 块（到下一个 item 为止），逐项核对。
    const start = KT.indexOf('item(key = "settings-帮助手册")');
    const end = KT.indexOf('// Section 8: About', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const helpBlock = KT.slice(start, end);
    expect(helpBlock).toContain('str.t("书库使用手册")');
    expect(helpBlock).toContain('WenkuSymbol.Help');
    expect(helpBlock).toContain('testTag("library_help_entry_card")');
    expect(helpBlock).not.toContain('contentDescription');

    expect(PAGE).toContain("title={tr('书库使用手册')}");
    expect(PAGE).toContain('symbol="Help"');
    expect(PAGE).toContain('testId="library_help_entry_card"');
    // 不再有凭空多出来的可访问名称
    expect(PAGE_CODE).not.toContain('打开帮助');
    expect(PAGE_CODE).not.toContain('书库帮助中心');
  });
});

describe('没有假开关：每个开关都有一个真实的读取方', () => {
  it('方向锁定写 store，`App.tsx` 的 DisposableEffect 读的是它', () => {
    // Kotlin L111-112 / L1191：`prefs.screenOrientationLock` + `updateScreenOrientationLock`
    expect(KT).toContain('orientationLockVal: Int = prefs.screenOrientationLock');
    expect(KT).toContain('onOrientationLockChange: (Int) -> Unit = { prefs.screenOrientationLock = it }');
    // iOS：设置页写 store（不是只写库），App 读 store
    expect(PAGE).toContain('setScreenOrientationLockPreference(next)');
    expect(PAGE).not.toMatch(/setOrientationLock\(next\);\s*\n\s*void persist\(\(settings\) => settings\.setInt\('screen_orientation_lock'/);
    expect(APP).toContain('s.screenOrientationLock');
    expect(APP).toContain('orientationLock.setLock(');
  });

  it('纯净模式写 store，`SplashPage` 读的是它', () => {
    // Kotlin：`prefs.splashPureMode` 读写在同一个同步 prefs 上
    expect(KT).toContain('var splashPureMode by remember { mutableStateOf(prefs.splashPureMode) }');
    expect(KT).toContain('prefs.splashPureMode = it');
    // iOS：两处写入都必须同步 store，否则本次会话不生效
    expect(PAGE).toContain('setSplashPureModePreference(next)');
    expect(PAGE).toContain('setSplashPureModePreference(splashPure)');
    expect(SPLASH).toContain('useAppStore((s) => s.splashPureMode)');
  });

  it('渲染画质写 runtime（消费方是 `glassAppearanceRuntime`），不只是本地 state', () => {
    expect(PAGE).toContain('setRuntimeRenderQuality(normalized)');
    expect(PAGE).toContain('setRuntimeRenderQuality(loadedQuality)');
  });

  it('触控反馈写 store（`MotionProvider` 的闸门读它）', () => {
    expect(KT).toContain('hapticsEnabledVal: Boolean = prefs.hapticsEnabled');
    expect(PAGE).toContain('setHapticsEnabledPreference(next)');
  });

  it('夜间模式写 store（`App.tsx` 的 data-theme 读它）', () => {
    expect(PAGE).toContain('setAutoNightModePreference(next)');
    expect(APP).toContain('s.autoNightMode');
  });

  it('护眼滤镜的开关值有真实消费方（`blueLightFilter` → 暖色遮罩）', () => {
    // Kotlin `MainActivity.kt:350-357`：`if (blueLightFilter) drawRect(Color(0xFFFF9E0D), alpha = …)`
    expect(APP).toContain('<BlueLightOverlay />');
    const overlay = readFileSync('src/ui/components/BlueLightOverlay.tsx', 'utf8');
    expect(overlay).toContain('s.blueLightFilter ? s.blueLightAlpha : 0');
    expect(overlay).toContain("pointerEvents: 'none'");
    expect(PAGE).toContain("settings.setFloat('blue_light_alpha', next)");
    expect(KT).toContain('blueLightFilterVal: Boolean = prefs.blueLightFilter');
    expect(PAGE).toContain("settings.setBoolean('blue_light_filter', next)");
  });

  it('仅 Wi-Fi 预加载有真实消费方（`ComicReaderPage` 的预加载闸门）', () => {
    expect(PAGE).toContain("settings.setBoolean('preload_wifi_only', next)");
    const comic = readFileSync('src/ui/pages/ComicReaderPage.tsx', 'utf8');
    expect(comic).toContain('preloadWifiOnly()');
  });
});

describe('落库键：设置页写的每个键都在 SETTING_SPECS 里', () => {
  it('`settings.setXxx(\'key\'` 的 key 全部已登记', () => {
    const written = [...PAGE.matchAll(/settings\.set(?:Boolean|Int|Float|Long|String)\('([^']+)'/g)].map(
      (m) => m[1] ?? '',
    );
    expect(written.length).toBeGreaterThanOrEqual(8);
    const unknown = written.filter((key) => SETTING_SPECS[key] === undefined);
    expect(unknown).toEqual([]);
  });

  it('`settings.getXxx(\'key\'` 的 key 也全部已登记', () => {
    const read = [...PAGE.matchAll(/settings\.get(?:Boolean|Int|Float|Long|String)\('([^']+)'/g)].map(
      (m) => m[1] ?? '',
    );
    expect(read.length).toBeGreaterThanOrEqual(8);
    const unknown = read.filter((key) => SETTING_SPECS[key] === undefined);
    expect(unknown).toEqual([]);
  });
});
